begin;
-- Configured per policy: historical archived policies keep their original six months.
alter table spa_private.payroll_notices add column contractor_months int not null default 6 check(contractor_months between 1 and 120);
update spa_private.payroll_notices n set contractor_months=3 from public.spa_payroll_rule_versions v where v.id=n.rule_id and v.status in ('active','draft');

create or replace function spa_private.payroll_notice_lines(p_staff uuid,p_from date,p_to date,p_rule uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with units as (
  select 'appointment'::text source_kind,a.id source_id,a.reference,a.business_date date,a.starts_at event_time,
   a.id order_key,0 line_position,1 unit_index,1 quantity,coalesce(m.minutes,a.duration_minutes_snapshot) duration_minutes,m.minutes is not null actual_minutes_recorded,
   case when c.id is null or c.refunded_at is not null then 0 when pkg.id is null then greatest(0,c.revenue_cents-a.tea_cents)
    else (floor((pkg.paid_cents-pkg.payroll_sale_bonus_cents)*redemption.position::numeric/pkg.sessions)
     -floor((pkg.paid_cents-pkg.payroll_sale_bonus_cents)*(redemption.position-1)::numeric/pkg.sessions))::bigint end net_cents,
   coalesce(c.designated_client_snapshot,false) designated,coalesce(c.self_sourced_client_snapshot,false) self_sourced,
   case when c.id is null then 'unsettled' when c.refunded_at is not null then 'refunded' else 'settled' end settlement_status,
   pkg.id package_id,pkg.paid_cents package_paid_cents,pkg.payroll_sale_bonus_cents package_sale_bonus_cents,pkg.sessions package_sessions
  from public.spa_appointments a left join public.spa_checkouts c on c.appointment_id=a.id
  left join public.spa_packages pkg on pkg.id=c.package_id
  left join lateral (
   select count(*) position from public.spa_checkouts other where other.package_id=pkg.id
    and other.refunded_at is null and (other.created_at,other.id)<=(c.created_at,c.id)
  )redemption on pkg.id is not null
  left join spa_private.payroll_notice_minutes m on m.source_kind='appointment' and m.source_id=a.id
  where a.staff_id=p_staff and a.status='completed' and a.business_date between date_trunc('month',p_from::timestamp)::date and p_to
  union all
  select 'pos_service',i.id,o.reference,(o.paid_at at time zone 'Asia/Taipei')::date,o.paid_at,o.id,i.line_position,k,1,
   case when m.minutes is null then i.duration_minutes_snapshot else (m.minutes*k/i.quantity)-(m.minutes*(k-1)/i.quantity) end,
   m.minutes is not null,
   (floor(i.net_total_cents*k::numeric/i.quantity)-floor(i.net_total_cents*(k-1)::numeric/i.quantity))::bigint,
   i.designated_client_snapshot,i.self_sourced_client_snapshot,'settled',null,null,null,null
  from public.spa_order_items i join public.spa_orders o on o.id=i.order_id
  left join spa_private.payroll_notice_minutes m on m.source_kind='pos_service' and m.source_id=i.id
  cross join lateral generate_series(1,i.quantity) k
  where i.staff_id=p_staff and i.item_type='service' and o.status='paid'
   and (o.paid_at at time zone 'Asia/Taipei')::date between date_trunc('month',p_from::timestamp)::date and p_to
 ), qualified as (
  select u.*,case a.category when '01' then coalesce(a.start_bps,r.full_time_start_bps) when '02' then coalesce(a.start_bps,r.monthly_start_bps) when '03' then 500 else 0 end ordinary_start_bps,
   a.category,a.rank_no,a.classification_id,a.effective_on classification_effective_on,a.contract_from,a.credited_from,
   case a.category when '01' then n.full_time_threshold_minutes when '02' then n.monthly_threshold_minutes else n.hourly_threshold_minutes end threshold,
   n.step_minutes,n.contractor_months,case when a.category='02' then 2500 else 3000 end cap_bps
  from units u cross join spa_private.payroll_notices n
  join public.spa_payroll_rule_versions v on v.id=n.rule_id
  cross join lateral spa_private.payroll_classification_on(p_staff,u.date,p_rule) a
  left join spa_private.payroll_notice_ranks r on r.rule_id=p_rule and r.rank_no=a.rank_no
  where n.rule_id=p_rule and u.date>=v.effective_from and a.category is not null
 ), chronological as (
  select u.*,
   coalesce(sum(duration_minutes) filter (where ordinary_start_bps>0) over monthly,0)::bigint before_minutes,
   case when ordinary_start_bps>0 then duration_minutes else 0 end ordinary_qualified_minutes
  from qualified u
  window monthly as (partition by date_trunc('month',date::timestamp),category
   order by event_time,source_kind,order_key,line_position,unit_index rows between unbounded preceding and 1 preceding)
 ), amounts as (
  select c.*,
   c.designated or (c.category='04' and c.self_sourced) actual_designated,
   c.category='04' and c.date<c.contract_from pre_contract,
   case when c.category='04' then (coalesce(c.credited_from,c.contract_from)+make_interval(months=>c.contractor_months))::date end contract_anniversary,
   case when c.category='04' then
    case when c.date<c.contract_from then 0 when c.date<(coalesce(c.credited_from,c.contract_from)+make_interval(months=>c.contractor_months))::date then 3000 else 4000 end
   end contractor_bps,
   seg.amount progressive_amount,seg.segments progressive_segments
  from chronological c
  left join lateral (
   select coalesce(sum(s.commission_cents),0)::bigint amount,coalesce(jsonb_agg(jsonb_build_object(
    'basis',s.stage,'metric','service_minutes','from',s.from_minute,'to',s.to_minute,
    'net_cents',s.net_cents,'rate_bps',s.rate_bps,'commission_cents',s.commission_cents) order by s.from_minute),'[]') segments
   from spa_private.payroll_notice_segments(c.before_minutes,c.duration_minutes,c.net_cents,c.threshold,c.step_minutes,
    c.ordinary_start_bps,c.cap_bps,false) s
  )seg on c.category<>'04' and c.ordinary_start_bps>0
  where c.date between p_from and p_to
 )
 select coalesce(jsonb_agg((to_jsonb(a)-array['order_key','line_position','before_minutes','progressive_amount','progressive_segments','actual_designated','contract_from','credited_from','threshold','step_minutes','cap_bps'])
  ||jsonb_build_object(
   'designated',a.actual_designated,'metric','service_minutes','metric_from',a.before_minutes,'metric_to',a.before_minutes+a.ordinary_qualified_minutes,
   'service_minutes_from',a.before_minutes,'service_minutes_to',a.before_minutes+a.ordinary_qualified_minutes,'eligible',not a.pre_contract,
   'service_commission_cents',case when a.category='04' then round(a.net_cents*a.contractor_bps/10000.0)::bigint else coalesce(a.progressive_amount,0) end,
   'designated_bonus_cents',case when a.actual_designated and not a.pre_contract then round(a.net_cents*0.05)::bigint else 0 end,
   'commission_segments',case when a.category='04' then jsonb_build_array(jsonb_build_object('basis','contract_anniversary',
    'net_cents',a.net_cents,'rate_bps',a.contractor_bps,'commission_cents',round(a.net_cents*a.contractor_bps/10000.0)::bigint))
    when a.ordinary_start_bps=0 then jsonb_build_array(jsonb_build_object('basis','probation','net_cents',a.net_cents,'rate_bps',0,'commission_cents',0))
    else a.progressive_segments end
  ) order by a.event_time,a.source_kind,a.order_key,a.line_position,a.unit_index),'[]')
 from amounts a;
$$;

create or replace function spa_private.payroll_preview(p_from date,p_to date,p_rule uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v public.spa_payroll_rule_versions; n spa_private.payroll_notices; assignment record; base_segments jsonb; rank spa_private.payroll_notice_ranks; passed_rank spa_private.payroll_notice_ranks;
 row jsonb; lines jsonb; sales jsonb; result jsonb:='[]'; person uuid; base_rate bigint; basis text; title text; employment text;
 service bigint; designated bigint; product bigint; product_rate int; voucher bigint; product_return bigint; entered_bonus bigint; base bigint; total bigint;
 work bigint; overtime bigint; unpriced bigint; overtime_hourly numeric; minutes bigint; ordinary_minutes bigint; income bigint; designated_income bigint; designated_count bigint;
 pending boolean; pre_contract boolean; ready boolean; cutover_attention boolean; warning text; start_rate int; threshold int; overtime_key text; usual_rows jsonb;
begin
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'INVALID_DATE'; end if;
 select * into v from public.spa_payroll_rule_versions where id=coalesce(p_rule,spa_private.payroll_notice_rule_on(p_to));
 if v.id is null then raise exception 'PAYROLL_RULE_REQUIRED'; end if;
 if v.calculation_engine<>'notice_v1' then return spa_private.payroll_preview_before_notice(p_from,p_to,v.id); end if;
 -- Pay-rate and overtime formulas belong to one natural month.
 if p_to<v.effective_from or date_trunc('month',p_from::timestamp)<>date_trunc('month',p_to::timestamp) then return '[]'; end if;
 cutover_attention:=p_from<v.effective_from and spa_private.payroll_notice_has_earlier_activity(v.effective_from);
 select * into n from spa_private.payroll_notices where rule_id=v.id;
 usual_rows:=spa_private.payroll_preview_before_notice(p_from,p_to,v.id);
 for row in
  select value from jsonb_array_elements(usual_rows)
  union all
  select spa_private.payroll_source_totals(spa_private.payroll_source_records(s.id,p_from,p_to))
   ||jsonb_build_object('staff_id',s.id,'employee',s.name,'job_title_id',s.job_title_id,
    'employment_status',s.employment_status,'departed_on',s.departed_on,'sales_only',true,
    'calculation',jsonb_build_object('rule_version',v.version_no,'total_floor_zero',true))
  from public.spa_staff s
  where not exists(select 1 from jsonb_array_elements(usual_rows)x where x->>'staff_id'=s.id::text)
   and (
    exists(select 1 from spa_private.payroll_notice_returns r where r.staff_id=s.id and r.payroll_date between p_from and p_to)
    or exists(select 1 from public.spa_packages p where p.payroll_seller_id=s.id and p.payroll_sale_bonus_cents>0
     and (p.created_at at time zone 'Asia/Taipei')::date between p_from and p_to)
   )
 loop
  person:=(row->>'staff_id')::uuid;
  sales:=spa_private.payroll_notice_sales(person,p_from,p_to);
  select coalesce(sum((x->>'commission_cents')::bigint) filter(where x->>'kind' in ('package_sale','package_return')),0),
   coalesce(sum((x->>'commission_cents')::bigint) filter(where x->>'kind'='product_return'),0)
  into voucher,product_return from jsonb_array_elements(sales)x;
  entered_bonus:=coalesce((row->>'bonus_cents')::bigint,0);
  select a.*,null::date passed_on,null::int passed_rank_no into assignment from spa_private.payroll_classification_on(person,p_to,v.id) a;
  if assignment.category is null and not exists(select 1 from spa_private.payroll_classifications h where h.staff_id=person and h.category is not null and h.effective_on<=p_to) and not exists(select 1 from public.spa_job_titles where id=(row->>'job_title_id')::uuid and work_category='technician') then
   -- Use the copied prior configuration for people outside the four technician categories.
   row:=row||jsonb_build_object('bonus_cents',entered_bonus+voucher,'package_bonus_cents',voucher,'entered_bonus_cents',entered_bonus,
    'total_cents',greatest(0,coalesce((row->'calculation'->>'component_total_before_floor_cents')::bigint,(row->>'total_cents')::bigint)+voucher));
   result:=result||jsonb_build_array(row);
   continue;
  end if;
  select * into rank from spa_private.payroll_notice_ranks where rule_id=v.id and rank_no=assignment.rank_no;
  select * into passed_rank from spa_private.payroll_notice_ranks where rule_id=v.id and rank_no=assignment.passed_rank_no;
  pending:=assignment.category is null and not exists(select 1 from spa_private.payroll_classifications h where h.staff_id=person and h.category is not null and h.effective_on<=p_to);
  lines:=spa_private.payroll_notice_lines(person,p_from,p_to,v.id);
  select coalesce(sum((x->>'service_commission_cents')::bigint),0),coalesce(sum((x->>'designated_bonus_cents')::bigint),0),
   coalesce(sum((x->>'duration_minutes')::int),0),coalesce(sum((x->>'net_cents')::bigint),0),
   coalesce(sum((x->>'net_cents')::bigint) filter(where (x->>'designated')::boolean),0),
   count(*) filter(where (x->>'designated')::boolean),coalesce(bool_or((x->>'pre_contract')::boolean),false),
   coalesce(sum((x->>'ordinary_qualified_minutes')::int),0)
  into service,designated,minutes,income,designated_income,designated_count,pre_contract,ordinary_minutes from jsonb_array_elements(lines)x;
  pre_contract:=coalesce(pre_contract,false);
  designated:=designated+coalesce((row->>'manual_designated_bonus_cents')::bigint,0);
  base_rate:=case assignment.category when '01' then 3100000 when '02' then coalesce(n.monthly_base_cents,rank.monthly_base_cents) when '03' then 20500 else 0 end;
  if assignment.category='02' and assignment.passed_on<=date_trunc('month',p_from::timestamp)::date then base_rate:=coalesce(n.monthly_base_cents,passed_rank.monthly_base_cents); end if;
  basis:=case when assignment.category in ('01','02') then 'monthly' when assignment.category='03' then 'hourly' else 'session' end;
  title:=case assignment.category when '01' then '正職技師' when '02' then '兼職技師（月薪）' when '03' then '兼職技師（時薪）' when '04' then '承攬技師' else '待設定薪資類別' end;
  employment:=case assignment.category when '01' then 'full_time' when '02' then 'part_time' when '03' then 'part_time' when '04' then 'contractor' else row->>'employment_type_code' end;
  start_rate:=case assignment.category when '01' then coalesce(assignment.start_bps,rank.full_time_start_bps) when '02' then coalesce(assignment.start_bps,rank.monthly_start_bps) when '03' then 500 when '04' then 3000 end;
  if assignment.passed_on<=p_to then
   start_rate:=case assignment.category when '01' then passed_rank.full_time_start_bps when '02' then passed_rank.monthly_start_bps else start_rate end;
  end if;
  threshold:=case assignment.category when '01' then n.full_time_threshold_minutes when '02' then n.monthly_threshold_minutes when '03' then n.hourly_threshold_minutes else 0 end;
  work:=(row->>'work_minutes')::bigint;
  base_segments:=spa_private.payroll_base_segments(person,p_from,p_to,v.id);
  select coalesce(sum((x->>'amount_cents')::bigint),0) into base from jsonb_array_elements(base_segments)x;
  if assignment.category is null then
   base_rate:=coalesce((base_segments->-1->>'rate')::bigint,0); basis:=coalesce(base_segments->-1->>'basis','session');
   select name into title from public.spa_job_titles where id=assignment.job_title_id;
   employment:=assignment.employment_type_code;
  end if;
  product_rate:=500;
  select coalesce(sum(round(i.net_total_cents*spa_private.payroll_product_rate(person,(o.paid_at at time zone 'Asia/Taipei')::date,v.id,i.commission_bps_snapshot)/10000.0)::bigint),0)
  into product from public.spa_order_items i join public.spa_orders o on o.id=i.order_id
  where i.staff_id=person and i.item_type='product' and o.status='paid' and (o.paid_at at time zone 'Asia/Taipei')::date between greatest(p_from,v.effective_from) and p_to;
  product:=product+product_return;
  select coalesce(round(sum(case when a.category in ('01','02') then
    ((case a.category when '01' then 3100000 else n.monthly_base_cents end)+case when v.include_regular_commission then service+product+designated else 0 end)/v.hourly_divisor::numeric
    when a.category='03' then 20500 when a.category is null and c.pay_basis='monthly' then (c.base_pay_cents+case when v.include_regular_commission then service+product+designated else 0 end)/v.hourly_divisor::numeric when a.category is null and c.pay_basis='hourly' then c.base_pay_cents else 0 end *allocated.weighted_minutes/600000.0))::bigint,0),
   coalesce(sum(case when a.category='04' then o.minutes else greatest(0,o.minutes-allocated.covered_minutes) end),0)
  into overtime,unpriced
  from (select o.work_date,o.overtime_type,sum(o.minutes)::int minutes from public.spa_overtime_entries o
   where o.staff_id=person and o.status='approved' and o.work_date between p_from and p_to group by o.work_date,o.overtime_type)o
  cross join lateral spa_private.payroll_classification_on(person,o.work_date,v.id) a
  left join public.spa_payroll_version_profiles c on c.rule_version_id=v.id and c.job_title_id=a.job_title_id and c.employment_type_code=a.employment_type_code
  cross join lateral (
   select coalesce(sum(greatest(0,least(o.minutes,r.end_minute)-r.start_minute)*r.multiplier_bps),0) weighted_minutes,
    coalesce(sum(greatest(0,least(o.minutes,r.end_minute)-r.start_minute)),0) covered_minutes
   from public.spa_payroll_overtime_rates r where r.rule_version_id=v.id and r.employment_type_code=a.employment_type_code and r.overtime_type=o.overtime_type
  )allocated;
  total:=base+service+designated+product+overtime+entered_bonus+voucher+coalesce((row->>'allowance_cents')::bigint,0)-coalesce((row->>'deduction_cents')::bigint,0);
  ready:=not pending and not pre_contract and not cutover_attention;
  warning:=case when pending then '請設定這位技師的薪資類別' when pre_contract then '本期包含承攬開始前的服務或出勤，請先核對原聘僱期間'
   when cutover_attention then '本月補登了啟用日前的紀錄，請先核對切換月薪資'
   when total<0 and (voucher<0 or product_return<0) then '本期報酬不足扣回退款抽成，請核對差額'
   else '' end;
  result:=result||jsonb_build_array(row||jsonb_build_object(
   'role',title,'employment_type',title,'employment_type_code',employment,'work_category',coalesce((select work_category from public.spa_job_titles where id=assignment.job_title_id),'technician'),
   'notice_category',assignment.category,'notice_rank',case when assignment.passed_on<=p_to then assignment.passed_rank_no else assignment.rank_no end,'classification_pending',pending,
   'contract_started_on',assignment.contract_from,'contract_start_pending',pre_contract,
   'pay_basis',basis,'base_pay_rate_cents',base_rate,'commission_bps',coalesce(start_rate,0),'service_commission_bps',start_rate,
   'product_commission_bps',product_rate,'designated_bonus_bps',500,'minimum_attendance_minutes',0,
   'minimum_service_minutes',threshold,'commission_start_service_minutes',threshold,
   'compensation_configured',not pending,'commission_policy_ready',ready,'commission_eligibility_met',ready,
   'commission_warning',warning,'service_minutes',case when pending then (row->>'service_minutes')::bigint else minutes end,
   'ordinary_qualified_minutes',ordinary_minutes,
   'service_sales_cents',case when pending then (row->>'service_sales_cents')::bigint else income end,
   'designated_clients',designated_count,'designated_service_sales_cents',designated_income,
   'base_cents',base,'service_commission_cents',service,'designated_bonus_cents',designated,'product_commission_cents',product,
   'package_bonus_cents',voucher,'product_return_cents',product_return,'entered_bonus_cents',entered_bonus,'bonus_cents',entered_bonus+voucher,
   'overtime_cents',overtime,'unpriced_overtime_minutes',unpriced,'overtime_warning',case when unpriced>0 then '請核對未定價的加班分鐘' else row->>'overtime_warning' end,
   'total_cents',greatest(0,total),'calculation',(row->'calculation')||jsonb_build_object(
    'calculation_engine','notice_v1','completed_hours',true,'contractor_months',n.contractor_months,'hr_segmented',true,'base_segments',base_segments,'component_total_before_floor_cents',total,'step_minutes',n.step_minutes,'threshold_minutes',threshold,
    'probation_passed_on',assignment.passed_on,'contract_credited_from',assignment.credited_from,
    'contract_anniversary',case when assignment.category='04' then (coalesce(assignment.credited_from,assignment.contract_from)+make_interval(months=>n.contractor_months))::date end
   )));
 end loop;
 return result;
end $$;

create or replace function spa_private.sale_commission_rate(p_staff uuid,p_kind text,p_on date,p_self_sourced boolean default false,p_rule uuid default null) returns int
language plpgsql stable security definer set search_path='' as $$
declare n spa_private.payroll_notices; a record; rule uuid:=coalesce(p_rule,spa_private.payroll_notice_rule_on(p_on));
begin
 select * into n from spa_private.payroll_notices where rule_id=rule;
 if n.rule_id is null then return spa_private.sale_commission_rate_before_notice(p_staff,p_kind,p_on,p_self_sourced,p_rule); end if;
 select * into a from spa_private.payroll_classification_on(p_staff,p_on,rule);
 if p_kind='product' and a.category is not null then return 500; end if;
 if p_kind='service' and a.category in ('01','02','03') then
  if a.category='03' then return 500; end if;
  return (select coalesce(a.start_bps,case a.category when '01' then r.full_time_start_bps else r.monthly_start_bps end) from spa_private.payroll_notice_ranks r where r.rule_id=rule and r.rank_no=a.rank_no);
 end if;
 if p_kind='service' and a.category='04' then
  if p_on<a.contract_from then return 0; end if;
  return case when p_on<(coalesce(a.credited_from,a.contract_from)+make_interval(months=>n.contractor_months))::date then 3000 else 4000 end;
 end if;
 return spa_private.sale_commission_rate_before_notice(p_staff,p_kind,p_on,p_self_sourced,
  coalesce((select id from public.spa_payroll_rule_versions where status='active' and calculation_engine<>'notice_v1' and effective_from<=p_on order by effective_from desc,version_no desc limit 1),rule));
end $$;

create or replace function public.spa_payroll_notice_setup(p_effective date) returns uuid
language plpgsql security definer set search_path='' as $$
declare source public.spa_payroll_rule_versions; result uuid; next_no int;
begin
 perform spa_private.require_permission('payroll.manage');
 perform pg_advisory_xact_lock(726099);
 if p_effective is null then raise exception 'INVALID_DATE'; end if;
 select * into source from public.spa_payroll_rule_versions where status='active'
 order by effective_from desc,version_no desc limit 1;
 if source.id is null or p_effective<=source.effective_from then raise exception 'PAYROLL_NOTICE_EFFECTIVE_DATE'; end if;
 if extract(day from p_effective)<>1 and (source.calculation_engine='notice_v1' or p_effective<>(now() at time zone 'Asia/Taipei')::date)
 then raise exception 'PAYROLL_FULL_MONTH_REQUIRED'; end if;
 if exists(select 1 from public.spa_payroll_rule_versions where calculation_engine='notice_v1' and status='draft') then raise exception 'PAYROLL_NOTICE_DRAFT_EXISTS'; end if;
 select coalesce(max(version_no),0)+1 into next_no from public.spa_payroll_rule_versions;
 insert into public.spa_payroll_rule_versions(version_no,name,effective_from,status,hourly_divisor,include_regular_commission,monthly_overtime_limit_minutes,agreed_monthly_limit_minutes,quarterly_overtime_limit_minutes,created_by,calculation_engine)
 values(next_no,'技師薪資制度告知書 03-1',p_effective,'draft',source.hourly_divisor,source.include_regular_commission,source.monthly_overtime_limit_minutes,source.agreed_monthly_limit_minutes,source.quarterly_overtime_limit_minutes,auth.uid(),'notice_v1')
 returning id into result;
 insert into spa_private.payroll_notices(rule_id) values(result);
 insert into spa_private.payroll_notice_ranks
 select result,n,(n-1)*500,(n-1)*500,(array[25200,25600,25600,26000,26000,26600])[n]*100
 from generate_series(1,6) n;
 if source.calculation_engine='notice_v1' then
  update spa_private.payroll_notices n set full_time_threshold_minutes=p.full_time_threshold_minutes,monthly_threshold_minutes=p.monthly_threshold_minutes,
   hourly_threshold_minutes=p.hourly_threshold_minutes,step_minutes=p.step_minutes
   from spa_private.payroll_notices p where n.rule_id=result and p.rule_id=source.id;
  update spa_private.payroll_notice_ranks n set full_time_start_bps=p.full_time_start_bps,monthly_start_bps=p.monthly_start_bps,monthly_base_cents=p.monthly_base_cents
  from spa_private.payroll_notice_ranks p where n.rule_id=result and p.rule_id=source.id and p.rank_no=n.rank_no;
 end if;
 insert into public.spa_payroll_overtime_rates select result,employment_type_code,overtime_type,start_minute,end_minute,multiplier_bps from public.spa_payroll_overtime_rates where rule_version_id=source.id;
 insert into public.spa_payroll_commission_tiers(rule_version_id,metric,threshold_from,threshold_to,rate_bps,service_category_id,job_title_id,employment_type_code,calculation_mode)
 select result,metric,threshold_from,threshold_to,rate_bps,service_category_id,job_title_id,employment_type_code,calculation_mode
 from public.spa_payroll_commission_tiers where rule_version_id=source.id;
 insert into public.spa_payroll_version_profiles
 select result,job_title_id,employment_type_code,pay_basis,base_pay_cents,service_commission_bps,product_commission_bps,designated_client_bonus_bps,minimum_attendance_minutes,minimum_service_minutes,commission_start_service_minutes,service_commission_mode,self_sourced_commission_bps,contractor_count_scope,service_policy_status,active,auth.uid(),now()
 from public.spa_payroll_version_profiles where rule_version_id=source.id;
 update spa_private.payroll_notices set monthly_base_cents=coalesce((select monthly_base_cents from spa_private.payroll_notices where rule_id=source.id),2520000) where rule_id=result;
 update spa_private.payroll_notice_ranks set monthly_base_cents=(select monthly_base_cents from spa_private.payroll_notices where rule_id=result) where rule_id=result;
 update spa_private.payroll_notices set contractor_months=coalesce((select contractor_months from spa_private.payroll_notices where rule_id=source.id),3) where rule_id=result;
 perform spa_private.audit('payroll.notice_created',result::text,jsonb_build_object('effective_from',p_effective,'source',source.id));
 return result;
end $$;

alter function public.spa_attendance_self(date,date) rename to attendance_self_before_release;
alter function public.attendance_self_before_release(date,date) set schema spa_private;
revoke all on function spa_private.attendance_self_before_release(date,date) from public,anon,authenticated;
create function public.spa_attendance_self(p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare packet jsonb:=spa_private.attendance_self_before_release(p_from,p_to); visible jsonb; today date:=(now() at time zone 'Asia/Taipei')::date;
begin
 select coalesce(jsonb_agg(a.value order by a.ordinality),'[]') into visible from jsonb_array_elements(packet->'rows') with ordinality a
 where a.value->>'status'<>'open' and spa_private.attendance_release_date((a.value->>'work_date')::date)<=today;
 return packet||jsonb_build_object('rows',visible,'history_release_mode','half_month',
  'events',coalesce((select jsonb_agg(e.value order by e.ordinality) from jsonb_array_elements(packet->'events') with ordinality e
   where e.value->>'attendance_id'=packet->'open'->>'id' or exists(select 1 from jsonb_array_elements(visible)a where a->>'id'=e.value->>'attendance_id')),'[]'),
  'breaks',coalesce((select jsonb_agg(b.value order by b.ordinality) from jsonb_array_elements(packet->'breaks') with ordinality b
   where b.value->>'attendance_id'=packet->'open'->>'id' or exists(select 1 from jsonb_array_elements(visible)a where a->>'id'=b.value->>'attendance_id')),'[]'));
end $$;
revoke all on function public.spa_attendance_self(date,date) from public,anon,authenticated;
grant execute on function public.spa_attendance_self(date,date) to authenticated,service_role;
-- Strip contact fields before any non-owner booking response leaves the server.
create function spa_private.booking_without_phone(p_value jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
begin
 if jsonb_typeof(p_value)='array' then return coalesce((select jsonb_agg(spa_private.booking_without_phone(v) order by n) from jsonb_array_elements(p_value) with ordinality a(v,n)),'[]'); end if;
 if jsonb_typeof(p_value)='object' then return coalesce((select jsonb_object_agg(k,spa_private.booking_without_phone(v)) from jsonb_each(p_value) a(k,v) where lower(k) not in ('phone','customer_phone','telephone','phone_number','tel')),'{}'); end if;
 return p_value;
end $$;
revoke all on function spa_private.booking_without_phone(jsonb) from public,anon,authenticated;


alter function public.spa_admin_bookings(date,date) rename to spa_admin_bookings_before_phone_privacy;
alter function public.spa_admin_bookings_before_phone_privacy(date,date) set schema spa_private;
revoke all on function spa_private.spa_admin_bookings_before_phone_privacy(date,date) from public,anon,authenticated;
create function public.spa_admin_bookings(p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare packet jsonb:=spa_private.spa_admin_bookings_before_phone_privacy(p_from,p_to);
begin
 if spa_private.role_name()='owner' then return packet; end if;
 return spa_private.booking_without_phone(packet);
end $$;
revoke all on function public.spa_admin_bookings(date,date) from public,anon,authenticated;
grant execute on function public.spa_admin_bookings(date,date) to authenticated,service_role;

alter function public.spa_monthly_operations(date) rename to spa_monthly_operations_before_phone_privacy;
alter function public.spa_monthly_operations_before_phone_privacy(date) set schema spa_private;
revoke all on function spa_private.spa_monthly_operations_before_phone_privacy(date) from public,anon,authenticated;
create function public.spa_monthly_operations(p_month date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare packet jsonb:=spa_private.spa_monthly_operations_before_phone_privacy(p_month);
begin
 if spa_private.role_name()='owner' then return packet; end if;
 return spa_private.booking_without_phone(packet);
end $$;
revoke all on function public.spa_monthly_operations(date) from public,anon,authenticated;
grant execute on function public.spa_monthly_operations(date) to authenticated,service_role;

alter function public.spa_dashboard() rename to spa_dashboard_before_phone_privacy;
alter function public.spa_dashboard_before_phone_privacy() set schema spa_private;
revoke all on function spa_private.spa_dashboard_before_phone_privacy() from public,anon,authenticated;
create function public.spa_dashboard() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare packet jsonb:=spa_private.spa_dashboard_before_phone_privacy();
begin
 if spa_private.role_name()='owner' then return packet; end if;
 return spa_private.booking_without_phone(packet);
end $$;
revoke all on function public.spa_dashboard() from public,anon,authenticated;
grant execute on function public.spa_dashboard() to authenticated,service_role;

create function public.spa_pos_customer_lookup(p_phone text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare tel text;
begin
 perform spa_private.require_permission('pos.use');
 perform spa_private.require_permission('customers.view');
 if length(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g')) not between 8 and 15 then return null; end if;
 tel:=regexp_replace(p_phone,'[^0-9]','','g');
 if tel like '886%' then tel:='0'||regexp_replace(substr(tel,4),'^0',''); end if;
 return (select jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'customer_type',c.customer_type,'tier',c.tier,
  'balance_cents',coalesce((select sum(amount_cents) from public.spa_wallet_entries where customer_id=c.id),0))
  from public.spa_customers c where c.phone=tel and c.status='active' and c.archived_at is null);
end $$;
revoke all on function public.spa_pos_customer_lookup(text) from public,anon,authenticated;
grant execute on function public.spa_pos_customer_lookup(text) to authenticated,service_role;
-- Normalize old cached clients as well as the new single POS checkbox.
alter function public.spa_pos_checkout_with_coupon(uuid,uuid,jsonb,bigint,text,text,uuid,bigint) rename to pos_checkout_before_designated_unification;
alter function public.pos_checkout_before_designated_unification(uuid,uuid,jsonb,bigint,text,text,uuid,bigint) set schema spa_private;
revoke all on function spa_private.pos_checkout_before_designated_unification(uuid,uuid,jsonb,bigint,text,text,uuid,bigint) from public,anon,authenticated;
create function public.spa_pos_checkout_with_coupon(p_request uuid,p_customer uuid,p_items jsonb,p_discount bigint,p_method text,p_note text default '',p_coupon uuid default null,p_expected_total bigint default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform spa_private.require_permission('pos.use');
 if exists(select 1 from public.spa_sale_requests where request_id=p_request and kind='pos' and payload->'items'=p_items) then return spa_private.pos_checkout_before_designated_unification(p_request,p_customer,p_items,p_discount,p_method,p_note,p_coupon,p_expected_total); end if;
 if exists(select 1 from spa_private.payroll_notices where rule_id=spa_private.payroll_notice_rule_on((now() at time zone 'Asia/Taipei')::date)) then
  select jsonb_agg(x||case when x->>'item_type'='service' then jsonb_build_object('designated_client',coalesce((x->>'designated_client')::boolean,false) or coalesce((x->>'self_sourced_client')::boolean,false),'self_sourced_client',false) else '{}'::jsonb end order by n)
  into p_items from jsonb_array_elements(p_items) with ordinality a(x,n);
 end if;
 return spa_private.pos_checkout_before_designated_unification(p_request,p_customer,p_items,p_discount,p_method,p_note,p_coupon,p_expected_total);
end $$;
revoke all on function public.spa_pos_checkout_with_coupon(uuid,uuid,jsonb,bigint,text,text,uuid,bigint) from public,anon,authenticated;
grant execute on function public.spa_pos_checkout_with_coupon(uuid,uuid,jsonb,bigint,text,text,uuid,bigint) to authenticated,service_role;
update public.spa_payroll_runs set needs_recalculation=true where status='draft';
notify pgrst,'reload schema';
commit;
