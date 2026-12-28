-- Opening and roster windows admit STARTS. Only the actual service occupies
-- the technician. Keep blocked_until as the historical cleanup reminder.
begin;
select pg_advisory_xact_lock(726001);

-- Both read and write RPCs use these two candidate functions. Preserve the
-- original allocation order, service snapshots and all other checks.
-- Patch only known clauses, aborting the entire change on any schema drift.
do $patch$
declare
 f regprocedure;
 needle text;
 replacement text;
 body text;
begin
 for f,needle,replacement in select * from (values
  ('spa_private.candidates(uuid,date,timestamptz,uuid)'::regprocedure,
   't.blocked<=((p_date::timestamp','p_start<((p_date::timestamp'),
  ('spa_private.candidates(uuid,date,timestamptz,uuid)'::regprocedure,
   'o.starts_at<t.blocked','o.starts_at<t.finish'),
  ('spa_private.candidates(uuid,date,timestamptz,uuid)'::regprocedure,
   'a.starts_at<t.blocked and a.blocked_until>p_start','a.starts_at<t.finish and a.ends_at>p_start'),

  ('spa_private.reschedule_candidates(uuid,date,timestamptz,uuid,boolean)'::regprocedure,
   'p_start+(a.blocked_until-a.starts_at)<=((p_date::timestamp','p_start<((p_date::timestamp'),
  ('spa_private.reschedule_candidates(uuid,date,timestamptz,uuid,boolean)'::regprocedure,
   'o.starts_at<p_start+(a.blocked_until-a.starts_at)','o.starts_at<p_start+(a.ends_at-a.starts_at)'),
  ('spa_private.reschedule_candidates(uuid,date,timestamptz,uuid,boolean)'::regprocedure,
   'other.starts_at<p_start+(a.blocked_until-a.starts_at) and other.blocked_until>p_start',
   'other.starts_at<p_start+(a.ends_at-a.starts_at) and other.ends_at>p_start'),

  -- Reassignment is also available during service. Check the booked start,
  -- never the current time. Keep the existing completed-order correction path.
  ('public.spa_appointment_reassign(uuid,uuid,text)'::regprocedure,
   $old$or a.blocked_until>((a.business_date::timestamp+make_interval(mins=>roster.end_minute)) at time zone cfg.timezone)
   or exists(select 1 from public.spa_time_off o where o.staff_id=p_staff and o.starts_at<a.blocked_until and o.ends_at>a.starts_at)
   or exists(select 1 from public.spa_appointments other where other.id<>a.id and other.staff_id=p_staff and other.status in ('pending','confirmed','checked_in','in_service','completed') and other.starts_at<a.blocked_until and other.blocked_until>a.starts_at)
  then raise exception 'STAFF_NOT_AVAILABLE'; end if;$old$,
   $new$or a.starts_at>=((a.business_date::timestamp+make_interval(mins=>roster.end_minute)) at time zone cfg.timezone)
  then raise exception 'STAFF_START_OUTSIDE_SHIFT'; end if;
  if exists(select 1 from public.spa_time_off o where o.staff_id=p_staff and o.starts_at<a.ends_at and o.ends_at>a.starts_at)
  then raise exception 'STAFF_LEAVE_CONFLICT'; end if;
  if exists(select 1 from public.spa_appointments other where other.id<>a.id and other.staff_id=p_staff and other.status in ('pending','confirmed','checked_in','in_service','completed') and other.starts_at<a.ends_at and other.ends_at>a.starts_at)
  then raise exception 'STAFF_SERVICE_CONFLICT'; end if;$new$),

  -- Also enforce [start,end) when the actual write races another transaction.
  ('spa_private.guard_appointment()'::regprocedure,
   'a.starts_at<new.blocked_until and a.blocked_until>new.starts_at',
   'a.starts_at<new.ends_at and a.ends_at>new.starts_at'),
  ('spa_private.leave_booking_guard()'::regprocedure,'a.blocked_until>new.starts_at','a.ends_at>new.starts_at'),
  ('public.spa_time_off_save(uuid,timestamptz,timestamptz,text)'::regprocedure,
   'and blocked_until>p_start','and ends_at>p_start'),

  -- Saving, approving or restoring a schedule must preserve booked starts.
  ('spa_private.check_staff_booking_window(uuid,date)'::regprocedure,'a.blocked_until>','a.starts_at>='),
  ('spa_private.check_store_booking_window(date)'::regprocedure,'a.blocked_until>','a.starts_at>='),
  ('public.spa_daily_shift_save(uuid,date,boolean,int,int,text)'::regprocedure,
   'a.blocked_until>range_end','a.starts_at>=range_end'),
  ('public.spa_daily_shift_bulk_save(uuid,date[],boolean,int,int,text)'::regprocedure,'a.blocked_until>','a.starts_at>='),
  ('public.spa_daily_shift_bulk_delete(uuid,date[])'::regprocedure,'a.blocked_until>','a.starts_at>='),
  ('public.spa_weekly_shift_save(uuid,int,boolean,int,int)'::regprocedure,'a.blocked_until>','a.starts_at>=')
 ) changes loop
  body:=pg_get_functiondef(f);
  if cardinality(string_to_array(body,needle))<>2 then
   raise exception 'Unexpected booking function version: % (%)',f,left(needle,35);
  end if;
  execute replace(body,needle,replacement);
 end loop;
end $patch$;
notify pgrst,'reload schema';
commit;
