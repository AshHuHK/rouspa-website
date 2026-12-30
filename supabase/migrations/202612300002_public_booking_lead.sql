begin;
select pg_advisory_xact_lock(726001);

-- Staff at the counter keep the existing lead time. Online changes and new
-- bookings share the same inclusive deadline, after receipt replay checks.
create or replace function spa_private.booking_lead_met(
  at_time timestamptz, counter boolean default false, submitting boolean default false
) returns boolean language plpgsql stable set search_path='' as $$
begin
 if counter then return at_time>now()+interval '30 minutes'; end if;
 if at_time>=now()+interval '1 hour' then return true; end if;
 if submitting and at_time>now() then raise exception 'BOOKING_CALL_REQUIRED'; end if;
 return false;
end $$;
revoke all on function spa_private.booking_lead_met(timestamptz,boolean,boolean) from public,anon,authenticated;

-- Preserve existing grants, validation order, retry behavior and slot columns.
-- Check each replacement exactly once so a different schema cannot be partially patched.
do $patch$
declare f regprocedure; needle text; replacement text; body text;
begin
 for f,needle,replacement in select * from (values
 ('public.spa_create_booking(uuid,uuid,date,timestamptz,uuid,text,text,int,text)'::regprocedure,
  $a$p_start<=now()+interval '30 minutes'$a$,
  $b$not spa_private.booking_lead_met(p_start,spa_private.has_permission('appointments.manage'),true)$b$),
 ('public.spa_availability(uuid,date,uuid)'::regprocedure,
  $a$start_at>now()+interval '30 minutes'$a$,
  $b$spa_private.booking_lead_met(start_at,spa_private.has_permission('appointments.manage'))$b$),
 ('public.spa_customer_reschedule(uuid,uuid,uuid,date,timestamptz,uuid,text)'::regprocedure,
  $a$p_start<=now()+interval '30 minutes'$a$,
  'not spa_private.booking_lead_met(p_start,false,true)'),
 ('public.spa_customer_availability(uuid,uuid,date,uuid)'::regprocedure,
  $a$start_at>now()+interval '30 minutes'$a$,'spa_private.booking_lead_met(start_at)'),
 ('public.spa_public_available_staff(uuid,date,timestamptz)'::regprocedure,
  $a$p_start<=now()+interval '30 minutes'$a$,'not spa_private.booking_lead_met(p_start)'),

 -- A future slot with staff but available=false is an enquiry, never an online option.
 ('public.spa_public_slots(uuid,date,uuid)'::regprocedure,
  $a$start_at>now()+interval '30 minutes'$a$,'start_at>now()'),
 ('public.spa_public_slots(uuid,date,uuid)'::regprocedure,
  'available:=available_staff_count>0;',
  'available:=available_staff_count>0 and spa_private.booking_lead_met(start_at);'),

 -- Look past a phone-only opening for the first genuinely bookable slot.
 ('public.spa_booking_calendar(uuid,date,uuid)'::regprocedure,
  'slot_count int;','slot_count int; phone_until timestamptz; cutoff timestamptz;'),
 ('public.spa_booking_calendar(uuid,date,uuid)'::regprocedure,
  'slot_count:=0;', 'slot_count:=0; phone_until:=null; cutoff:=null;'),
 ('public.spa_booking_calendar(uuid,date,uuid)'::regprocedure,
  $a$at_time>now()+interval '30 minutes'$a$, 'at_time>now()'),
 ('public.spa_booking_calendar(uuid,date,uuid)'::regprocedure,
  'if staff_count>0 then slot_count:=1; exit; end if;',
  $b$if staff_count>0 then
      if spa_private.booking_lead_met(at_time) then
       slot_count:=1; cutoff:=at_time-interval '1 hour'; exit;
      end if;
      phone_until:=at_time; staff_count:=0;
     end if;$b$),
 ('public.spa_booking_calendar(uuid,date,uuid)'::regprocedure,
  $a$'available_slots',slot_count$a$,
  $b$'available_slots',slot_count,'online_cutoff',cutoff,'phone_until',phone_until$b$),
 ('public.spa_booking_calendar(uuid,date,uuid)'::regprocedure,
  $a$when slot_count=0 then 'full'$a$,
  $b$when slot_count=0 and phone_until is not null then 'phone' when slot_count=0 then 'full'$b$)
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
