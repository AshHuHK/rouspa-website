process.on('uncaughtException',error=>{console.error(error.stack?.split('\n').filter(line=>!line.includes('/node_modules/')).join('\n')||error.message);if(error.where)console.error(error.where);process.exit(1);});
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {classificationPayload,staffClassification,technicianRanks} from '../src/lib/staff-work-roles.js';

const db=new PGlite(),owner=randomUUID(),employee=randomUUID(),custom=randomUUID();
let checks=0;
const check=(value,label)=>{assert.ok(value,label);checks++;};
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const one=async(sql,args=[])=>(await q(sql,args))[0];
async function rpc(name,args=[],user=owner){
 await db.exec('begin');
 try{
  await db.exec('set local role '+(user?'authenticated':'anon'));
  await q("select set_config('request.jwt.claim.sub',$1,true)",[user||'']);
  const rows=await q('select '+(name==='spa_availability'?'* from public.':'public.')+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+')'+(name==='spa_availability'?'':' result'),args);
  const result=name==='spa_availability'?rows:rows[0].result;
  await db.exec('commit');return result;
 }catch(error){await db.exec('rollback');throw error;}
}
const rejects=async(fn,pattern)=>{await assert.rejects(fn,pattern);checks++;};
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create table auth.users(id uuid primary key,email text);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
 grant usage on schema auth to anon,authenticated;
 create schema realtime;create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$select$$;
 create function public.hierarchy_test_clock() returns timestamptz language sql stable as $$select '2026-11-27T12:00:00+08:00'::timestamptz$$;`);
 const dir=new URL('../supabase/migrations/',import.meta.url);
 for(const file of (await readdir(dir)).sort())await db.exec((await readFile(new URL(file,dir),'utf8')).replaceAll('now()','public.hierarchy_test_clock()'));
 await q("insert into auth.users values($1,'owner@example.test'),($2,'employee@example.test'),($3,'custom@example.test')",[owner,employee,custom]);
 await q("insert into spa_roles(user_id,role,active)values($1,'owner',true)",[owner]);
 await db.exec("update spa_staff set active=false,employment_status='inactive'");
 const titles=await q('select * from spa_job_titles'),service=(await one("select id from spa_services where active and status='active' and online_booking_enabled order by duration_minutes limit 1")).id;
 const create=async(name,category,rankCode)=>{
  const identity=classificationPayload({role:'technician',category,rankCode},titles);
  check(!!identity,'HR classification maps to an existing job');
  const body={...identity,name,hire_date:'2026-08-01',employment_status:'active',is_bookable:true,website_visible:true,
   contract_started_on:category==='04'?'2026-09-01':'',services:[service]};
  const id=await rpc('spa_staff_profile_save_v2',[body]);return {id,body};
 };
 check(technicianRanks.length===6,'there are exactly six HR ranks');
 check(!titles.find(row=>row.code==='ft_senior_advanced').active,'senior advanced rank is unavailable for new assignments');
 const full=await create('測試正職','01','ft_junior');
 const monthly=await create('測試月薪','02','ft_junior');
 const hourly=await create('測試時薪','03','');
 const contractor=await create('測試承攬','04','');
 const trial=await create('測試試用','01','ft_probation');
 for(const category of ['01','02'])for(const [code] of technicianRanks){
  const identity=classificationPayload({role:'technician',category,rankCode:code},titles);
  check(!!identity&&identity.employment_type_code===(category==='01'?'full_time':'part_time'),'every monthly rank has the correct employment type');
 }
 check(classificationPayload({role:'technician',category:'02',rankCode:'ft_senior_advanced'},titles)===null,'removed rank cannot be selected');
 check(staffClassification({payroll_category_code:'02'},titles.find(t=>t.code==='ft_junior')).category==='02','monthly part-time is preserved when editing');
 const counterBody={...classificationPayload({role:'counter',counterEmployment:'full_time'},titles),name:'測試櫃檯',employment_status:'active',hire_date:'2026-08-01',services:[]};
 const counter=await rpc('spa_staff_profile_save_v2',[counterBody]);
 check((await one('select is_bookable from spa_staff where id=$1',[counter])).is_bookable===false,'counter cannot accidentally accept treatment bookings');
 await rejects(()=>rpc('spa_staff_profile_save_v2',[{...monthly.body,payroll_category_code:'03'}]),/JOB_EMPLOYMENT_MISMATCH/);
 const rule=await rpc('spa_payroll_notice_setup',['2026-12-01']);
 let packet=await rpc('spa_payroll_notice_get',[rule]);
 check(packet.assignments.length===0,'global policy contains no employee assignments');
 check(!packet.technician_ids.includes(counter),'counter does not enter technician wages');
 check((await one("select rank_no from spa_private.payroll_classification_on($1,'2026-12-01',$2)",[monthly.id,rule])).rank_no===2,'monthly part-time rank is read from dated HR');
 await rpc('spa_staff_profile_save_v2',[{...hourly.body,id:hourly.id,...classificationPayload({role:'technician',category:'02',rankCode:'ft_mid'},titles)}]);
 packet=await rpc('spa_payroll_notice_get',[rule]);
 check((await one("select category,rank_no from spa_private.payroll_classification_on($1,'2026-12-01',$2)",[hourly.id,rule])).rank_no===4,'HR edits update independent classification atomically');
 check((await one('select count(*)::int n from spa_private.payroll_notice_staff where rule_id=$1',[rule])).n===0,'HR edits never create policy/person links');
 const preview=await rpc('spa_payroll_preview',['2026-12-01','2026-12-31',rule]);
 check(preview.find(a=>a.staff_id===full.id).base_cents===3100000,'full-time document salary is unchanged');
 check(preview.find(a=>a.staff_id===monthly.id).base_cents===2520000,'monthly part-time salary uses the shared base');
 check(preview.find(a=>a.staff_id===hourly.id).base_cents===2520000,'changed monthly classification keeps the same shared base');
 for(const staff of [full,monthly,hourly,contractor,trial]){
  const source=await rpc('spa_payroll_sources',[staff.id,'2026-12-01','2026-12-31',rule]);
  check(source.reconciliation.source_matches&&source.reconciliation.formula_matches,'wage component totals reconcile with their source references');
 }
 // Every HR rank must retain the same monthly base and the original
 // grade-specific commission rate. A stale per-rank amount is rejected.
 check(packet.monthly_base_cents===2520000,'the policy exposes one shared monthly amount');
 for(const [index,[rankCode]] of technicianRanks.entries()){
  await rpc('spa_staff_profile_save_v2',[{...monthly.body,id:monthly.id,...classificationPayload({role:'technician',category:'02',rankCode},titles)}]);
  const wages=await rpc('spa_payroll_preview',['2026-12-01','2026-12-31',rule]);
  const salary=wages.find(row=>row.staff_id===monthly.id);
  check(salary.base_cents===2520000&&salary.notice_rank===index+1,'all six ranks retain NT$25,200 after HR edits');
  check(salary.service_commission_bps===index*500,'promotion retains its original service commission rate');
 }
 packet=await rpc('spa_payroll_notice_get',[rule]);
 await rejects(()=>rpc('spa_payroll_notice_save',[rule,packet,packet.ranks.map(row=>({...row,monthly_base_cents:row.rank_no===2?2560000:2520000}))]),/PAYROLL_MONTHLY_BASE_MISMATCH/);
 check((await rpc('spa_payroll_notice_get',[rule])).ranks.every(row=>row.monthly_base_cents===2520000),'a mismatched save leaves all six amounts unchanged');
 // One owner-editable field updates all compatibility rows together.
 await rpc('spa_payroll_notice_save',[rule,{...packet,monthly_base_cents:2540000},packet.ranks.map(row=>({...row,monthly_base_cents:2540000}))]);
 check((await rpc('spa_payroll_notice_get',[rule])).ranks.every(row=>row.monthly_base_cents===2540000),'editing the shared setting updates every grade together');
 await rpc('spa_payroll_notice_save',[rule,{...packet,monthly_base_cents:2520000},packet.ranks.map(row=>({...row,monthly_base_cents:2520000}))]);
 await rpc('spa_payroll_notice_activate',[rule]);
 check((await one("select spa_private.payroll_notice_rule_on('2026-11-30') id")).id!==rule,'published future version does not change November');
 check((await one("select spa_private.payroll_notice_rule_on('2026-12-01') id")).id===rule,'published future version becomes applicable on December 1');
 await rejects(()=>rpc('spa_payroll_run_save',['2026-12-01','2026-12-31',rule,true]),/PAYROLL_POLICY_NOT_EFFECTIVE/);
 await rpc('spa_staff_profile_save_v2',[{...full.body,id:full.id,...classificationPayload({role:'technician',category:'01',rankCode:'ft_mid'},titles)}]);
 check((await one('select job_title_id from spa_staff where id=$1',[full.id])).job_title_id===titles.find(t=>t.code==='ft_mid').id,'active policy does not prevent an HR promotion');
 await q("insert into spa_roles(user_id,role,staff_id,active,login_name)values($1,'therapist',$2,true,'hierarchy_test')",[employee,full.id]);
 await rpc('spa_role_profile_save',['custom_tech','測試自訂技師',['dashboard.view','appointments.view'],true,90]);
 await q("insert into spa_roles(user_id,role,staff_id,active,login_name)values($1,'custom_tech',$2,true,'custom_hierarchy')",[custom,monthly.id]);
 const monthlyPlan=await rpc('spa_staff_schedule_plan',[],custom);
 check(monthlyPlan.schedule_reminder.role_code==='part_time_monthly','employee schedule reads the same monthly HR category before the future policy starts');
 check(monthlyPlan.scheduling_mode==='free','flat monthly pay introduces no required day count');
 await rpc('spa_daily_shift_save',[monthly.id,'2026-12-02',true,600,780,'測試兼職月薪班表']);
 check((await rpc('spa_staff_schedule_plan',[],custom)).days.find(day=>day.business_date==='2026-12-02').is_working,'monthly employee sees the saved schedule');
 check((await rpc('spa_availability',[service,'2026-12-02',monthly.id],null)).some(slot=>slot.available),'monthly shift opens the same employee for public booking');
 await rpc('spa_daily_shift_save',[monthly.id,'2026-12-02',false,600,780,'測試休班']);
 check(!(await rpc('spa_availability',[service,'2026-12-02',monthly.id],null)).some(slot=>slot.available),'rest day removes public availability');
 const ownPay=await rpc('spa_staff_self',['2026-12-01','2026-12-31'],custom);
 check(ownPay.profile.base_pay_cents===2520000&&ownPay.payroll.base_cents===2520000,'employee profile and wage detail share the monthly base despite a changed day count');
 const monthlySources=await rpc('spa_payroll_sources',[monthly.id,'2026-12-01','2026-12-31',rule]);
 check(monthlySources.reconciliation.source_matches&&monthlySources.reconciliation.formula_matches,'roster changes preserve wage source and component reconciliation');
 for(const staff of [full,monthly])await rpc('spa_daily_shift_save',[staff.id,'2026-11-28',true,600,1320,'測試班表']);
 const slots=await rpc('spa_availability',[service,'2026-11-28',full.id],null);
 const start=slots.find(a=>a.available).starts_at;
 const own=await rpc('spa_create_booking',[randomUUID(),service,'2026-11-28',start,full.id,'測試客甲','0912345611',0,''],null);
 const otherStart=(await rpc('spa_availability',[service,'2026-11-28',monthly.id],null)).find(a=>a.available&&a.starts_at>slots.find(a=>a.starts_at===start).ends_at)?.starts_at || slots.filter(a=>a.available).at(-1).starts_at;
 const peer=await rpc('spa_create_booking',[randomUUID(),service,'2026-11-28',otherStart,monthly.id,'測試客乙','0912345612',0,''],null);
 const mine=await rpc('spa_admin_bookings',['2026-11-01','2026-12-31'],employee);
 check(!Object.hasOwn(mine[0],'phone')&&!Object.hasOwn(mine[0],'customer_phone'),'employee booking response omits telephone fields');
 check(mine.length===1&&mine[0].staff_id===full.id,'date-range API only returns assigned technician bookings');
 const colleagues=await rpc('spa_admin_bookings',['2026-11-01','2026-12-31'],custom);
 check(colleagues.length===1&&colleagues[0].staff_id===monthly.id,'custom roles cannot bypass technician scope');
 check((await rpc('spa_admin_bookings',['2026-11-01','2026-12-31'])).length===2,'owner retains the store-wide booking workbench');
 const calendar=await rpc('spa_monthly_operations',['2026-11-01'],employee),day=calendar.days.find(a=>a.date==='2026-11-28');
 check(day.appointments.length===1&&day.appointment_count===1&&day.appointments[0].staff_id===full.id,'calendar details and booking counts use the same own scope');
 check(day.shifts.length===2,'shared staff work roster remains available without peers customer appointments');
 check((await rpc('spa_session',[],employee)).own_bookings_only===true,'session exposes the actual scope to the UI');
 await rejects(()=>rpc('spa_admin_bookings',['2026-11-01','2026-12-31'],null),/FORBIDDEN|permission denied/);
 check(mine[0].customer_name==='測試客甲'&&!!mine[0].customer_id&&!mine[0].manage_token,'assigned technicians see full names and no management links');
 const customerId=colleagues[0].customer_id;
 const searchCare=(query,viewer=custom)=>rpc('spa_care_search',[query],viewer);
 const readCare=viewer=>rpc('spa_customer_care',[customerId],viewer);
 const saveCare=(viewer,id,text,version=0)=>rpc('spa_care_save',[customerId,id,text,version],viewer);
 check((await searchCare(' 測試客乙 '))[0].id===customerId&&(await searchCare(colleagues[0].reference))[0].id===customerId,'customer search accepts exact names and assigned booking references');
 check(!(await searchCare('測試客')).length&&!(await searchCare('0900000000')).length,'no partial or phone search');
 await rejects(()=>searchCare('',custom),/INVALID_INPUT/);
 await rejects(()=>readCare(null),/permission denied|FORBIDDEN/);
 await rejects(()=>readCare(employee),/CARE_UNAVAILABLE/);
 await rejects(()=>saveCare(employee,customerId,'別人的客人'),/CARE_UNAVAILABLE/);
 const noteId=randomUUID();
 check((await saveCare(custom,customerId,'輕按')).notes[0].body==='輕按','preference is readable after saving');
 await saveCare(custom,noteId,'怕冷');
 check((await saveCare(custom,noteId,'怕冷')).notes.length===2,'retry is idempotent');
 await saveCare(custom,noteId,'請加毯子',1);
 await rejects(()=>saveCare(custom,randomUUID(),'回電 0912-345-678'),/CARE_PHONE/);
 await rejects(()=>saveCare(custom,noteId,'覆蓋舊資料',1),/CARE_CONFLICT/);
 await rejects(()=>saveCare(custom,randomUUID(),'  '),/INVALID_INPUT/);
 check((await readCare(owner)).notes.some(n=>n.body==='請加毯子'),'owner sees the same care journal');
 // Reassignment must move the booking to the actual technician, not original preference.
 const peerRow=(await one('select id from spa_appointments where manage_token=$1',[peer.manage_token]));
 await rpc('spa_appointment_reassign',[peerRow.id,full.id,'測試實際服務技師歸屬']);
 check((await rpc('spa_admin_bookings',['2026-11-01','2026-12-31'],employee)).length===2,'new actual technician sees reassigned appointment');
 check((await rpc('spa_admin_bookings',['2026-11-01','2026-12-31'],custom)).length===0,'previous technician no longer sees reassigned appointment');
 await rejects(()=>readCare(custom),/CARE_UNAVAILABLE/);
 await rejects(()=>saveCare(custom,noteId,'已改派',2),/CARE_UNAVAILABLE/);
 await rejects(()=>saveCare(employee,noteId,'改寫同事備註',2),/FORBIDDEN/);
 await saveCare(employee,customerId,'輕按頭部',1);
 await saveCare(employee,randomUUID(),'先確認水溫');
 await q("update spa_customers set notes='私密帳務' where id=$1",[customerId]);
 await q("insert into spa_appointments(request_id,customer_id,staff_id,service_id,business_date,starts_at,ends_at,blocked_until,status,service_name,price_cents,duration_minutes_snapshot,note) values($1,$2,$3,$4,'2026-11-10','2026-11-10T10:00:00+08','2026-11-10T11:30:00+08','2026-11-10T11:45:00+08','completed','歷史療程',120000,90,'水溫低 0912 345 678')",[randomUUID(),customerId,monthly.id,service]);
 const care=await readCare(employee);
 check(care.history.length===1&&care.history[0].minutes===90&&care.history[0].therapist===monthly.body.name&&care.history[0].note.includes('水溫低'),'reads only completed treatments across practitioners, including time, provider and safe notes');
 check(!/0912|私密帳務|phone|price|token|revenue|wallet|email/.test(JSON.stringify(care)),'no contact details or financial fields in the shared care data');
 check(care.notes.length===3&&!care.notes.find(n=>n.id===noteId).editable,'other technicians can read but cannot edit a colleague’s journal');
 await q('update spa_customers set archived_at=now() where id=$1',[customerId]);
 await rejects(()=>readCare(employee),/CARE_UNAVAILABLE/);
 await q('update spa_customers set archived_at=null where id=$1',[customerId]);
 await rpc('spa_staff_profile_save_v2',[{...contractor.body,id:contractor.id,contract_credited_from:'2026-08-01',...classificationPayload({role:'technician',category:'01',rankCode:'ft_junior'},titles)}]);
 const formerContractor=await one('select payroll_category_code,contract_started_on,contract_credited_from from spa_staff where id=$1',[contractor.id]);
 check(formerContractor.payroll_category_code==='01'&&formerContractor.contract_started_on===null&&formerContractor.contract_credited_from===null,'contractor to employee clears only current contract fields and preserves dated history');
 // Exercise the same employee, role and service across archive, recovery and rehire.
 const recover=await create('測試復職','02','ft_mid'),login=randomUUID();
 await q("insert into auth.users values($1,'return@example.test')",[login]);
 await q("insert into spa_roles(user_id,role,staff_id,active,login_name)values($1,'therapist',$2,true,'return_test')",[login,recover.id]);
 await rpc('spa_daily_shift_save',[recover.id,'2026-11-29',true,600,900,'留存班表']);
 const dossier=async()=> (await rpc('spa_team_os')).staff.find(row=>row.id===recover.id);
 const published=async()=>{const catalog=await rpc('spa_catalog',[],null);return [...catalog.staff,...catalog.website_staff].some(s=>s.id===recover.id);};
 const loginDisabled=async()=> (await one("select active from spa_roles where user_id=$1 and staff_id=$2",[login,recover.id]))?.active===false;
 const payClass=()=>one("select category,rank_no from spa_private.payroll_classification_on($1,'2026-12-01',$2)",[recover.id,rule]);
 const originalPayClass=await payClass();
 check(await published(),'returning technician starts as publicly visible');
 await rejects(()=>rpc('spa_staff_archive',[recover.id,true,'  ']),/REASON_REQUIRED/);
 await rpc('spa_staff_archive',[recover.id,true,'測試封存']);
 const archived=await dossier();
 check(archived.archived_at&&!archived.active&&await loginDisabled()&&!(await published()),'owner can find the archived profile but booking and login are stopped');
 await rejects(()=>rpc('spa_staff_archive',[recover.id,false,'測試恢復'],employee),/FORBIDDEN/);
 await rpc('spa_staff_archive',[recover.id,false,'測試恢復']);
 const restored=await dossier();
 check(!restored.archived_at&&!restored.active&&await loginDisabled()&&!(await published()),'restoring a profile does not restore work, visibility or login');
 check((await rpc('spa_team_os')).daily_shifts.some(s=>s.staff_id===recover.id&&s.business_date==='2026-11-29'),'recovery retains the existing schedule');
 const rehire={...restored,services:[service],active:true,employment_status:'active',is_bookable:false,website_visible:false,payroll_effective_on:'2026-11-27'};
 check(await rpc('spa_staff_profile_save_v2',[rehire])===recover.id,'rehire edits the same profile');
 check((await dossier()).active&&await loginDisabled()&&!(await published()),'active again without automatic login or public booking');
 assert.deepEqual(await payClass(),originalPayClass);checks++;
 check((await rpc('spa_catalog',[],null)).skills.some(skill=>skill.staff_id===recover.id&&skill.service_id===service),'existing service qualifications are retained');
 await rpc('spa_staff_profile_save_v2',[{...rehire,is_bookable:true,website_visible:true}]);
 check(await published()&&await loginDisabled(),'explicitly reopening bookings still does not re-enable login');
 // The one-time production cleanup must reject business references and
 // remove only the exact disposable, already archived seed identities.
 await db.exec("update spa_staff set archived_at=public.hierarchy_test_clock() where name in ('陳柏翰','王詩涵','張家豪','李靜怡','吳俊霖')");
 const demo=(await one("select id from spa_staff where name='王詩涵'")).id;
 const blocker=(await one("insert into spa_time_entries(staff_id,work_date,started_at,ended_at,break_minutes,status)values($1,'2026-11-01','2026-11-01T10:00:00+08:00','2026-11-01T11:00:00+08:00',0,'draft')returning id",[demo])).id;
 const cleanup=await readFile(new URL('../docs/maintenance/2026-11-27-production-cleanup.sql',import.meta.url),'utf8');
 await rejects(()=>db.exec(cleanup),/DEMO_HAS_BUSINESS_HISTORY/);
 await db.exec('rollback');
 check(!!(await one('select id from spa_staff where id=$1',[demo])),'blocked cleanup retains the original staff record');
 await q('delete from spa_time_entries where id=$1',[blocker]);
 await db.exec(cleanup);
 check((await one("select count(*)::int n from spa_staff where name in ('陳柏翰','王詩涵','張家豪','李靜怡','吳俊霖')")).n===0,'exact unused seed identities are removed after all dependency guards pass');
 check((await one('select count(*)::int n from spa_staff where id=any($1)',[[full.id,monthly.id,hourly.id,contractor.id,trial.id,counter]])).n===6,'cleanup preserves every real synthetic employee and counter');
 console.log(`PASS: ${checks} HR hierarchy, draft mapping, payroll sources, scheduled publication and own-booking assertions`);
}finally{await db.close();}
