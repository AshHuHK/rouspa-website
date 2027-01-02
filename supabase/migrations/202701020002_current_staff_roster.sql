begin;

-- Keep the next-month submission contract. Derive the current month and the
-- employee from the same authenticated plan, including weekly fallbacks.
create or replace function public.spa_staff_schedule_plan() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 result jsonb:=spa_private.spa_staff_schedule_plan_without_reminder();
 person uuid:=spa_private.current_staff_id();
 role text:=spa_private.staff_schedule_role(person);
 next_month date:=(result->>'target_month')::date;
 first_day date:=(next_month-interval '1 month')::date;
 current_days jsonb;
begin
 select jsonb_agg(to_jsonb(d) order by d.business_date) into current_days
 from (
  select first_day+i as business_date,w.is_working,w.start_minute,w.end_minute,w.source,
   a.appointment_count,a.can_turn_off
  from generate_series(0,next_month-first_day-1) i
  cross join lateral spa_private.staff_shift_window(person,first_day+i) w
  cross join lateral (
   select count(*)::int as appointment_count,
    count(*) filter (where b.status in ('pending','confirmed','checked_in','in_service'))=0 as can_turn_off
   from public.spa_appointments b
   where b.staff_id=person and b.business_date=first_day+i and b.status not in ('cancelled','no_show')
  ) a
 ) d;
 return (result-'max_off_per_day')||jsonb_build_object('scheduling_mode','free',
  'current_days',current_days,
  'schedule_reminder',(select jsonb_build_object('role_code',r.role_code,'name',r.name,'text',r.reminder_text,'version',r.version)
   from public.spa_schedule_role_reminders r where r.role_code=role));
end $$;

commit;
