begin;

-- An individual appointment choice, not a new billable service.
alter table public.spa_appointments add column if not exists treatment_plan text
  check (treatment_plan is null or (duration_minutes_snapshot in (90,120)
    and treatment_plan in ('森呼吸','墨玉烏','薑暖陽')));

-- Keep older clients and staff-created bookings on the existing signature.
create or replace function public.spa_create_booking_with_plan(
  p_request uuid, p_service uuid, p_date date, p_start timestamptz, p_staff uuid,
  p_name text, p_phone text, p_note text, p_plan text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt jsonb;
  previous_plan text;
  minutes integer;
  replay boolean;
begin
  perform pg_advisory_xact_lock(726001);
  select treatment_plan into previous_plan from public.spa_appointments where request_id=p_request;
  replay := found;
  if replay then
    if previous_plan is distinct from p_plan then raise exception 'REQUEST_CONFLICT'; end if;
  else
    select duration_minutes into minutes from public.spa_services
      where id=p_service and active and status='active' and online_booking_enabled for share;
    if not found then raise exception 'INVALID_SERVICE'; end if;
    if minutes in (90,120) then
      if p_plan is null or p_plan not in ('森呼吸','墨玉烏','薑暖陽') then raise exception 'INVALID_INPUT'; end if;
    elsif p_plan is not null then
      raise exception 'INVALID_INPUT';
    end if;
  end if;

  -- Existing identity, availability, capacity and full retry checks run unchanged.
  receipt := public.spa_create_booking(p_request,p_service,p_date,p_start,p_staff,p_name,p_phone,0,p_note);
  if receipt ? 'error' or p_plan is null then return receipt; end if;
  if not replay then
    -- All booking views consume one of these two names. Never edit the catalogue.
    update public.spa_appointments
      set treatment_plan=p_plan,
          service_name=service_name || ' · ' || p_plan,
          service_name_snapshot=service_name_snapshot || ' · ' || p_plan
      where request_id=p_request and service_id=p_service and duration_minutes_snapshot in (90,120);
    if not found then raise exception 'INVALID_SERVICE'; end if;
  end if;
  return receipt || jsonb_build_object('treatment_plan',p_plan);
end $$;

revoke all on function public.spa_create_booking_with_plan(uuid,uuid,date,timestamptz,uuid,text,text,text,text) from public;
grant execute on function public.spa_create_booking_with_plan(uuid,uuid,date,timestamptz,uuid,text,text,text,text) to anon,authenticated,service_role;
notify pgrst, 'reload schema';
commit;
