// Local, synthetic read-only fixture. Every API request is intercepted before
// importing the application; unsupported requests fail instead of reaching a store.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/public-theme.css';
import '../../src/responsive.css';
import '../../src/public-navigation.css';
import '../../src/operations.css';
import '../../src/operations-cyber.css';

const service={id:'fixture-service',name:'測試療程',duration_minutes:45,price_cents:110000,active:true};
const staff={id:'fixture-staff',name:'測試技師',active:true};
const catalog={services:[service,{...service,id:'fixture-90',name:'90分方子',duration_minutes:90},{...service,id:'fixture-120',name:'120分方子',duration_minutes:120}],staff:[staff],skills:[{service_id:service.id,staff_id:staff.id,enabled:true}],settings:{booking_days:60}};
const params=new URLSearchParams(location.search);
const fixture={calendarReads:0,slotReads:0,shopReads:0,planReads:0,createRequests:[],bookings:0,adminReads:{},failShop:params.has('fail'),failPlan:params.has('fail'),failSession:params.has('fail'),signedOut:0,noSlots:false};
const role=params.get('role');
if(role==='therapist')catalog.staff.push({id:'peer-staff',name:'其他技師',active:true});
const openAttendance=params.has('working')?{id:'fixture-attendance',clock_in:'2026-10-06T20:00:00+08:00',break_minutes:0}:null;
const breaks=[];
const batchAttendance=['batch-1','batch-2'].map((id,index)=>({id,version:1,staff_id:staff.id,employee:staff.name,work_date:'2026-11-10',status:'pending',effective_start:'2026-11-10T10:00:00+08:00',effective_end:'2026-11-10T18:00:00+08:00',break_minutes:60,flags:[]}));

const adminRules=[1,3,5,6,7,8].map(version=>({id:`rule-${version}`,version_no:version,
 name:version===8?'技師薪資制度告知書 03-1':`測試薪資版本 ${version}`,
 effective_from:'2026-01-01',status:version===8?'draft':version===7?'active':'archived',calculation_engine:version>=7?'notice_v1':'ordered_v2'}));
const customers=[{id:'member-1',name:'測試會員 甲',phone:'0911222333',tier:'一般會員',customer_type:'member',balance_cents:10000,visits:1},{id:'guest-2',name:'測試顧客 乙',phone:'0922333444',customer_type:'guest',balance_cents:0,visits:0}];
fixture.scheduleRole='full_time';
fixture.reminders=[
 {role_code:'full_time',name:'正職人員',reminder_text:'每月原則上安排22天班。',version:1},
 {role_code:'contractor',name:'承攬人員',reminder_text:'每月原則上需開放至少20天預約。',version:1},
 {role_code:'part_time_hourly',name:'兼職時薪人員',reminder_text:'平日可依個人時間彈性安排。',version:1},
 {role_code:'part_time_monthly',name:'兼職月薪人員',reminder_text:'任選兩天平日上班。',version:1},
];
fixture.notice={contractor_months:3,rule_id:'rule-8',monthly_base_cents:2520000,full_time_threshold_minutes:4200,monthly_threshold_minutes:3900,hourly_threshold_minutes:2400,step_minutes:600,technician_ids:[],assignments:[],ranks:Array.from({length:6},(_,i)=>({rank_no:i+1,full_time_start_bps:i*500,monthly_start_bps:i*500,monthly_base_cents:2520000}))};
fixture.roster={staff:[{...staff,job_title_name:'初級技師',employment_status:'active',phone:'0912000800'},
 {id:'fixture-staff-2',name:'第二位測試技師',active:true,job_title_name:'初級技師',employment_status:'active'}],accounts:[],time_off:[],daily_shifts:[],
 shifts:[...Array(7).keys()].flatMap(weekday=>[{staff_id:staff.id,weekday,start_minute:600,end_minute:1080},{staff_id:'fixture-staff-2',weekday,start_minute:780,end_minute:1260}])};
fixture.rosterRequests=[];
if(params.has('archives')){
 const profile={id:'returning',name:'回任測試',phone:'0900000345',active:false,employment_status:'active',
  job_title_id:'ft_mid',job_title_name:'中階技師',employment_type_code:'part_time',employment_type_name:'兼職',
  payroll_category_code:'02',archived_at:'2026-11-08T04:00:00Z',is_bookable:true,website_visible:true};
 fixture.roster.job_titles=[{id:'ft_mid',code:'ft_mid',active:true,work_category:'technician',name:'中階技師',allowed_employment_types:['full_time','part_time']}];
 fixture.roster.staff.push(profile,
  {...profile,id:'off',name:'停用測試',phone:'0900000346',employment_status:'inactive'},
  {...profile,id:'former',name:'離職測試',phone:'0900000347',employment_status:'departed',departed_on:'2026-11-07',departure_reason:'測試'});
 fixture.roster.accounts.push({staff_id:profile.id,role:'therapist',active:false,username:profile.phone});
 catalog.skills.push({staff_id:profile.id,service_id:service.id,enabled:true});
 fixture.recoveries=[];
}
window.uiFixture=fixture;
const NativeSocket=window.WebSocket;
window.WebSocket=class extends EventTarget {
  constructor(url,...args){super();if(new URL(url,location.href).hostname===location.hostname)return new NativeSocket(url,...args);this.readyState=0;}
  send(){} close(){this.readyState=3;}
  static CONNECTING=0;static OPEN=1;static CLOSING=2;static CLOSED=3;
};
window.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'?input:input.url,location.href);
  const body=JSON.parse(init.body||'{}'),name=url.pathname==='/api/public-rpc'?body.rpc:url.pathname.split('/').pop(),args=body.args||body;
  const response=data=>new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
  const failure=()=>new Response(JSON.stringify({message:'PUBLIC_NETWORK_ERROR'}),{status:503,headers:{'content-type':'application/json'}});
  if(role)fixture.adminReads[name]=(fixture.adminReads[name]||0)+1;
  if(params.has('lead')){
    if(name==='spa_server_time')return response(fixture.instant||'2030-06-04T09:15:00+08:00');
    if(name==='spa_booking_link_access')return response({access_token:'local',appointments:[{
      id:'test',reference:'TEST-CHANGE',status:'confirmed',business_date:'2030-06-08',service_id:service.id,
      starts_at:'2030-06-08T12:00:00+08:00',ends_at:'2030-06-08T12:45:00+08:00',change_before:'2030-06-07T12:00:00+08:00',
      staff_id:staff.id,service_name:service.name,price_cents:service.price_cents
    }]});
    if(name==='spa_public_slots'||name==='spa_customer_availability'){
      const slot=(time,available,count)=>({starts_at:args.p_date+'T'+time+':00+08:00',time_label:time,available,available_staff_count:count});
      return response([slot('09:30',false,0),slot('10:00',false,1),slot('10:30',true,1),slot('11:30',true,1)]);
    }
    if(name==='spa_create_booking_with_plan'){
      fixture.createRequests.push(args);
      return new Response(JSON.stringify({message:'BOOKING_CALL_REQUIRED'}),{status:400});
    }
  }
  if(name==='spa_server_time')return response(new Date().toISOString());
  if(name==='spa_session')return fixture.failSession?new Response(JSON.stringify({message:'No suitable key or wrong key type',code:'PGRST301'}),{status:401}):response(role?{role:role==='restricted'?'therapist':role,staff_id:role==='owner'?null:staff.id,own_bookings_only:role==='therapist',permissions:role==='restricted'?[]:['dashboard.view','appointments.view','reviews.view'] }:{role:null});
  if(name==='spa_catalog')return response(catalog);
  if(name==='spa_pos_customer_lookup')return response(args.p_phone.replace(/\D/g,'')==='0912333444'?{id:'lookup-customer',name:'電話查找會員',phone:'0912333444',customer_type:'member',tier:'一般會員',balance_cents:123400}:null);
  if(name==='spa_customer_coupons_admin')return response([]);
  if(name==='spa_pos_checkout_discount'){fixture.posPayload=args;return response({id:'fixture-sale',reference:'LOCAL-SALE',total_cents:args.p_expected_total});}
  if(name==='spa_payroll_sources')return response({sources:{services:[{id:'complete-1',reference:'LOCAL-COMPLETE',date:'2026-11-10',name:'測試完成療程',duration_minutes:90,settlement_status:'unsettled'}],pos_services:[{id:'pos-1',reference:'LOCAL-POS',date:'2026-11-11',name:'測試 POS 服務',duration_minutes:60,quantity:2}]}});
  if(name==='spa_dashboard')return response({date:new Date().toISOString().slice(0,10),appointments:4,pending:0,completed:2,staff_working:1,simultaneous_capacity:4,
   ...role==='owner'?{revenue_cents:100000,unsettled_completed:0,low_stock:0}:null,next_appointments:[],today_hours:{is_open:true,opening_minute:600,closing_minute:1560,source:'weekly'}});
  if(name==='spa_monthly_operations')return response({month:args.p_month.slice(0,7),days:[{
   date:args.p_month,shift_count:1,off_count:2,appointment_count:0,peak_simultaneous_count:0,
   store_hours:{is_open:true,opening_minute:600,closing_minute:1560},shifts:[],rests:[],leaves:[],appointments:[]
  }]});
  if(name==='spa_operations_convenience')return response({is_owner:role==='owner',todos:[]});
  if(name==='spa_admin_bookings')return response(params.has('care')?[{
   id:'care-booking',staff_id:staff.id,customer_id:'member-1',customer_name:'葉明月',reference:'TEST-CARE',
   therapist:staff.name,service_name:'90分方子 · 森呼吸',status:'confirmed',starts_at:'2027-05-03T11:00:00+08:00',
   ends_at:'2027-05-03T12:30:00+08:00',blocked_until:'2027-05-03T12:30:00+08:00'
  }]:[]);
  if(name==='spa_care_search'){
   const match={id:'member-1',name:'葉明月',my_visit:'2027-05-03T11:00:00+08:00',last_visit:'2026-11-30T13:00:00+08:00',therapist:'前次技師',service:'90分方子'};
   return response(args.p_query==='葉明月'?[match,{...match,id:'member-2',my_visit:'2026-10-11T11:00:00+08:00',therapist:'同名技師'}]:args.p_query==='TEST-CARE'?[match]:[]);
  }
  if(name==='spa_customer_care'||name==='spa_care_save'){
   const chart=fixture.care??={name:'葉明月',type:'member',history:[
    {source:'booking',starts_at:'2026-11-30T13:00:00+08:00',service:'90分方子 · 森呼吸',minutes:90,therapist:'前次技師',note:'請先確認水溫'},
    {source:'pos',starts_at:'2026-10-30T13:00:00+08:00',service:'乾式頭療',minutes:60,therapist:'另一位技師'}
   ],notes:[{id:'past',author:'前次技師',body:'請先詢問力道',revision:1,updated_at:'2026-10-11T13:00:00+08:00',editable:false}]};
   if(name==='spa_care_save'){
    const prior=chart.notes.find(n=>n.id===args.p_id);
    if(fixture.conflict){
     fixture.conflict=false;
     chart.notes.push({id:args.p_id,body:'同事新增偏好',revision:1,editable:true,author:'同事',updated_at:'2026-12-10T13:00:00+08:00'});
     return response({error:'CARE_CONFLICT'});
    }
    if((prior?.revision??0)!==args.p_revision)return response({error:'CARE_CONFLICT'});
    const item={id:args.p_id,author:staff.name,body:args.p_body,updated_at:'2027-01-01T11:00:00+08:00',editable:true,revision:args.p_revision+1};
    if(prior)Object.assign(prior,item);else chart.notes.unshift(item);
   }
   return response(chart);
  }
  if(name==='spa_customers_list')return response(customers);
  if(name==='spa_customer_detail')return response({wallet:[],packages:[],appointments:[
   {id:'history-done',starts_at:'2026-12-28T13:00:00+08:00',service_name:'120分方子',status:'completed',therapist:'衣衣'},
   {id:'history-cancelled',starts_at:'2026-12-20T13:00:00+08:00',service_name:'90分方子',status:'cancelled',therapist:'不應顯示'},
   {id:'history-legacy',starts_at:'2026-12-10T13:00:00+08:00',service_name:'45分方子',status:'completed',therapist:null}
  ]});
  if(name==='spa_package_sellers')return response({required:true,staff:[staff]});
  if(name==='spa_package_ledger'||name==='spa_package_record'){
   const pkg=fixture.pkg??={id:'p1',name:'測試三堂套票',service_name:'頭療',bought:'2026-01-01',expires:'2099-01-01',sessions:3,remaining:3,method:'card',paid_cents:600000,entries:[]};
   if(name==='spa_package_record'){
    const prior=pkg.entries.find(e=>e.id===args.p_reverse);
    if(prior)prior.reversed=true;
    const delta=prior?args.p_count:-args.p_count;
    pkg.entries.push({id:'entry-'+pkg.entries.length,manual:true,date:args.p_date,delta});
    pkg.remaining+=delta;
   }
   return response([pkg]);
  }
  if(params.has('archives')){
   if(name==='spa_team_os')return response(fixture.roster);
   if(name==='staff-accounts'){
    fixture.recoveries.push(args);
    const row=fixture.roster.staff.find(person=>person.id===args.staff_id);
    if(fixture.rejectRestore||args.action!=='restore'||!row?.archived_at)return response({error:'ACCOUNT_CONFLICT'});
    row.archived_at=null;row.active=false;
    return response({archived:false});
   }
   if(name==='spa_staff_profile_save_v2')Object.assign(fixture.roster.staff.find(person=>person.id===args.p_payload.id),args.p_payload);
  }
  if(name==='spa_staff_profile_save_v2'){fixture.hrPayload=args.p_payload;return response('saved-staff');}
  if(name==='spa_team_os')return response({schedule_reminders:fixture.reminders,staff:[{...staff,phone:'0912000800',email:null,title:'試用技師',
   employment_type_name:'正職',hire_date:null,is_bookable:true,website_visible:true}],accounts:[],shifts:[],daily_shifts:[{staff_id:staff.id,business_date:'2027-01-29',is_working:!fixture.approved,start_minute:600,end_minute:840}],time_off:[]});
  if(name==='spa_daily_shift_bulk_save'){
   fixture.rosterRequests.push(args);
   if(fixture.rosterFail)return new Response(JSON.stringify({message:'EXISTING_BOOKINGS'}),{status:400});
   fixture.roster={...fixture.roster,daily_shifts:[...fixture.roster.daily_shifts.filter(row=>row.staff_id!==args.p_staff||!args.p_dates.includes(row.business_date)),
    ...args.p_dates.map(date=>({staff_id:args.p_staff,business_date:date,is_working:args.p_is_working,start_minute:args.p_start,end_minute:args.p_end,note:args.p_note}))]};
   return response(args.p_dates.length);
  }
  if(name==='spa_daily_shift_bulk_delete'){
   fixture.rosterRestore=args;
   fixture.roster={...fixture.roster,daily_shifts:fixture.roster.daily_shifts.filter(row=>row.staff_id!==args.p_staff||!args.p_dates.includes(row.business_date))};
   return response(args.p_dates.length);
  }
  if(name==='spa_schedule_reminder_save'){
   const row=fixture.reminders.find(item=>item.role_code===args.p_role);
   row.reminder_text=args.p_text.trim();row.version++;return response(null);
  }
  if(name==='spa_business_hours_save'){fixture.businessHours=args.p_hours;return response(null);}
  if(name==='spa_business_day_override_save'){fixture.businessOverride=args;return response(null);}
  if(name==='spa_schedule_admin')return response({target_month:'2027-01-01',edit_open:false,staff:[],requests:[{id:'schedule-change',staff_id:staff.id,staff_name:staff.name,business_date:'2027-01-29',desired_working:false,desired_start_minute:600,desired_end_minute:840,status:fixture.approved?'approved':'pending',reason:'整日休假'}]});
  if(name==='spa_schedule_approve_checked'){fixture.approved=args;return response({is_working:false,start_minute:600,end_minute:840});}
  if(name==='spa_public_reviews')return response([]);
  if(name==='spa_attendance_queue')return response({settings:{address:'測試門店'},rows:batchAttendance,events:[],breaks:[{id:'rest-1',attendance_id:'batch-1',starts_at:'2026-11-10T12:00:00+08:00',ends_at:'2026-11-10T12:30:00+08:00'},{id:'rest-2',attendance_id:'batch-1',starts_at:'2026-11-10T15:00:00+08:00',ends_at:'2026-11-10T15:30:00+08:00'}],requests:[],period:{from:'2026-11-01',to:'2026-11-15'},periods:[{from:'2026-11-01',to:'2026-11-15',pending_count:2,request_count:0}]});
  if(name==='spa_attendance_batch_review'){
   fixture.batchRequest=args;
   for(const row of batchAttendance)if(args.p_rows.some(picked=>picked.id===row.id))row.status='approved';
   return response({approved_count:args.p_rows.length});
  }
  if(name==='spa_attendance_admin')return response({settings:{address:'測試門店'},rows:[],events:[],requests:[],staff:[]});
  if(name==='spa_reviews_admin')return response({reviews:[],feedback:[]});
  if(name==='spa_payroll_notice_get')return response(fixture.notice);
  if(name==='spa_payroll_notice_save'){fixture.noticeSave=args;fixture.notice={...fixture.notice,...args.p_settings,ranks:args.p_ranks};return response(null);}
  if(name==='spa_payroll_context'&&fixture.failPayrollContext)return new Response(JSON.stringify({code:'57014',message:'canceling statement due to statement timeout'}),{status:500});
  if(name==='spa_payroll_context')return response({period_start:args.p_from,period_end:args.p_to,selected_rule_id:args.p_rule||'rule-7',preview_included:false,rules:adminRules,staff:[],runs:[{id:'saved-run',rule_version_id:'rule-5',period_start:'2026-01-01',period_end:'2026-01-31',status:'finalized'}],preview:[],rates:[],tiers:[]});
  if(name==='spa_payroll_preview'){
   if(fixture.failPayroll||fixture.payrollFailures>0){if(fixture.payrollFailures>0)fixture.payrollFailures--;return new Response(JSON.stringify({code:'57014',message:'canceling statement due to statement timeout'}),{status:500});}
   return response(fixture.payrollRows||[]);
  }
  if(name==='spa_attendance_self')return response({settings:{address:'測試門店',radius_m:100,max_accuracy_m:100},open:openAttendance,rows:[],events:[],breaks,requests:[]});
  if(name==='spa_attendance_break_add'&&openAttendance){
   breaks.push({id:args.p_request,attendance_id:args.p_attendance,starts_at:args.p_start,ends_at:args.p_end});
   openAttendance.break_minutes=breaks.reduce((n,row)=>n+(Date.parse(row.ends_at)-Date.parse(row.starts_at))/60000,0);
   return response(args.p_request);
  }
  if(name==='spa_attendance_request_quick'&&openAttendance){fixture.correctionAttendance=args.p_attendance;return response(args.p_request);}
  if(name==='spa_staff_self')return response({profile:{id:staff.id,name:staff.name,title:'技師'},metrics:{completed:0,settled_completed:0,unsettled_completed:0,minutes:0,commission_cents:0,reviews:0,total_cents:0},lifetime_completed:0,reviews:[],daily_shifts:[],shifts:[],time_off:[]});
  if(name==='spa_booking_calendar'){
    fixture.calendarReads++;await new Promise(resolve=>setTimeout(resolve,250));
    const [y,m]=args.p_month.slice(0,7).split('-').map(Number),count=new Date(Date.UTC(y,m,0)).getUTCDate();
    return response({month:args.p_month.slice(0,7),days:Array.from({length:count},(_,i)=>({date:`${args.p_month.slice(0,7)}-${String(i+1).padStart(2,'0')}`,status:'open',available_staff:1,start_minute:600,end_minute:1560}))});
  }
  if(name==='spa_public_slots'){fixture.slotReads++;return response(fixture.noSlots?[]:[{starts_at:`${args.p_date}T10:00:00+08:00`,time_label:'10:00',available:true,available_staff_count:1}]);}
  if(name==='spa_create_booking_with_plan'&&params.get('mode')==='retry'){
    fixture.createRequests.push({...args});
    if(!fixture.bookings){
      fixture.bookings++;fixture.noSlots=true;
      await new Promise(resolve=>setTimeout(resolve,80));
      if(params.get('outcome')==='malformed')return response({});
      if(params.get('outcome')==='http')return new Response('HTTP 502',{status:502});
      throw new Error('PUBLIC_REQUEST_TIMEOUT');
    }
    if(JSON.stringify(args)!==JSON.stringify(fixture.createRequests[0]))return failure();
    return response({reference:'LOCAL-ONE-BOOKING',treatment_plan:args.p_plan,manage_token:'00000000-0000-4000-8000-000000000001',staff_name:staff.name,booking_preference:'designated'});
  }
  if(name==='spa_store_catalog'){
    fixture.shopReads++;if(fixture.failShop)return failure();
    return response({categories:[{id:'hair',name:'髮浴'},{id:'tea',name:'茶飲'}],products:[{id:'hair-product',category_id:'hair',name:'測試洗髮',price_cents:10000,inventory:1},{id:'tea-product',category_id:'tea',name:'測試茶飲',price_cents:20000,inventory:1}]});
  }
  if(name==='spa_staff_schedule_submit'){
   fixture.staffSubmit=args;
   fixture.staffSubmits=(fixture.staffSubmits||0)+1;
   if(fixture.staffLocked)return response({error:'SCHEDULE_LOCKED'});
   if(fixture.staffSubmitFail)return response({error:'EXISTING_BOOKINGS'});
   fixture.staffOfficial=args.p_days.map(day=>({business_date:day.date,is_working:day.is_working,start_minute:day.start_minute,end_minute:day.end_minute,appointment_count:0,can_turn_off:true}));
   return response({version:fixture.staffSubmits});
  }
  if(name==='spa_staff_schedule_request'){
    fixture.staffRequest=args;
    (fixture.requests??=[]).push({id:args.p_date,business_date:args.p_date,desired_working:args.p_working,desired_start_minute:args.p_start,desired_end_minute:args.p_end,status:'pending',reason:args.p_reason});
    return response('request-saved');
  }
  if(name==='spa_staff_schedule_plan'){
    fixture.planReads++;if(fixture.failPlan)return failure();
    const month='2027-02';
    const current_days=Array.from({length:31},(_,i)=>({
      business_date:'2027-01-'+String(i+1).padStart(2,'0'),is_working:i!==0&&!(fixture.approvedRest&&i===28),
      start_minute:600,end_minute:840,appointment_count:i===5?1:0,can_turn_off:i!==5
    }));
    const [y,m]=month.split('-').map(Number);
    return response({today:'2027-01-02',current_days,target_month:`${fixture.staffMonth||month}-01`,edit_open:!(params.has('locked')||fixture.staffLocked),scheduling_mode:'free',schedule_reminder:(()=>{const row=fixture.reminders.find(item=>item.role_code===fixture.scheduleRole);return {...row,text:row.reminder_text};})(),days:fixture.staffOfficial||Array.from({length:new Date(Date.UTC(y,m,0)).getUTCDate()},(_,i)=>({business_date:`${month}-${String(i+1).padStart(2,'0')}`,is_working:true,start_minute:600,end_minute:1560,appointment_count:0,off_count:0,can_turn_off:true})),requests:fixture.requests||[]});
  }
  return failure();
};
const [{default:PosWorkspace},{default:PayrollSettlementList},{AttendanceManager}]=await Promise.all([import('../../src/PosWorkspace.jsx'),import('../../src/PayrollSettlementList.jsx'),import('../../src/Attendance.jsx')]);
const {TeamOS,SettingsOS}=await import('../../src/BusinessOS.jsx');
const [{default:StaffProfileEditor},{default:PayrollNoticeEditor}]=await Promise.all([import('../../src/StaffProfileEditor.jsx'),import('../../src/PayrollNoticeEditor.jsx')]);
const [{default:Booking},{default:Home},{default:Shop},{EmployeeSchedulePlanner},{default:Admin},{ApplicationBoundary},{supabase}]=await Promise.all([import('../../src/PublicBookingExperience.jsx'),import('../../src/App.jsx'),import('../../src/Shop.jsx'),import('../../src/StaffPortal.jsx'),import('../../src/Admin.jsx'),import('../../src/ApplicationBoundary.jsx'),import('../../src/lib/spa.js')]);
let authListener;
supabase.auth.getSession=async()=>{if(params.get('outcome')==='session-read'&&fixture.failSession)throw new TypeError('Failed to fetch');return {data:{session:{user:{id:'fixture-user',email:'fixture@example.invalid'}}},error:null};};
supabase.auth.onAuthStateChange=callback=>{authListener=callback;return {data:{subscription:{unsubscribe(){}}}};};
supabase.auth.signOut=async()=>{fixture.signedOut++;authListener?.('SIGNED_OUT',null);return {error:null};};
function RosterFixture(){
 const [roster,setRoster]=useState(fixture.roster);
 fixture.refreshRoster=()=>setRoster({...fixture.roster});
 return <div className="ops"><main><TeamOS data={roster} catalog={catalog} canManage canAccounts={false} onReload={async()=>setRoster({...fixture.roster})}/></main></div>;
}
function FailedScreen(){throw new Error('Synthetic render failure');}
const {default:Lookup}=await import('../../src/BookingLookup.jsx');
function Fixture(){
  const [data,setData]=useState(catalog),[version,setVersion]=useState(0);
  fixture.setCatalog=kind=>setData(kind==='loading'?null:kind==='empty'?{...catalog,services:[]}:kind==='no-staff'?{...catalog,staff:[]}: {...catalog});
  fixture.refreshBooking=()=>setData(current=>({...current}));
  fixture.reloadPlan=()=>setVersion(value=>value+1);
  const mode=new URLSearchParams(location.search).get('mode');
  if(mode==='lookup-lead')return <Lookup privateToken="test" standalone/>;
  if(mode==='hours')return <div className="ops"><main><SettingsOS data={{business:{name:'測試門店'},website:{},booking:{booking_days:60},inventory:{},business_hours:[],business_overrides:[]}} onReload={async()=>{}}/></main></div>;
  if(mode==='roster')return <RosterFixture/>;
  if(mode==='hr'){
    const codes=['ft_probation','ft_junior','ft_senior_junior','ft_mid','ft_senior_mid','ft_advanced'];
    const names=['試用技師','初級技師','資深初級技師','中階技師','資深中階技師','高階技師'];
    const titles=codes.map((code,i)=>({id:code,code,name:names[i],work_category:'technician',active:true,legacy:false,allowed_employment_types:['full_time','part_time']}));
    titles.push(...[['owner','店主','owner',['owner']],['reception','櫃檯','counter',['full_time','part_time']],['pt_technician','兼職技師','technician',['part_time']],['contract_technician','承攬技師','technician',['contractor']]].map(([code,name,work_category,allowed_employment_types])=>({id:code,code,name,work_category,allowed_employment_types,active:true,legacy:false})));
    return <div className="ops"><main><StaffProfileEditor data={{job_titles:titles}} catalog={catalog} saved={()=>{fixture.hrSaved=true;}}/></main></div>;
  }
  if(mode==='pos-update')return <div className="ops"><main><PosWorkspace catalog={{...catalog,services:catalog.services.map(item=>({...item,status:'active'})),products:[],product_categories:[],staff:[{...staff,work_category:'technician',employment_status:'active',employment_type_code:'contractor'}]}} customers={[]} onReload={async()=>{}}/></main></div>;
  if(mode==='payroll-list')return <div className="ops"><main><PayrollSettlementList rows={['測試技師甲','測試技師乙'].map((employee,index)=>({staff_id:'pay-'+index,employee,completed_count:3,service_minutes:210,total_cents:3100000,base_cents:3100000,role:'正職技師'}))} total={6200000} from="2026-11-01" to="2026-11-30" ruleId="rule-8" onDetail={()=>{fixture.detailClicked=true;}}/></main></div>;
  if(mode==='attendance-table')return <div className="ops"><main><AttendanceManager/></main></div>;
  if(mode==='monthly-pay')return <div className="ops"><main><PayrollNoticeEditor rule={{...adminRules.find(row=>row.version_no===8),status:'active'}} canManage onReload={()=>{}} onPreview={()=>{}} onDelete={()=>{}}/></main></div>;
  if(mode==='home')return <Home/>;
  if(mode==='shop')return <Shop onNavigateHome={()=>{}}/>;
  if(mode==='staff')return <div className="ops"><main><EmployeeSchedulePlanner refreshToken={version}/></main></div>;
  if(mode==='admin')return <ApplicationBoundary><Admin/></ApplicationBoundary>;
  if(mode==='boundary')return <ApplicationBoundary><FailedScreen/></ApplicationBoundary>;
  return <div className="public-home"><nav className="public-nav" style={{height:73}}>測試導覽</nav><div style={{height:2200}}/><section className="booking-section" style={{maxWidth:700,margin:'auto',padding:16}}><Booking catalog={data}/></section><section style={{height:1600,padding:30}}>測試下方內容</section></div>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
