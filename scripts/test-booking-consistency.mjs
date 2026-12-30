import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

const db=new PGlite();let checks=0;
const check=(value,label)=>{assert.ok(value,label);checks++;};
const reject=async(fn,pattern)=>{await assert.rejects(fn,pattern);checks++;};
process.on('uncaughtException',error=>{console.error(error.stack);if(error.where)console.error(error.where);process.exit(1);});
await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create table auth.users(id uuid primary key,email text);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 grant usage on schema auth to anon,authenticated;grant execute on function auth.uid(),auth.jwt() to anon,authenticated;`);
const directory=new URL('../supabase/migrations/',import.meta.url);
for(const file of (await readdir(directory)).filter(file=>file.endsWith('.sql')).sort()){
 let sql=await readFile(new URL(file,directory),'utf8');
 if(file==='202610050001_member_rewards_smart_roster.sql')await db.exec(`create table public.consistency_test_clock(at_time timestamptz);
  insert into public.consistency_test_clock values('2026-10-05T10:00:00+08:00');
  create function spa_private.consistency_test_now() returns timestamptz language sql stable as $$select at_time from public.consistency_test_clock$$;`);
 if(file>='202610050001_member_rewards_smart_roster.sql')sql=sql.replaceAll('now()','spa_private.consistency_test_now()');
 await db.exec(sql);
}
const owner=randomUUID(),employee=randomUUID();
const staff=(await db.query("select id from spa_staff where active and employment_status='active' and is_bookable order by display_order")).rows.map(row=>row.id);
await db.query('insert into auth.users(id,email) values($1,$2),($3,$4)',[owner,'owner@consistency.test',employee,'staff@consistency.test']);
await db.query("insert into spa_roles(user_id,role,staff_id,active,login_name) values($1,'owner',null,true,null),($2,'therapist',$3,true,'consistency_staff')",[owner,employee,staff[0]]);
async function as(user,sql,args=[]){await db.exec('begin');try{await db.exec('set local role '+(user?'authenticated':'anon'));await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[user||'',JSON.stringify({iat:1800000000})]);const result=await db.query(sql,args);await db.exec('commit');return result.rows;}catch(error){await db.exec('rollback');throw error;}}
const rpc=async(user,name,args=[])=> {const result=(await as(user,`select public.${name}(${args.map((_,index)=>'$'+(index+1)).join(',')}) result`,args))[0]?.result;if(result?.error)throw new Error(result.error);return result;};
const rows=(user,name,args=[])=>as(user,`select * from public.${name}(${args.map((_,index)=>'$'+(index+1)).join(',')})`,args);
const service=(await db.query("select id from spa_services where active and status='active' and online_booking_enabled order by display_order limit 1")).rows[0].id;
await reject(()=>rpc(employee,'spa_booking_capacity_save',[5]),/FORBIDDEN/);
await reject(()=>rpc(owner,'spa_booking_capacity_save',[0]),/INVALID_INPUT/);
await rpc(owner,'spa_booking_capacity_save',[5]);
check((await db.query('select simultaneous_capacity from spa_settings')).rows[0].simultaneous_capacity===5,'owner can update the single soft-cap setting through its permission-checked RPC');
await rpc(owner,'spa_booking_capacity_save',[4]);
await db.query('update spa_settings set auto_confirm=true');
await db.query('insert into spa_staff_services(staff_id,service_id,enabled) select unnest($1::uuid[]),$2,true on conflict(staff_id,service_id) do update set enabled=true',[staff,service]);
const date='2026-11-12',rosterDate='2026-11-13',capacityDate=date;
for(const day of [date,rosterDate]){
 await rpc(owner,'spa_business_day_override_save',[day,true,600,1320,'測試營業時間']);
 for(const person of staff)await rpc(owner,'spa_daily_shift_save',[person,day,true,600,1320,'測試班表']);
}
async function book(day,start,who=null,phone='090'+String(++phoneNumber).padStart(7,'0'),serviceId=service){const receipt=await rpc(null,'spa_create_booking',[randomUUID(),serviceId,day,`${day}T${start}:00+08:00`,who,'整合測試客人',phone,0,'']);const booking=(await db.query('select * from spa_appointments where manage_token=$1',[receipt.manage_token])).rows[0];return {...booking,receipt};}
let phoneNumber=1;
// Web plan choices share the original service for pricing, schedules and payroll.
{
 const d='2026-11-14', name='方案測試', phone='0909998888';
 const services=(await db.query('select id,name,duration_minutes,price_cents from spa_services where active and online_booking_enabled order by duration_minutes')).rows;
 const at=t=>d+'T'+t+':00+08:00';
 await rpc(owner,'spa_business_day_override_save',[d,true,600,1320,'方案測試']);
 for(const person of staff.slice(0,2))await rpc(owner,'spa_daily_shift_save',[person,d,true,600,1320,'方案測試']);
 const make=(minutes,plan,time='10:00')=>[randomUUID(),services.find(s=>s.duration_minutes===minutes).id,d,at(time),staff[0],name,phone,'顧客備註',plan];
 const create=args=>rpc(null,'spa_create_booking_with_plan',args);
 for(const [minutes,plan] of [[45,'森呼吸'],[90,null],[120,''],[90,'其他']])await reject(()=>create(make(minutes,plan)),/INVALID_INPUT/);
 for(const [minutes,plan,time] of [[45,null,'10:00'],[90,'森呼吸','11:00'],[120,'墨玉烏','13:00'],[90,'薑暖陽','16:00']]){
  const args=make(minutes,plan,time),svc=services.find(s=>s.id===args[1]);
  const receipt=await create(args);
  const saved=(await db.query('select * from spa_appointments where request_id=$1',[args[0]])).rows[0];
  const label=svc.name+(plan?' · '+plan:'');
  check(saved.treatment_plan===plan&&saved.note==='顧客備註'&&saved.price_cents===svc.price_cents&&saved.duration_minutes_snapshot===minutes,'plan and notes independent from price and duration');
  check((receipt.treatment_plan??null)===plan&&(await create(args)).manage_token===receipt.manage_token,'same plan retries reuse the receipt');
  await reject(()=>create([...args.slice(0,-1),plan==='森呼吸'?'薑暖陽':'森呼吸']),/REQUEST_CONFLICT/);
  await reject(()=>create(args.map((a,i)=>i===7?'新備註':a)),/REQUEST_CONFLICT/);
  const listing=async user=>(await rpc(user,'spa_admin_bookings',[d,d])).find(a=>a.id===saved.id);
  check((await listing(owner)).service_name===label&&(await listing(employee)).service_name===label,'owner and assigned technician see the correct label');
  if(minutes===120){
   await rpc(owner,'spa_reschedule',[saved.id,d,at('13:30'),staff[1],'更改時間及技師']);
   const token=(await rpc(null,'spa_booking_link_access',[receipt.manage_token])).access_token;
   check((await rpc(null,'spa_customer_booking_list',[token])).find(a=>a.id===saved.id).service_name===label,'private lookup keeps plan after rescheduling');
   check((await rpc(owner,'spa_customer_detail',[saved.customer_id])).appointments.find(a=>a.id===saved.id).service_name===label,'member history keeps plan');
   check((await rpc(owner,'spa_monthly_operations',[d])).days.find(a=>a.date===d).appointments.find(a=>a.id===saved.id).service_name===label,'monthly schedule keeps plan after reassignment');
  }
 }
}

let slot=(await rows(null,'spa_public_slots',[service,date,null])).find(row=>row.time_label==='10:00');
check(slot.available_staff_count===staff.length,'public availability is based on every qualified free technician, without a bed-number cap');
const allocations=[];for(let i=0;i<3;i++)allocations.push(await book(date,'10:00'));
check(staff.length>=5,'fixture has enough qualified technicians to exercise a fifth simultaneous reservation');
const capacityBookings=[];for(const person of staff.slice(0,5))capacityBookings.push(await book(capacityDate,'18:00',person));
check(capacityBookings.slice(0,4).every(booking=>booking.status==='confirmed'&&!booking.capacity_attention_required&&booking.room_id===null),'the first four simultaneous reservations auto-confirm without bed assignment');
const overCapacity=capacityBookings[4];
check(overCapacity.status==='pending'&&overCapacity.capacity_attention_required&&overCapacity.capacity_count_snapshot===5&&overCapacity.capacity_limit_snapshot===4,'the fifth reservation is retained as pending with an exact soft-cap snapshot');
check(overCapacity.receipt.capacity_attention_required===true&&overCapacity.receipt.capacity_count===5&&overCapacity.receipt.capacity_limit===4,'public receipt tells the customer that staff must confirm the over-cap arrangement');
const adminCapacity=(await rpc(owner,'spa_admin_bookings',[capacityDate,capacityDate])).find(row=>row.id===overCapacity.id);
check(adminCapacity.capacity_exceeded===true&&adminCapacity.capacity_current_count===5&&adminCapacity.capacity_limit===4&&!('room_id' in adminCapacity),'owner view shows the live capacity warning without a bed identity');
const capacityTodo=await rpc(owner,'spa_operations_convenience');
check(capacityTodo.capacity.pending_attention_count===1&&capacityTodo.todos.find(task=>task.key==='capacity_attention')?.count===1,'fifth reservation drives one owner call-back reminder');
await rpc(owner,'spa_set_status',[overCapacity.id,'confirmed','已致電確認安排']);
const resolvedCapacity=(await rpc(owner,'spa_admin_bookings',[capacityDate,capacityDate])).find(row=>row.id===overCapacity.id);
check(resolvedCapacity.status==='confirmed'&&!resolvedCapacity.capacity_attention_required&&!resolvedCapacity.capacity_exceeded&&resolvedCapacity.capacity_current_count===5,'owner confirmation records phone coordination and clears the booking warning while retaining the real simultaneous count');
const resolvedTodo=await rpc(owner,'spa_operations_convenience');
check(resolvedTodo.capacity.pending_attention_count===0&&resolvedTodo.todos.find(task=>task.key==='capacity_attention')?.count===0,'owner confirmation immediately clears the call-back reminder');
await db.query("update spa_appointments set status='cancelled' where id=any($1::uuid[])",[capacityBookings.map(booking=>booking.id)]);
const identity=allocations[0],identityPhone=(await db.query('select phone from spa_customers where id=$1',[identity.customer_id])).rows[0].phone;
await reject(()=>rpc(null,'spa_create_booking',[randomUUID(),service,date,`${date}T17:00:00+08:00`,null,'竄改的姓名',identityPhone,0,'']),/CUSTOMER_IDENTITY_INVALID/);
check((await db.query('select name from spa_customers where id=$1',[identity.customer_id])).rows[0].name==='整合測試客人','booking cannot overwrite the name used to access existing member history');
await reject(()=>rpc(null,'spa_create_booking',[identity.request_id,service,date,identity.starts_at,staff[1],'整合測試客人',identityPhone,0,'']),/REQUEST_CONFLICT/);
check((await rpc(null,'spa_create_booking',[identity.request_id,service,date,identity.starts_at,null,'整合測試客人',identityPhone,0,''])).reference===identity.reference,'identical booking retry returns the original receipt');
await db.query("update spa_customers set status='blocked' where id=$1",[identity.customer_id]);
await reject(()=>rpc(null,'spa_create_booking',[randomUUID(),service,date,`${date}T17:00:00+08:00`,null,'整合測試客人',identityPhone,0,'']),/CUSTOMER_IDENTITY_INVALID/);
check((await db.query('select status from spa_customers where id=$1',[identity.customer_id])).rows[0].status==='blocked','public booking cannot reactivate a blocked profile');
await db.query("update spa_customers set status='active',archived_at=now() where id=$1",[identity.customer_id]);
await reject(()=>rpc(null,'spa_create_booking',[randomUUID(),service,date,`${date}T17:00:00+08:00`,null,'整合測試客人',identityPhone,0,'']),/CUSTOMER_IDENTITY_INVALID/);
await rpc(owner,'spa_customer_restore',[identity.customer_id]);
slot=(await rows(null,'spa_public_slots',[service,date,null])).find(row=>row.time_label==='10:00');
check(slot.available_staff_count===staff.length-3,'three assigned technicians leave every other qualified technician available');
const free=staff.find(person=>!allocations.some(booking=>booking.staff_id===person));
const allocationAccess=(await rpc(null,'spa_booking_link_access',[allocations[0].manage_token])).access_token;
await rpc(owner,'spa_time_off_save',[free,`${date}T12:00:00+08:00`,`${date}T13:00:00+08:00`,'休假測試']);
check(!(await rows(null,'spa_public_slots',[service,date,free])).find(row=>row.time_label==='12:00').available,'approved leave removes staff from public booking slots');
await reject(()=>rpc(null,'spa_customer_reschedule',[allocationAccess,allocations[0].id,randomUUID(),date,`${date}T12:00:00+08:00`,free,'想換時段']),/SLOT_TAKEN/);
const customerMoveSlot=(await rows(null,'spa_customer_availability',[allocationAccess,allocations[0].id,date,allocations[0].staff_id])).find(row=>row.time_label==='16:00');
check(customerMoveSlot?.available,'customer reschedule availability uses the same technician-only allocation after bed retirement');
const customerMove=await rpc(null,'spa_customer_reschedule',[allocationAccess,allocations[0].id,randomUUID(),date,customerMoveSlot.starts_at,allocations[0].staff_id,'顧客自行改期']);
check(customerMove.status==='confirmed'&&Date.parse(customerMove.starts_at)===Date.parse(customerMoveSlot.starts_at)&&!customerMove.capacity_attention_required,'customer can complete an under-cap reschedule without any bed assignment');
check((await db.query('select room_id from spa_appointments where id=$1',[allocations[0].id])).rows[0].room_id===null,'customer reschedule clears legacy room data on the live appointment');
check(!(await rows(owner,'spa_reschedule_availability',[allocations[0].id,date,free])).find(row=>row.time_label==='12:00').available,'owner and customer rescheduling respect the same leave');
check((await rpc(null,'spa_public_available_staff',[service,date,`${date}T17:00:00+08:00`])).every(row=>!('workload_minutes' in row)),'public technician choices do not expose private workload totals');
check((await rpc(null,'spa_public_available_staff',[service,date,`${date}T17:01:00+08:00`])).length===0,'time-first choices reject an unaligned start time');
check((await rpc(null,'spa_public_available_staff',[service,'2026-10-05','2026-10-05T10:15:00+08:00'])).length===0,'time-first choices obey the same thirty-minute lead time');
await reject(()=>rpc(employee,'spa_reschedule_availability',[allocations[0].id,date,null]),/FORBIDDEN/);
await reject(()=>rpc(null,'spa_reschedule_availability',[allocations[0].id,date,null]),/permission denied|FORBIDDEN/);

const original=await book(rosterDate,'14:00',staff[0]);
await db.query("update spa_appointments set status='in_service' where id=$1",[original.id]);
await reject(()=>db.query('insert into spa_time_off(staff_id,starts_at,ends_at,reason) values($1,$2,$3,$4)',[staff[0],`${rosterDate}T14:44:00+08:00`,`${rosterDate}T15:30:00+08:00`,'療程尚未結束']),/EXISTING_BOOKINGS/);
await reject(()=>rpc(owner,'spa_daily_shift_save',[staff[0],rosterDate,false,600,1320,'休班']),/EXISTING_BOOKINGS/);
await reject(()=>rpc(owner,'spa_business_day_override_save',[rosterDate,false,600,1320,'休店']),/EXISTING_BOOKINGS/);
await reject(()=>db.query("insert into spa_appointments(request_id,customer_id,staff_id,room_id,service_id,business_date,starts_at,ends_at,blocked_until,status,service_name,price_cents) values($1,$2,$3,$4,$5,$6,$7,$8,$9,'in_service','測試療程',110000)",[randomUUID(),original.customer_id,staff[0],null,service,rosterDate,`${rosterDate}T14:15:00+08:00`,`${rosterDate}T15:00:00+08:00`,`${rosterDate}T15:15:00+08:00`]),/SLOT_TAKEN/);
const weekday=new Date(`${rosterDate}T00:00:00Z`).getUTCDay();
await rpc(owner,'spa_weekly_shift_save',[staff[0],weekday,true,600,720]);
await reject(()=>rpc(owner,'spa_daily_shift_delete',[staff[0],rosterDate]),/EXISTING_BOOKINGS/);
check((await db.query('select count(*) n from spa_daily_shifts where staff_id=$1 and business_date=$2',[staff[0],rosterDate])).rows[0].n===1,'unsafe single-day delete rolls back the roster');
await rpc(owner,'spa_weekly_shift_save',[staff[0],weekday,true,600,1320]);
await rpc(owner,'spa_daily_shift_delete',[staff[0],rosterDate]);
await reject(()=>rpc(owner,'spa_shift_save',[staff[0],weekday,600,720]),/EXISTING_BOOKINGS/);
check((await db.query('select end_minute from spa_shifts where staff_id=$1 and weekday=$2',[staff[0],weekday])).rows[0].end_minute===1320,'legacy weekly edit cannot strand a live booking');
await db.query('update spa_business_hours set closing_minute=720 where weekday=$1',[weekday]);
await reject(()=>rpc(owner,'spa_business_day_override_delete',[rosterDate]),/EXISTING_BOOKINGS/);
await db.query('update spa_business_hours set closing_minute=1320 where weekday=$1',[weekday]);
await rpc(owner,'spa_time_off_save',[staff[0],`${rosterDate}T14:45:00+08:00`,`${rosterDate}T16:00:00+08:00`,'療程結束即可休假']);
check((await db.query('select count(*) n from spa_time_off where staff_id=$1',[staff[0]])).rows[0].n>=1,'leave may start exactly at the service boundary');

await db.query("update spa_appointments set status='confirmed' where id=$1",[original.id]);
await db.query('update spa_services set duration_minutes=15,buffer_minutes=0 where id=$1',[service]);
check((await rows(null,'spa_availability',[service,rosterDate,staff[0]])).find(row=>row.time_label==='21:30').available,'new shorter service can fit the late slot');
check((await rows(owner,'spa_reschedule_availability',[original.id,rosterDate,staff[0]])).find(row=>row.time_label==='21:30').available,'original longer purchase may start before closing');
await reject(()=>rpc(owner,'spa_reschedule',[original.id,rosterDate,`${rosterDate}T22:00:00+08:00`,staff[0],'已停止接單']),/SLOT_TAKEN/);
check(Date.parse((await db.query('select starts_at from spa_appointments where id=$1',[original.id])).rows[0].starts_at)===Date.parse(original.starts_at),'failed reschedule preserves original allocation');
await rpc(owner,'spa_reschedule',[original.id,rosterDate,`${rosterDate}T21:30:00+08:00`,staff[0],'最後一格改期']);
const moved=(await db.query('select * from spa_appointments where id=$1',[original.id])).rows[0];
check(Date.parse(moved.blocked_until)-Date.parse(moved.starts_at)===Date.parse(original.blocked_until)-Date.parse(original.starts_at),'reschedule preserves purchased duration plus cleanup');
await db.query("update spa_services set active=false,status='archived',online_booking_enabled=false where id=$1",[service]);
check((await rows(owner,'spa_reschedule_availability',[original.id,rosterDate,staff[0]])).some(row=>row.available),'owner can honor an existing booking after catalog archival');
const originalAccess=(await rpc(null,'spa_booking_link_access',[original.manage_token])).access_token;
check(!(await rows(null,'spa_customer_availability',[originalAccess,original.id,rosterDate,staff[0]])).some(row=>row.available),'public reschedule does not revive an archived service');

// Owner-approved over-cap rest days must not block an unchanged resubmission.
await rpc(owner,'spa_schedule_policy_save',[0]);
await rpc(owner,'spa_daily_shift_save',[staff[0],'2026-11-20',false,600,1320,'已核准休班']);
const plan=await rpc(employee,'spa_staff_schedule_plan');
const draft=plan.days.map(row=>({date:row.business_date,is_working:row.is_working,start_minute:row.start_minute??600,end_minute:row.end_minute??1320}));
check(!!await rpc(employee,'spa_staff_schedule_submit',[plan.target_month,draft]),'unchanged owner-approved rest remains resubmittable under a stricter cap');
const newRest=draft.find(row=>row.is_working&&row.date!=='2026-11-12'&&row.date!==rosterDate);newRest.is_working=false;
check(!!await rpc(employee,'spa_staff_schedule_submit',[plan.target_month,draft]),'free scheduling accepts new rest days regardless of the retired daily cap');
await db.query("update consistency_test_clock set at_time='2026-10-08T00:00:00+08:00'");
const request=await rpc(employee,'spa_staff_schedule_request',['2026-11-21',true,600,1320,'長'.repeat(600)]);
await rpc(owner,'spa_staff_schedule_request_review',[request,true,'已核准']);
check((await db.query('select length(note) n from spa_daily_shifts where staff_id=$1 and business_date=$2',[staff[0],'2026-11-21'])).rows[0].n===500,'long accepted reason is preserved in the request and safely summarized on the shift');

await db.query('delete from spa_daily_shifts where staff_id=$1',[staff.at(-1)]);
await db.query('delete from spa_shifts where staff_id=$1',[staff.at(-1)]);
await db.query('update spa_roles set staff_id=$2 where user_id=$1',[employee,staff.at(-1)]);
await db.query("update consistency_test_clock set at_time='2026-10-05T10:00:00+08:00'");
const firstPlan=await rpc(employee,'spa_staff_schedule_plan');
check(firstPlan.days.every(row=>!row.is_working&&row.end_minute>row.start_minute),'new unrostered employee gets valid draft times on rest days');
const firstDraft=firstPlan.days.map(row=>({date:row.business_date,is_working:false,start_minute:row.start_minute,end_minute:row.end_minute}));
firstDraft[0].is_working=true;
check(!!await rpc(employee,'spa_staff_schedule_submit',[firstPlan.target_month,firstDraft]),'new employee can submit a first month without a weekly template');

// The booked start, not the finish or cleanup, must be inside both windows.
const longService=(await db.query('select id from spa_services where active and online_booking_enabled and duration_minutes=120 limit 1')).rows[0].id;
const day='2026-11-26', next='2026-11-27', night='2026-11-28';
const [first,second,third,fourth]=staff;
const at=(d,t)=>d+'T'+t+':00+08:00';
const available=async(d,time,who)=>(await rows(null,'spa_public_slots',[longService,d,who])).find(s=>s.time_label===time)?.available===true;
const longBook=(d,t,who)=>book(d,t,who,undefined,longService);
await db.query('insert into spa_staff_services(staff_id,service_id,enabled) select unnest($1::uuid[]),$2,true on conflict(staff_id,service_id) do update set enabled=true',[staff,longService]);
for(const d of [day,next,night]){
 await rpc(owner,'spa_business_day_override_save',[d,true,600,1320,'測試接單窗口']);
 for(const id of [first,second,third,fourth])await rpc(owner,'spa_daily_shift_save',[id,d,true,600,1320,'測試技師']);
}
await rpc(owner,'spa_daily_shift_save',[second,day,true,780,900,'13:00 至 15:00']);
check(!(await available(day,'12:30',second))&&await available(day,'13:00',second)&&await available(day,'14:30',second)&&!(await available(day,'15:00',second)),'shift is inclusive at start and exclusive at end');
check((await rpc(null,'spa_booking_calendar',[longService,day,second])).days.find(d=>d.date===day).status==='open','calendar offers a shift even when cleanup would run past its end');
check((await rpc(null,'spa_public_available_staff',[longService,day,at(day,'14:30')])).some(s=>s.id===second),'time-first list offers a late start');
await reject(()=>longBook(day,'15:00',second),/SLOT_TAKEN/);
const backToBack=await longBook(day,'11:00',first);
check(Date.parse(backToBack.blocked_until)>Date.parse(at(day,'13:00')),'cleanup is still recorded');
check(!(await available(day,'12:30',first))&&await available(day,'13:00',first),'only treatment blocks the next start');
const booking=await longBook(day,'13:00',first);
await db.query("update spa_appointments set status='in_service' where id=$1",[booking.id]);
await db.query("update consistency_test_clock set at_time='2026-11-26T14:10:00+08:00'");
await rpc(owner,'spa_appointment_reassign',[booking.id,second,'實際服務技師']);
await db.query("update consistency_test_clock set at_time='2026-10-05T10:00:00+08:00'");
const actual=(await db.query('select * from spa_appointments where id=$1',[booking.id])).rows[0];
check(actual.staff_id===second&&actual.requested_staff_id===first&&Date.parse(actual.ends_at)===Date.parse(at(day,'15:00')),'owner can reassign an ongoing 13:00–15:00 to the 15:00 shift without changing the original request or duration');
const conflict=await longBook(day,'14:30',third);
await reject(()=>rpc(owner,'spa_appointment_reassign',[conflict.id,second,'衝突']),/STAFF_SERVICE_CONFLICT/);
await rpc(owner,'spa_time_off_save',[fourth,day+'T15:30:00+08:00',day+'T16:00:00+08:00','休假']);
await reject(()=>rpc(owner,'spa_appointment_reassign',[conflict.id,fourth,'休假']),/STAFF_LEAVE_CONFLICT/);
check(!(await available(day,'14:30',fourth)),'leave midway through the actual treatment blocks booking');
await rpc(owner,'spa_daily_shift_bulk_save',[second,[day,next],true,780,870,'縮短至 14:30']);
await reject(()=>rpc(owner,'spa_daily_shift_save',[second,day,true,600,780,'開始即收班']),/EXISTING_BOOKINGS/);
await rpc(owner,'spa_daily_shift_save',[second,next,true,780,900,'下班前']);
const late=await longBook(next,'14:30',second);
await rpc(owner,'spa_weekly_shift_save',[second,5,true,780,900]);
await rpc(owner,'spa_daily_shift_bulk_delete',[second,[next]]);
await rpc(owner,'spa_weekly_shift_save',[second,5,true,840,900]);
await reject(()=>rpc(owner,'spa_weekly_shift_save',[second,5,true,780,870]),/EXISTING_BOOKINGS/);
await rpc(owner,'spa_business_day_override_save',[next,true,600,900,'15:00 停止接單']);
await reject(()=>rpc(owner,'spa_business_day_override_save',[next,true,600,870,'14:30 停止接單']),/EXISTING_BOOKINGS/);
const pastEnd=await longBook(day,'15:00',first);
await reject(()=>rpc(owner,'spa_appointment_reassign',[pastEnd.id,second,'已收班']),/STAFF_START_OUTSIDE_SHIFT/);
const access=(await rpc(null,'spa_booking_link_access',[late.manage_token])).access_token;
check((await rows(null,'spa_customer_availability',[access,late.id,night,first])).find(s=>s.time_label==='21:30').available,'customer can reschedule into the last start before closing');
await rpc(null,'spa_customer_reschedule',[access,late.id,randomUUID(),night,at(night,'21:30'),first,'晚間時段']);
check(!(await available(night,'21:30',first))&&await available(night,'19:30',first),'a new treatment may end exactly when an existing one starts');
await longBook(night,'19:30',first);
await reject(()=>longBook(night,'22:00',first),/INVALID_DATE/);
await rpc(owner,'spa_business_day_override_save',[night,true,600,1560,'跨日營業']);
await rpc(owner,'spa_daily_shift_save',[first,night,true,600,1500,'跨日班']);
check(await available(night,'翌日 00:30',first)&&!(await available(night,'翌日 01:00',first)),'overnight shifts check starts against the business date');

// Account history is about the actual provider, even before checkout.
const historyRow=async()=> (await rpc(owner,'spa_customer_detail',[booking.customer_id])).appointments.find(a=>a.id===booking.id);
check((await historyRow()).therapist===null,'in-progress appointments have no completing technician');
await db.query("update spa_appointments set status='completed' where id=$1",[booking.id]);
const staffName=async id=>(await db.query('select name from spa_staff where id=$1',[id])).rows[0].name;
check((await historyRow()).therapist===await staffName(second),'history shows the actual technician rather than the requested technician');
await rpc(owner,'spa_appointment_reassign',[booking.id,first,'更正完成人員']);
check((await historyRow()).therapist===await staffName(first),'history follows corrections to completed appointments');
await reject(()=>rpc(employee,'spa_customer_detail',[booking.customer_id]),/FORBIDDEN/);

// Lead time uses the server clock, including public, staff and replay paths.
{
 const d='2026-12-06', later='2026-12-09';
 const clock=instant=>db.query('update consistency_test_clock set at_time=$1',[d+'T'+instant+'+08:00']);
 await clock('09:00:00');
 for(const date of [d,later]){
  await rpc(owner,'spa_business_day_override_save',[date,true,600,1320,'提前預約']);
  for(const id of [first,second,third,fourth])await rpc(owner,'spa_daily_shift_save',[id,date,true,600,1320,'提前預約']);
 }
 await rpc(owner,'spa_daily_shift_save',[third,d,true,600,630,'僅一個時間']);
 const calendar=async who=>(await rpc(null,'spa_booking_calendar',[longService,d,who])).days.find(day=>day.date===d);
 const slot=async who=>(await rows(null,'spa_public_slots',[longService,d,who])).find(row=>row.time_label==='10:00');
 const args=[randomUUID(),longService,d,at(d,'10:00'),first,'測試預約','0909900012','','墨玉烏'];
 const create=params=>rpc(null,'spa_create_booking_with_plan',params);
 const remote=await longBook(later,'12:00',second);
 const token=(await rpc(null,'spa_booking_link_access',[remote.manage_token])).access_token;
 const moveArgs=[token,remote.id,randomUUID(),d,at(d,'10:00'),second,'更改時間'];
 const canMove=async()=>(await rows(null,'spa_customer_availability',[token,remote.id,d,second])).find(row=>row.time_label==='10:00').available;
 check((await slot(first)).available&&(await calendar(third)).status==='open'&&await canMove(),'60 minutes exactly is still eligible');
 check((await rpc(null,'spa_public_available_staff',[longService,d,at(d,'10:00')])).length>0,'staff choices include the exact boundary');
 await clock('09:00:00.001');
 const soon=await slot(third), today=await calendar(third);
 check(!soon.available&&soon.available_staff_count===1&&today.status==='phone'&&today.available_staff===0&&today.phone_until,'only remaining opening is phone-only');
 check((await calendar(null)).status==='open'&&(await calendar(null)).online_cutoff,'later online openings are still available');
 check(!(await canMove()),'customer cannot move into next hour');
 await reject(()=>rpc(null,'spa_customer_reschedule',moveArgs),/BOOKING_CALL_REQUIRED/);
 await reject(()=>create(args),/BOOKING_CALL_REQUIRED/);
 await reject(()=>create(args.map((v,i)=>i===4?null:v)),/BOOKING_CALL_REQUIRED/);
 const old=[randomUUID(),longService,d,at(d,'10:00'),fourth,'測試來電','0909900013',0,''];
 await reject(()=>rpc(null,'spa_create_booking',old),/BOOKING_CALL_REQUIRED/);
 check((await rpc(null,'spa_public_available_staff',[longService,d,at(d,'10:00')])).length===0,'no online therapist options inside one hour');
 const grid=async user=>(await rows(user,'spa_availability',[longService,d,fourth])).find(row=>row.time_label==='10:00').available;
 check(!await grid(null)&&await grid(owner),'shared grid distinguishes staff entry');
 check(!!(await rpc(owner,'spa_create_booking',old)).reference,'staff may take the same telephone booking');
 check((await slot(fourth)).available_staff_count===0,'occupied times are not phone openings');
 await clock('09:00:00');
 const saved=await create(args),moved=await rpc(null,'spa_customer_reschedule',moveArgs);
 check(saved.treatment_plan==='墨玉烏'&&moved.id===remote.id,'write and reschedule accept exactly 60 minutes');
 await clock('09:45:00');
 check((await create(args)).reference===saved.reference&&(await rpc(null,'spa_customer_reschedule',moveArgs)).id===remote.id,'successful request replay survives crossing cutoff');
 await reject(()=>create(args.map((v,i)=>i===0?randomUUID():i===4?third:v)),/BOOKING_CALL_REQUIRED/);
 await clock('10:00:00');
 check((await slot(third)).available_staff_count===0&&(await calendar(third)).status==='full','expired times are no longer offered for telephone enquiries');
}

console.log(`Booking consistency checks passed: ${checks}`);await db.close();
