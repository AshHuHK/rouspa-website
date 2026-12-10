-- Owner-requested weekly default: every day 10:00–22:00 Taipei time.
-- Special-date overrides and employee rosters retain their existing values.
-- Existing booking guards must approve the whole change; never bypass them.
begin;
select pg_advisory_xact_lock(726001);

alter table public.spa_settings alter column opening_minute set default 600;
alter table public.spa_settings alter column closing_minute set default 1320;
alter table public.spa_business_hours alter column opening_minute set default 600;
alter table public.spa_business_hours alter column closing_minute set default 1320;
alter table public.spa_business_day_overrides alter column opening_minute set default 600;
alter table public.spa_business_day_overrides alter column closing_minute set default 1320;

update public.spa_settings set opening_minute=600,closing_minute=1320;
insert into public.spa_business_hours(weekday,is_open,opening_minute,closing_minute,updated_at)
select weekday,true,600,1320,now() from generate_series(0,6) weekday
on conflict(weekday) do update set is_open=true,opening_minute=600,closing_minute=1320,updated_at=excluded.updated_at;

select spa_private.audit('business_hours.default_updated','weekly',jsonb_build_object('is_open',true,'opening_minute',600,'closing_minute',1320,'days',7));
commit;
