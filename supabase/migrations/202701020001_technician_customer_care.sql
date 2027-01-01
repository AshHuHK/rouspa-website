-- Customer care is internal. Keep notes separate from customer-facing and financial records.
begin;
create table spa_private.care_notes (
 customer_id uuid not null references public.spa_customers(id) on delete cascade,
 id uuid not null,
 writer uuid not null,
 author text not null,
 body text not null check (length(body)<=1000),
 revision int not null default 1,
 updated_at timestamptz not null default clock_timestamp(),
 primary key(customer_id,id)
);
revoke all on spa_private.care_notes from public,anon,authenticated;
alter table spa_private.care_notes enable row level security;

-- A user's current assignment is checked on every read and write, including after a reassignment.
create function spa_private.care_allowed(cid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.spa_customers c where c.id=cid and c.archived_at is null and c.status='active'
  and (spa_private.role_name()='owner' or (spa_private.has_permission('appointments.view')
   and spa_private.own_bookings_only() and exists(
    select from public.spa_appointments a where a.customer_id=c.id and a.staff_id=spa_private.current_staff_id()
    and a.status in ('pending','confirmed','checked_in','in_service','completed')
   ))))
$$;
revoke all on function spa_private.care_allowed(uuid) from public,anon,authenticated;

-- Do not copy a phone number out of free text such as an old booking request.
create function spa_private.care_text(t text) returns text
language sql immutable set search_path='' as $$
 select regexp_replace(t,'[+＋]?[0-9０-９]([[:space:]().（）+＋－-]*[0-9０-９]){6,}','[聯絡資料已隱藏]','g')
$$;
revoke all on function spa_private.care_text(text) from public,anon,authenticated;

-- Reuse the existing scoped queries. Apply names only to the assigned technician's own rows.
do $patch$
declare f regprocedure; src text; old text; replacement text;
begin
 for f,old,replacement in values
 ('spa_private.spa_admin_bookings_without_bed(date,date)'::regprocedure,
  $a$'customer_name',case when can_manage then c.name$a$,
  $a$'customer_id',case when can_manage or a.staff_id=spa_private.current_staff_id() then c.id end,'customer_name',case when can_manage or (spa_private.own_bookings_only() and a.staff_id=spa_private.current_staff_id()) then spa_private.care_text(c.name)$a$),
 ('spa_private.spa_monthly_operations_without_bed(date)'::regprocedure,
  $a$'customer_name',case when can_manage then c.name$a$,
  $a$'customer_name',case when can_manage or (spa_private.own_bookings_only() and a.staff_id=viewer) then spa_private.care_text(c.name)$a$),
 ('spa_private.spa_dashboard_before_phone_privacy()'::regprocedure,
  $a$left(btrim(c.name),1)||'小姐' customer_name$a$,$a$spa_private.care_text(c.name) customer_name$a$),
 ('spa_private.spa_admin_bookings_without_bed(date,date)'::regprocedure,
  $a$can_manage boolean:=spa_private.has_permission('appointments.manage');$a$,
  $a$can_manage boolean:=spa_private.has_permission('appointments.manage') and not spa_private.own_bookings_only();$a$)
 loop
  src:=pg_get_functiondef(f);
  if cardinality(string_to_array(src,old))<>2 then raise exception 'Unexpected care source %',f; end if;
  execute replace(src,old,replacement);
 end loop;
end $patch$;

-- Reuse the service snapshots. Never return another person's upcoming schedule.
create view spa_private.care_history as
 select a.customer_id,a.starts_at,coalesce(a.service_name_snapshot,a.service_name) service,
  coalesce(a.duration_minutes_snapshot,round(extract(epoch from (a.ends_at-a.starts_at))/60)::int) minutes,
  coalesce(nullif(btrim(s.name),''),nullif(btrim(a.staff_name_snapshot),'')) therapist,
  spa_private.care_text(a.note) note,1 quantity,'booking' source,a.id
 from public.spa_appointments a left join public.spa_staff s on s.id=a.staff_id
 where a.status='completed'
 union all
 select o.customer_id,o.paid_at,i.name_snapshot,i.duration_minutes_snapshot,s.name,null,i.quantity,'pos',i.id
 from public.spa_orders o join public.spa_order_items i on i.order_id=o.id
 left join public.spa_staff s on s.id=i.staff_id
 where o.status='paid' and i.item_type='service' and o.customer_id is not null;
revoke all on spa_private.care_history from public,anon,authenticated;

create function public.spa_care_search(p_query text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare term text:=lower(btrim(p_query)); viewer uuid:=spa_private.current_staff_id();
begin
 perform spa_private.require_permission('appointments.view');
 if coalesce(length(term),0) not between 1 and 80 then raise exception 'INVALID_INPUT'; end if;
 return coalesce((select jsonb_agg(to_jsonb(hit) order by last_visit desc nulls last,id) from (
  select c.id,spa_private.care_text(c.name) name,h.starts_at last_visit,h.therapist,h.service,
   (select max(a.starts_at) from public.spa_appointments a where a.staff_id=viewer and a.customer_id=c.id and a.status not in ('cancelled','no_show')) my_visit
  from public.spa_customers c
  left join lateral (select * from spa_private.care_history where customer_id=c.id order by starts_at desc nulls last,id limit 1) h on true
  where (lower(btrim(c.name))=term or exists(select from public.spa_appointments a where a.customer_id=c.id and a.staff_id=viewer and lower(a.reference)=term))
   and spa_private.care_allowed(c.id)
  order by h.starts_at desc nulls last,c.id limit 30
 ) hit),'[]');
end $$;

create function public.spa_customer_care(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not spa_private.care_allowed(p_customer) then raise exception 'CARE_UNAVAILABLE'; end if;
 return (select jsonb_build_object(
  'name',spa_private.care_text(c.name),'type',c.customer_type,
  'history',coalesce((select jsonb_agg(to_jsonb(h)-'id'-'customer_id' order by h.starts_at desc nulls last,h.id)
   from spa_private.care_history h where h.customer_id=c.id),'[]'),
  'notes',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'author',n.author,'body',n.body,
    'revision',n.revision,'updated_at',n.updated_at,'editable',n.id=c.id or n.writer=auth.uid()) order by n.updated_at desc,n.id)
   from spa_private.care_notes n where n.customer_id=c.id),'[]'))
 from public.spa_customers c where c.id=p_customer);
end $$;

-- The shared preference uses the customer's ID. Each journal entry uses its own request ID.
create function public.spa_care_save(p_customer uuid,p_id uuid,p_body text,p_revision int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare n spa_private.care_notes; content text:=btrim(p_body); label text;
begin
 perform 1 from public.spa_customers where id=p_customer for update;
 if not spa_private.care_allowed(p_customer) then raise exception 'CARE_UNAVAILABLE'; end if;
 if p_id is null or p_revision is null or p_revision<0 or content is null or length(content)>1000
  or (p_id<>p_customer and content!~'[^[:space:]]') then raise exception 'INVALID_INPUT'; end if;
 if spa_private.care_text(content)<>content then raise exception 'CARE_PHONE'; end if;
 label:=case when spa_private.role_name()='owner' then '店主' else
  (select name from public.spa_staff where id=spa_private.current_staff_id()) end;
 select * into n from spa_private.care_notes where customer_id=p_customer and id=p_id;
 if found then
  if p_id<>p_customer and n.writer<>auth.uid() then raise exception 'FORBIDDEN'; end if;
  if n.writer=auth.uid() and n.body=content and n.revision=p_revision+1 then return public.spa_customer_care(p_customer); end if;
  if n.revision<>p_revision then raise exception 'CARE_CONFLICT'; end if;
  update spa_private.care_notes set body=content,revision=revision+1,writer=auth.uid(),author=label,updated_at=clock_timestamp()
   where customer_id=p_customer and id=p_id;
 else
  if p_revision<>0 then raise exception 'CARE_CONFLICT'; end if;
  insert into spa_private.care_notes(customer_id,id,writer,author,body) values(p_customer,p_id,auth.uid(),label,content);
 end if;
 perform spa_private.audit('customer.care_saved',p_customer::text,jsonb_build_object('entry',p_id,'revision',p_revision+1));
 return public.spa_customer_care(p_customer);
end $$;
revoke all on function public.spa_care_search(text),public.spa_customer_care(uuid),public.spa_care_save(uuid,uuid,text,int) from public,anon,authenticated;
grant execute on function public.spa_care_search(text),public.spa_customer_care(uuid),public.spa_care_save(uuid,uuid,text,int) to authenticated;
notify pgrst,'reload schema';
commit;
