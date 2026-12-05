begin;

-- Preserve the selected promotion and original retry payload without changing
-- historical sales or their payroll snapshots. The table is not exposed by
-- PostgREST and is accessible only inside the protected checkout function.
create table spa_private.pos_discount_requests (
 request_id uuid primary key,
 order_id uuid not null unique references public.spa_orders on delete cascade,
 payload jsonb not null,
 result jsonb not null,
 created_at timestamptz not null default now()
);
alter table spa_private.pos_discount_requests enable row level security;
revoke all on spa_private.pos_discount_requests from public,anon,authenticated;

create function public.spa_pos_checkout_discount(
 p_request uuid,p_customer uuid,p_items jsonb,p_discount_code text,p_method text,
 p_note text default '',p_coupon uuid default null,p_expected_total bigint default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior spa_private.pos_discount_requests; payload jsonb; sale jsonb;
 item jsonb; qty int; item_id uuid; price bigint; subtotal bigint:=0; discount bigint; payable_bps int;
begin
 perform spa_private.require_permission('pos.use');
 if p_request is null or p_discount_code is null or p_discount_code not in ('none','trial80','member90')
  or p_items is null or jsonb_typeof(p_items)<>'array' then raise exception 'POS_DISCOUNT_INVALID'; end if;
 if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'INVALID_INPUT'; end if;
 perform pg_advisory_xact_lock(726001);perform pg_advisory_xact_lock(726005);
 perform pg_advisory_xact_lock(726006);perform pg_advisory_xact_lock(726099);
 payload:=jsonb_build_object('customer',p_customer,'items',p_items,'discount_code',p_discount_code,
  'method',p_method,'note',p_note,'coupon',p_coupon,'expected_total',p_expected_total);
 select * into prior from spa_private.pos_discount_requests where request_id=p_request;
 if found then
  if prior.payload<>payload then raise exception 'REQUEST_CONFLICT'; end if;
  return prior.result;
 end if;
 if exists(select 1 from public.spa_sale_requests where request_id=p_request)
  or exists(select 1 from public.spa_orders where request_id=p_request)
  or exists(select 1 from public.spa_checkouts where request_id=p_request) then raise exception 'REQUEST_CONFLICT'; end if;
 -- Both choices may be selected by the operator for members or walk-ins.
 payable_bps:=case p_discount_code when 'trial80' then 8000 when 'member90' then 9000 else 10000 end;
 for item in select value from jsonb_array_elements(p_items)
 loop
  qty:=(item->>'quantity')::int; item_id:=(item->>'item_id')::uuid;
  if qty is null or qty not between 1 and 99 or item_id is null then raise exception 'INVALID_INPUT'; end if;
  if item->>'item_type'='service' then
   select price_cents into price from public.spa_services where id=item_id and active and status='active' for share;
  elsif item->>'item_type'='product' then
   select price_cents into price from public.spa_products where id=item_id and status='active' for share;
  else raise exception 'INVALID_INPUT'; end if;
  if not found then raise exception 'UNAVAILABLE'; end if;
  subtotal:=subtotal+price*qty;
 end loop;
 discount:=subtotal-round(subtotal::numeric*payable_bps/10000)::bigint;
 -- The original engine still validates personnel, skills, prices, inventory,
 -- coupons, permissions and accounting. Discounts allocate to net line revenue.
 sale:=public.spa_pos_checkout_with_coupon(p_request,p_customer,p_items,discount,p_method,p_note,p_coupon,p_expected_total);
 sale:=sale||jsonb_build_object('discount_code',p_discount_code,'discount_payable_bps',payable_bps,'promotion_discount_cents',discount);
 insert into spa_private.pos_discount_requests(request_id,order_id,payload,result)
 values(p_request,(sale->>'id')::uuid,payload,sale);
 perform spa_private.audit('pos.discount_selected',sale->>'id',jsonb_build_object('discount_code',p_discount_code,'payable_bps',payable_bps,'discount_cents',discount));
 return sale;
end $$;
revoke all on function public.spa_pos_checkout_discount(uuid,uuid,jsonb,text,text,text,uuid,bigint) from public,anon,authenticated;
grant execute on function public.spa_pos_checkout_discount(uuid,uuid,jsonb,text,text,text,uuid,bigint) to authenticated,service_role;
notify pgrst,'reload schema';
commit;
