-- Preserve the existing access checks, wallet, packages and booking order.
begin;
do $patch$
declare
 f regprocedure:='public.spa_customer_detail(uuid)'::regprocedure;
 body text:=pg_get_functiondef(f);
 needle text:=$old$'status',a.status,'review_token'$old$;
begin
 if cardinality(string_to_array(body,needle))<>2 then
  raise exception 'Unexpected customer detail version';
 end if;
 execute replace(body,needle,$new$'status',a.status,
  'therapist',case when a.status='completed' and spa_private.role_name()='owner' then
   coalesce((select nullif(btrim(s.name),'') from public.spa_staff s where s.id=a.staff_id),
            nullif(btrim(a.staff_name_snapshot),''))
  end,'review_token'$new$);
end $patch$;
commit;
