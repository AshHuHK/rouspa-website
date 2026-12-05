-- One-time, owner-authorized cleanup. Run only after the deletion scope has
-- been reviewed and confirmed. Replace __REVIEWED_STAFF_ID__ with the reviewed
-- UUID before running. Not an automatic installation migration.
begin;
do $cleanup$
declare target public.spa_staff; accounts uuid[]; usernames text[]; actor uuid;
 dependency record; n bigint; targets int;
 allowed_staff text[]:=array['public.spa_roles','public.spa_staff_services','spa_private.payroll_notice_staff','spa_private.payroll_classifications'];
 allowed_auth text[]:=array['public.spa_roles','auth.identities','auth.sessions'];
begin
 perform pg_advisory_xact_lock(726001);perform pg_advisory_xact_lock(726002);
 perform pg_advisory_xact_lock(726004);perform pg_advisory_xact_lock(726005);
 perform pg_advisory_xact_lock(726006);perform pg_advisory_xact_lock(726099);
 select user_id into actor from public.spa_roles where role='owner' and active limit 1;
 if actor is null then raise exception 'OWNER_REQUIRED'; end if;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 select count(*) into targets from public.spa_staff where btrim(name)='沐茗';
 if targets=0 then return; end if;
 if targets<>1 then raise exception 'CLEANUP_AMBIGUOUS_PERSON'; end if;
 select * into target from public.spa_staff where id='__REVIEWED_STAFF_ID__'::uuid and btrim(name)='沐茗' for update;
 if not found then raise exception 'CLEANUP_IDENTITY_CHANGED'; end if;
 if target.archived_at is null then raise exception 'CLEANUP_PERSON_NOT_ARCHIVED'; end if;
 if exists(select 1 from public.spa_roles where staff_id=target.id and (active or role='owner' or user_id=actor)) then raise exception 'CLEANUP_ACCOUNT_NOT_DISABLED'; end if;
 select array_agg(user_id),array_agg(login_name) into accounts,usernames from public.spa_roles where staff_id=target.id;
 if exists(select 1 from public.spa_payroll_runs where calculation_snapshot::text like '%'||target.id::text||'%') then raise exception 'CLEANUP_SAVED_PAYROLL_REFERENCE'; end if;
 for dependency in
  select ns.nspname sn,c.relname tn,a.attname cn from pg_constraint k
  join pg_class c on c.oid=k.conrelid join pg_namespace ns on ns.oid=c.relnamespace
  join pg_attribute a on a.attrelid=c.oid and a.attnum=any(k.conkey)
  where k.contype='f' and k.confrelid='public.spa_staff'::regclass
 loop
  if not (dependency.sn||'.'||dependency.tn)=any(allowed_staff) then
   execute format('select count(*) from %I.%I where %I=$1',dependency.sn,dependency.tn,dependency.cn) into n using target.id;
   if n>0 then raise exception 'CLEANUP_BUSINESS_REFERENCE: %.%',dependency.sn,dependency.tn; end if;
  end if;
 end loop;
 for dependency in
  select ns.nspname sn,c.relname tn,a.attname cn from pg_constraint k
  join pg_class c on c.oid=k.conrelid join pg_namespace ns on ns.oid=c.relnamespace
  join pg_attribute a on a.attrelid=c.oid and a.attnum=any(k.conkey)
  where k.contype='f' and k.confrelid='auth.users'::regclass
 loop
  if not (dependency.sn||'.'||dependency.tn)=any(allowed_auth) then
   execute format('select count(*) from %I.%I where %I=any($1)',dependency.sn,dependency.tn,dependency.cn) into n using accounts;
   if n>0 then raise exception 'CLEANUP_AUTH_BUSINESS_REFERENCE: %.%',dependency.sn,dependency.tn; end if;
  end if;
 end loop;
 delete from spa_private.payroll_notice_staff where staff_id=target.id;
 delete from spa_private.payroll_classifications where staff_id=target.id;
 delete from public.spa_staff_services where staff_id=target.id;
 delete from public.spa_roles where staff_id=target.id;
 delete from public.spa_staff_login_limits where login_hash in (select md5(lower(btrim(x))) from unnest(usernames)x where x is not null);
 delete from public.spa_staff where id=target.id;
 -- Supabase Auth cascades identities and sessions; old tokens also lose their
 -- personnel/role mapping. Other users and the owner are outside this scope.
 delete from auth.users where id=any(accounts);
 perform spa_private.audit('maintenance.unused_personnel_removed',target.id::text,jsonb_build_object('personnel_count',1,'login_count',coalesce(array_length(accounts,1),0)));
end $cleanup$;
commit;
select not exists(select 1 from public.spa_staff where btrim(name)='沐茗') personnel_removed;
