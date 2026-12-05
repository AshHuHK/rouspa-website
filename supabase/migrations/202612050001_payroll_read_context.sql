-- Read-only payroll metadata must not run a whole payroll calculation.
-- Keep spa_payroll_admin available for older clients and existing server readers.
begin;
create or replace function public.spa_payroll_context(p_from date,p_to date,p_rule uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; version public.spa_payroll_rule_versions;
begin
 perform spa_private.require_permission('payroll.view');
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'INVALID_DATE'; end if;
 if p_rule is null then select * into version from public.spa_payroll_rule_versions where status='active' and effective_from<=p_to order by effective_from desc,version_no desc limit 1;
 else select * into version from public.spa_payroll_rule_versions where id=p_rule;
  if not found then raise exception 'NOT_FOUND'; end if;
 end if;
 result:=jsonb_build_object(
  'staff',coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('job_title_name',j.name,'employment_type_name',e.name,'job_title_code',j.code,'hr_rank_no',array_position(array['ft_probation','ft_junior','ft_senior_junior','ft_mid','ft_senior_mid','ft_advanced'],j.code)) order by s.display_order,s.name) from public.spa_staff s join public.spa_job_titles j on j.id=s.job_title_id join public.spa_employment_types e on e.code=s.employment_type_code),'[]'),
  'job_titles',coalesce((select jsonb_agg(to_jsonb(j) order by display_order) from public.spa_job_titles j where j.active),'[]'),
  'employment_types',coalesce((select jsonb_agg(to_jsonb(e) order by display_order) from public.spa_employment_types e where e.active),'[]'),
  'compensation_profiles',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('job_title_name',j.name,'employment_type_name',e.name) order by j.display_order,e.display_order) from public.spa_compensation_profiles c join public.spa_job_titles j on j.id=c.job_title_id join public.spa_employment_types e on e.code=c.employment_type_code),'[]'),
  'rules',coalesce((select jsonb_agg(to_jsonb(v) order by version_no desc) from public.spa_payroll_rule_versions v),'[]'),
  'rates',coalesce((select jsonb_agg(to_jsonb(r) order by overtime_type,employment_type_code,start_minute) from public.spa_payroll_overtime_rates r),'[]'),
  'tiers',coalesce((select jsonb_agg(to_jsonb(t)||jsonb_build_object('job_title_name',j.name,'employment_type_name',e.name) order by j.display_order,e.display_order,metric,threshold_from) from public.spa_payroll_commission_tiers t join public.spa_job_titles j on j.id=t.job_title_id join public.spa_employment_types e on e.code=t.employment_type_code),'[]'),
  'time_entries',coalesce((select jsonb_agg(to_jsonb(t)||jsonb_build_object('employee',s.name) order by t.work_date desc,t.started_at desc) from public.spa_time_entries t join public.spa_staff s on s.id=t.staff_id where t.work_date between p_from and p_to),'[]'),
  'overtime',coalesce((select jsonb_agg(to_jsonb(o)||jsonb_build_object('employee',s.name) order by work_date desc) from public.spa_overtime_entries o join public.spa_staff s on s.id=o.staff_id where o.work_date between p_from and p_to),'[]'),
  'adjustments',coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('employee',s.name) order by a.created_at desc) from public.spa_payroll_adjustments a join public.spa_staff s on s.id=a.staff_id where a.period_start between p_from and p_to),'[]'),
  'runs',coalesce((select jsonb_agg(to_jsonb(r) order by period_start desc) from public.spa_payroll_runs r limit 24),'[]'),
  'preview','[]'::jsonb,'preview_included',false,'period_start',p_from,'period_end',p_to);
 if version.calculation_engine='ordered_v2' then
  result:=result||jsonb_build_object('compensation_profiles',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('job_title_name',j.name,'job_title_code',j.code,'work_category',j.work_category,'legacy',j.legacy,'employment_type_name',e.name) order by j.display_order,e.display_order)
   from public.spa_payroll_version_profiles p join public.spa_job_titles j on j.id=p.job_title_id join public.spa_employment_types e on e.code=p.employment_type_code where p.rule_version_id=version.id),'[]'));
 end if;
 return result||jsonb_build_object('selected_rule_id',version.id,'calculation_engine',version.calculation_engine,
  'unattributed_product_lines',(select count(*) from public.spa_order_items i join public.spa_orders o on o.id=i.order_id where i.item_type='product' and i.staff_id is null and o.status='paid' and (o.paid_at at time zone 'Asia/Taipei')::date between p_from and p_to));
end $$;

revoke all on function public.spa_payroll_context(date,date,uuid) from public,anon,authenticated;
grant execute on function public.spa_payroll_context(date,date,uuid) to authenticated,service_role;

-- Avoid LLVM compilation on these large, short-lived payroll requests. These
-- function-local settings do not change calculations, global limits or snapshots.
alter function public.spa_payroll_context(date,date,uuid) set jit=off;
alter function public.spa_payroll_preview(date,date,uuid) set jit=off;
alter function public.spa_payroll_admin(date,date,uuid) set jit=off;
alter function spa_private.payroll_preview(date,date,uuid) set jit=off;
notify pgrst,'reload schema';
commit;
