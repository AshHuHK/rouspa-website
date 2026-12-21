begin;

-- Confirm against the same effective shift used by availability. Keep the
-- original approval routine, including its date, permission and booking guards.
create function public.spa_schedule_approve_checked(p_id uuid,p_note text,p_expected_working boolean,p_expected_start int,p_expected_end int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.spa_staff_schedule_change_requests; w record;
begin
 perform spa_private.require_permission('team.manage');
 perform pg_advisory_xact_lock(726001);
 perform pg_advisory_xact_lock(726101);
 select * into r from public.spa_staff_schedule_change_requests where id=p_id for update;
 if not found then raise exception 'NOT_FOUND'; end if;
 if r.status<>'pending' then raise exception 'INVALID_TRANSITION'; end if;
 select * into w from spa_private.staff_shift_window(r.staff_id,r.business_date);
 if w.is_working is distinct from p_expected_working or
  (w.is_working and (w.start_minute is distinct from p_expected_start or w.end_minute is distinct from p_expected_end))
 then raise exception 'SCHEDULE_STALE'; end if;
 perform public.spa_staff_schedule_request_review(p_id,true,p_note);
 select * into w from spa_private.staff_shift_window(r.staff_id,r.business_date);
 if w.is_working is distinct from r.desired_working or
  (w.is_working and (w.start_minute<>r.desired_start_minute or w.end_minute<>r.desired_end_minute))
 then raise exception 'SCHEDULE_STALE'; end if;
 return jsonb_build_object('is_working',w.is_working,'start_minute',w.start_minute,'end_minute',w.end_minute);
end $$;

-- One ledger for counter adjustments, checkout redemptions and refunds.
-- Booking resets still target only rows linked to an appointment.
alter table public.spa_package_entries
 alter column appointment_id drop not null,
 drop constraint spa_package_entries_delta_check,
 add column manual_request uuid unique,
 add column usage_date date,
 add column manual_actor uuid references auth.users,
 add column reversed_entry uuid unique references public.spa_package_entries,
 add column manual_value_cents bigint,
 add constraint spa_package_entry_kind check (
  (appointment_id is not null and delta in (-1,1) and manual_request is null
   and usage_date is null and manual_actor is null and reversed_entry is null and manual_value_cents is null)
  or (appointment_id is null and manual_request is not null and manual_actor is not null
   and usage_date is not null and manual_value_cents is not null
   and ((delta between -200 and -1 and reversed_entry is null and manual_value_cents>=0)
     or (delta between 1 and 200 and reversed_entry is not null and manual_value_cents<=0)))
 );
create index spa_entries_by_package on public.spa_package_entries(package_id,created_at);

create function public.spa_package_ledger(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform spa_private.require_role(array['owner']);
 return coalesce((select jsonb_agg(jsonb_build_object(
  'id',p.id,'name',p.name,'service_name',s.name,'sessions',p.sessions,
  'bought',(p.created_at at time zone 'Asia/Taipei')::date,
  'expires',(p.expires_at at time zone 'Asia/Taipei')::date,
  'paid_cents',p.paid_cents,'method',c.method,'remaining',p.sessions+history.balance,'entries',history.entries
 ) order by p.created_at desc,p.id)
 from public.spa_packages p join public.spa_services s on s.id=p.service_id
 left join public.spa_cash_entries c on c.request_id=p.request_id and c.customer_id=p.customer_id and c.category='package'
 cross join lateral (
  select coalesce(sum(e.delta),0) balance,coalesce(jsonb_agg(jsonb_build_object(
   'id',e.id,'date',coalesce(e.usage_date,(e.created_at at time zone 'Asia/Taipei')::date),
   'delta',e.delta,'manual',e.manual_request is not null,'reference',a.reference,
   'reversed',exists(select 1 from public.spa_package_entries x where x.reversed_entry=e.id)
  ) order by coalesce(e.usage_date,(e.created_at at time zone 'Asia/Taipei')::date),e.created_at,e.delta,e.id),'[]') entries
  from public.spa_package_entries e left join public.spa_appointments a on a.id=e.appointment_id
  where e.package_id=p.id
 ) history where p.customer_id=p_customer),'[]'::jsonb);
end $$;

create function public.spa_package_record(p_request uuid,p_customer uuid,p_package uuid,p_date date,p_count int,p_expected_entries int,p_reverse uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 pkg public.spa_packages; prior public.spa_package_entries; original public.spa_package_entries;
 remaining int; n int; amount bigint; used_value bigint; new_id uuid;
 today date:=(now() at time zone 'Asia/Taipei')::date;
begin
 perform spa_private.require_role(array['owner']);
 perform pg_advisory_xact_lock(726001);
 perform pg_advisory_xact_lock(726099);
 if p_request is null or p_date is null or p_count is null or p_count not between 1 and 200 then raise exception 'INVALID_INPUT'; end if;
 perform 1 from public.spa_customers where id=p_customer and status='active' and archived_at is null for update;
 if not found then raise exception 'CUSTOMER_UNAVAILABLE'; end if;
 select * into pkg from public.spa_packages where id=p_package and customer_id=p_customer for update;
 if not found then raise exception 'INVALID_PACKAGE'; end if;
 select * into prior from public.spa_package_entries where manual_request=p_request;
 if found then
  if prior.package_id<>p_package or prior.usage_date<>p_date or abs(prior.delta)<>p_count
     or prior.reversed_entry is distinct from p_reverse or prior.manual_actor<>auth.uid()
  then raise exception 'REQUEST_CONFLICT'; end if;
  return public.spa_package_ledger(p_customer);
 end if;
 select pkg.sessions+coalesce(sum(delta),0),count(*),coalesce(sum(manual_value_cents),0)
 into remaining,n,used_value from public.spa_package_entries where package_id=p_package;
 if n is distinct from p_expected_entries then raise exception 'PACKAGE_STALE'; end if;
 if p_reverse is null then
  if p_date<(pkg.created_at at time zone 'Asia/Taipei')::date or p_date>today or p_date>(pkg.expires_at at time zone 'Asia/Taipei')::date
  then raise exception 'PACKAGE_DATE'; end if;
  if p_count>remaining then raise exception 'INSUFFICIENT_CREDITS'; end if;
  amount:=pkg.paid_cents/pkg.sessions*p_count;
  if p_count=remaining then
   select pkg.paid_cents-used_value-coalesce(sum(ch.revenue_cents-a.tea_cents),0) into amount
   from public.spa_checkouts ch join public.spa_appointments a on a.id=ch.appointment_id
   where ch.package_id=p_package and ch.refunded_at is null;
  end if;
 else
  select * into original from public.spa_package_entries where id=p_reverse and package_id=p_package
    and manual_request is not null and delta=-p_count and usage_date=p_date;
  if not found or exists(select 1 from public.spa_package_entries where reversed_entry=p_reverse)
    or remaining+p_count>pkg.sessions then raise exception 'PACKAGE_REVERSED'; end if;
  amount:=-original.manual_value_cents;
 end if;
 insert into public.spa_package_entries(package_id,delta,manual_request,usage_date,manual_actor,reversed_entry,manual_value_cents)
 values(p_package,case when p_reverse is null then -p_count else p_count end,p_request,p_date,auth.uid(),p_reverse,amount)
 returning id into new_id;
 perform spa_private.audit(case when p_reverse is null then 'package.manual_use' else 'package.manual_reversal' end,
  p_package::text,jsonb_build_object('entry',new_id,'date',p_date,'count',p_count,'reverses',p_reverse,'value_cents',amount));
 return public.spa_package_ledger(p_customer);
end $$;

-- Keep existing checkout, report and AI permission logic in place. Subtract
-- manual uses when allocating the last session and reporting the open balance.
-- Abort the transaction if any installed function differs at the edit point.
do $patch$
declare f regprocedure; body text; needle text; replacement text;
begin
 for f,needle,replacement in select * from (values
  ('public.spa_checkout(uuid,uuid,bigint,bigint,uuid,bigint,text)'::regprocedure,
   'then pkg.paid_cents-coalesce((select sum(ch.revenue_cents-ap.tea_cents)',
   'then pkg.paid_cents-coalesce((select sum(me.manual_value_cents) from public.spa_package_entries me where me.package_id=pkg.id),0)-coalesce((select sum(ch.revenue_cents-ap.tea_cents)'),
  ('public.spa_report(date,date)'::regprocedure,
   'sum(p.paid_cents-coalesce((select sum(ch.revenue_cents-a.tea_cents)',
   'sum(p.paid_cents-coalesce((select sum(me.manual_value_cents) from public.spa_package_entries me where me.package_id=p.id),0)-coalesce((select sum(ch.revenue_cents-a.tea_cents)'),
  ('spa_private.spa_ai_business_snapshot_with_reviews(date,date)'::regprocedure,
   'sum(p.paid_cents-coalesce(used.used_cents,0))',
   'sum(p.paid_cents-coalesce((select sum(me.manual_value_cents) from public.spa_package_entries me where me.package_id=p.id),0)-coalesce(used.used_cents,0))')
 ) changes loop
  body:=pg_get_functiondef(f);
  if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected function version %',f; end if;
  execute replace(body,needle,replacement);
 end loop;
end $patch$;

revoke all on function public.spa_package_ledger(uuid),public.spa_package_record(uuid,uuid,uuid,date,int,int,uuid),public.spa_schedule_approve_checked(uuid,text,boolean,int,int) from public,anon,authenticated;
grant execute on function public.spa_package_ledger(uuid),public.spa_package_record(uuid,uuid,uuid,date,int,int,uuid),public.spa_schedule_approve_checked(uuid,text,boolean,int,int) to authenticated;
notify pgrst,'reload schema';
commit;
