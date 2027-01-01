import PackageLedger from './PackageLedger.jsx';
import CustomerCare, { CustomerCareSearch } from './CustomerCare.jsx';
import { useEffect, useRef, useState } from 'react';
import { supabase, rpc, payrollRead, money, cents, taipeiDate, dateTime, errorText, statusNames, exportCSV } from './lib/spa.js';
import { sevenDayRange, rangeDays, validRange, shiftRange, dateAfter } from './lib/date-range.js';
import { isInactiveBooking } from './lib/booking-state.js';
import { bookingMatchesContext, reviewMatchesContext } from './lib/operations-navigation.js';
import { useBookingClock } from './lib/useBookingClock.js';
import { useLiveRefresh } from './lib/useLiveRefresh.js';
import { OperationsNotifications } from './OperationsNotifications.jsx';
import { AskSteward } from './AskSteward.jsx';
import { isTechnician } from './lib/staff-work-roles.js';
import { isInvalidSession } from './lib/rpc-result.js';
import { payrollLoadError } from './lib/payroll-loading.js';
import { NATIVE_CATCHUP_EVENT, publicWebsiteUrl } from './lib/native-platform.js';
import { BedSuggestion, useSession, Login, Field, MetricTiles, Modal, Empty, Method, MutationForm, PrivateLink } from './OperationsShared.jsx';
import { StaffSelf, StaffSchedule, StaffAccountForm, StaffArchiveForm, EmployeeCustomer, staffRoleNames, payLabel, payBasisNames } from './StaffPortal.jsx';
import { AttendanceEmployee } from './Attendance.jsx';
import { AccessOS, CatalogOS, DashboardOS, MonthlyOperationsCalendar, PayrollOS, PosOS, SettingsOS, TeamOS, moduleName } from './BusinessOS.jsx';

const tenMinutes=10*60*1000;
const rangedTabs=['bookings','reports','self','payroll'];
const staffSections={dashboard:'staff-dashboard',bookings:'staff-bookings',self:'staff-self'};
const personalMonth=()=>{const today=taipeiDate();return {from:today.slice(0,8)+'01',to:today};};
const rangeArgs=({from,to})=>({p_from:from,p_to:to});
const accessScope=value=>JSON.stringify([value?.role,value?.staff_id,value?.own_bookings_only,[...(value?.permissions||[])].sort()]);

async function loadStaffSections(access,bookingsRange,personalRange){
 const permissions=access.permissions||[];
 const queries=[];
 if(access.staff_id&&validRange(personalRange))queries.push(['self','spa_staff_self',rangeArgs(personalRange)]);
 if(permissions.includes('appointments.view')&&validRange(bookingsRange))queries.push(['bookings','spa_admin_bookings',rangeArgs(bookingsRange)]);
 if(permissions.includes('dashboard.view'))queries.push(['dashboard','spa_dashboard']);
 const results=await Promise.allSettled(queries.map(([,name,args])=>rpc(name,args)));
 return Object.fromEntries(results.map((result,index)=>{
  if(result.status==='rejected'&&isInvalidSession(result.reason))throw result.reason;
  return [queries[index][0],result.status==='fulfilled'?{value:result.value}:{error:errorText(result.reason)}];
 }));
}

export default function Admin() {
 const {session,error:sessionError,retry:retrySession}=useSession(),[access,setAccess]=useState(null),[tab,setTab]=useState('dashboard'),[range,setRange]=useState(sevenDayRange);
 const [ownRange,setOwnRange]=useState(personalMonth);
 const [accessChecking,setAccessChecking]=useState(false),[accessFailure,setAccessFailure]=useState(null),[accessRetry,setAccessRetry]=useState(0);
 const {from,to}=range,ownFrom=ownRange.from,ownTo=ownRange.to;
 const [lastUpdated,setLastUpdated]=useState(null),[syncError,setSyncError]=useState('');
 const [data,setData]=useState(null),[catalog,setCatalog]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[modal,setModal]=useState(null),[notice,setNotice]=useState('');
 const [navigationContext,setNavigationContext]=useState(null);
 const loadSequence=useRef(0),refreshRef=useRef(null),mainNavRef=useRef(null);
 const activeData=data?.tab===tab?data.value:null;
 useEffect(()=>{if(!activeData||!navigationContext)return;const target=navigationContext.section||staffSections[navigationContext.workspaceModule];if(!target)return;const frame=requestAnimationFrame(()=>{document.getElementById(target)?.scrollIntoView({behavior:'smooth',block:'start'});});return()=>cancelAnimationFrame(frame);},[activeData&&data?.tab,navigationContext]);
 const role=access?.role,permissions=access?.permissions||[],has=permission=>role==='owner'||permissions.includes(permission),manager=has('finance.manage'),front=has('appointments.manage'),cashier=has('pos.use');
 const scope=accessScope(access);
 const staffPage=tab==='staff-home'&&role!=='owner';
 const timedRefresh=staffPage||tab==='bookings'||tab==='customers';
 useEffect(()=>{let live=true;loadSequence.current++;setAccess(null);setData(null);setCatalog(null);setModal(null);setNotice('');setNavigationContext(null);setSyncError('');setLastUpdated(null);setAccessFailure(null);setAccessChecking(!!session);if(session)rpc('spa_session').then(next=>{if(live){setAccess(next);setTab(next.role==='owner'?'dashboard':'staff-home');setError('');}}).catch(e=>{if(live)setAccessFailure(e);}).finally(()=>{if(live)setAccessChecking(false);});return()=>{live=false;};},[session?.user?.id,accessRetry]);
 useEffect(()=>{if(!session||access)return;const retry=()=>setAccessRetry(value=>value+1);window.addEventListener('online',retry);return()=>window.removeEventListener('online',retry);},[session?.user?.id,access]);
 async function load({background=false}={}){
  if(!role||(rangedTabs.includes(tab)&&!validRange(range)))return;const sequence=++loadSequence.current;setBusy(true);if(!background)setError('');
  try{
   const nextAccess=await rpc('spa_session');
   if(sequence!==loadSequence.current)return;
   setAccess(nextAccess);
   if(!nextAccess.role){setData(null);setModal(null);return;}
   if((nextAccess.role!=='owner')!==(tab==='staff-home')){setData(null);setModal(null);setTab(nextAccess.role==='owner'?'dashboard':'staff-home');return;}
   const [cat,result]=await Promise.all([rpc('spa_catalog'),tab==='staff-home'?loadStaffSections(nextAccess,range,ownRange):tab==='dashboard'?rpc('spa_dashboard'):tab==='bookings'?rpc('spa_admin_bookings',rangeArgs(range)):tab==='self'?rpc('spa_staff_self',rangeArgs(range)):tab==='customers'?rpc('spa_customers_list'):tab==='pos'?Promise.all([rpc('spa_catalog_admin'),rpc('spa_customers_list')]).then(([store,customers])=>({store,customers})):tab==='team'?rpc('spa_team_os'):tab==='payroll'?payrollRead('spa_payroll_context',{p_from:from,p_to:to,p_rule:null}):tab==='catalog'?rpc('spa_catalog_admin'):tab==='reviews'?rpc('spa_reviews_admin'):tab==='access'?rpc('spa_access_admin'):tab==='settings'?rpc('spa_settings_os'):rpc('spa_report',{p_from:from,p_to:to})]);
   if(sequence===loadSequence.current){setCatalog(cat);setData({tab,value:result});setLastUpdated(new Date());setSyncError('');}
  }catch(e){if(sequence===loadSequence.current){if(isInvalidSession(e)){setData(null);setCatalog(null);setModal(null);setAccess(null);setAccessFailure(e);setAccessChecking(false);}else if(e.message?.includes('FORBIDDEN')){setData(null);setCatalog(null);setModal(null);try{const next=await rpc('spa_session');if(sequence===loadSequence.current)setAccess(next);}catch{if(sequence===loadSequence.current)setAccess({role:null});}setError(errorText(e));}else if(background){if(tab==='payroll')setData(current=>current?.tab==='payroll'?{...current,value:{...current.value,payroll_context_stale:true}}:current);setSyncError('自動更新失敗，以下保留上次成功載入的資料。'+(tab==='payroll'?payrollLoadError(e,errorText):errorText(e)));}else{setError(tab==='payroll'?payrollLoadError(e,errorText):errorText(e));setData(null);}}}finally{if(sequence===loadSequence.current)setBusy(false);}
 }
 async function verifyAccess(){
  const sequence=loadSequence.current;
  try{
   const next=await rpc('spa_session');
   if(sequence!==loadSequence.current||accessScope(next)===scope)return;
   loadSequence.current++;setAccess(next);setData(null);setCatalog(null);setModal(null);setNotice('');
   if(next.role!==role)setTab(next.role==='owner'?'dashboard':'staff-home');
  }catch(error){
   if(sequence===loadSequence.current&&isInvalidSession(error)){
    loadSequence.current++;setData(null);setCatalog(null);setModal(null);setAccess(null);setAccessFailure(error);setAccessChecking(false);
   }
  }
 }
 refreshRef.current={load,busy,role,timedRefresh,modal,verifyAccess};
 useEffect(()=>{const catchUp=()=>{const current=refreshRef.current;if(!current?.role)setAccessRetry(value=>value+1);else if(!current.timedRefresh)void current.load({background:true});};window.addEventListener(NATIVE_CATCHUP_EVENT,catchUp);return()=>window.removeEventListener(NATIVE_CATCHUP_EVENT,catchUp);},[]);
 useEffect(()=>{setData(null);setBusy(false);setLastUpdated(null);setSyncError('');load();return()=>{loadSequence.current++;};},[scope,tab,from,to,ownFrom,ownTo]);
 useEffect(()=>{
  if(!role||!timedRefresh)return;
  let due=Date.now()+tenMinutes;
  const refresh=()=>{
   const current=refreshRef.current;
   if(Date.now()<due||current.busy||current.modal||document.visibilityState==='hidden'||navigator.onLine===false||document.querySelector('dialog[open]'))return;
   due=Date.now()+tenMinutes;
   void current.load({background:true});
  };
  const timer=setInterval(refresh,tenMinutes);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('online',refresh);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('online',refresh);};
 },[role,tab,timedRefresh,lastUpdated]);
 const now=useBookingClock(),currentDay=taipeiDate(new Date(now)),previousDay=useRef(currentDay);
 // An approval changes both the personal roster and the shared monthly calendar.
 useLiveRefresh(()=>load({background:true}),{enabled:staffPage&&!!role,scopes:['schedule'],paused:busy||!!modal});
 const liveUpdate=useLiveRefresh(()=>{
  const current=refreshRef.current;
  return current.timedRefresh?current.verifyAccess():current.load({background:true});
 },{audience:'operations',enabled:!!role,scopes:timedRefresh?['team']:[],paused:!timedRefresh&&(busy||!!modal),protectEditing:!timedRefresh});
 useEffect(()=>{if(previousDay.current!==currentDay){previousDay.current=currentDay;if(!timedRefresh)liveUpdate.invalidate();}},[currentDay,timedRefresh,liveUpdate.invalidate]);
 useEffect(()=>{mainNavRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({behavior:'smooth',block:'nearest',inline:'center'});},[tab,role]);
 function accessDenied(){loadSequence.current++;setData(null);setCatalog(null);setModal(null);setNotice('');setNavigationContext(null);setAccess({role:null});setError('權限已變更，請重新登入確認。');}
 async function saved({bookingDate}={}){
  setModal(null);setNotice('已儲存');
  if(bookingDate&&(bookingDate<from||bookingDate>to)){setRange(sevenDayRange(bookingDate));setNotice('已儲存，已切換至預約日期所在的七天。');return;}
  await load();
 }
 if(sessionError)return <div className="ops"><main className="login card"><h1>暫時無法確認登入</h1><p role="alert" className="alert">{errorText(sessionError)}</p><p className="muted">請確認網路後重試。尚未修改您的登入或任何營運資料。</p><div className="actions"><button onClick={retrySession}>重新確認帳號</button><a className="button" href={publicWebsiteUrl('/')}>查看官網</a></div></main></div>;
 if(session===undefined)return <div className="ops"><Empty>正在確認帳號…</Empty></div>;
 if(!session)return <Login/>;
 if(!access)return <div className="ops"><main className="login card"><h1>{accessChecking?'正在確認權限…':isInvalidSession(accessFailure)?'請重新登入':'暫時無法載入後台'}</h1>{accessFailure&&<p className="alert" role="alert">{errorText(accessFailure)}</p>}{!accessChecking&&<p className="muted">{isInvalidSession(accessFailure)?'目前瀏覽器保存的登入狀態無法通過驗證。重新登入後會再次核對門店權限。':'請確認網路後重新載入，系統會保留登入狀態。'}</p>}<div className="actions"><button disabled={accessChecking} onClick={()=>setAccessRetry(value=>value+1)}>{accessChecking?'確認中…':'重新載入權限'}</button><button onClick={()=>supabase.auth.signOut({scope:'local'})}>{isInvalidSession(accessFailure)?'重新登入':'登出'}</button><a className="button" href={publicWebsiteUrl('/')}>查看官網</a></div></main></div>;
 if(!role)return <div className="ops"><div className="login card"><h1>尚未開通管理權限</h1><p>此帳號尚未加入門店團隊，請由店主配置權限。</p><a href={publicWebsiteUrl('/#member')}>前往會員中心</a><div className="actions"><button onClick={()=>supabase.auth.signOut()}>登出</button></div></div></div>;
 const allTabs=[['dashboard','dashboard.view'],['bookings','appointments.view'],['customers','customers.view'],['pos','pos.use'],['team','team.view'],['payroll','payroll.view'],['catalog','catalog.view'],['reviews','reviews.view'],['reports','reports.view'],['access','settings.manage'],['settings','settings.manage'],['self','self']];
 const tabs=allTabs.filter(([id,permission])=>permission==='self'?!!access.staff_id:role==='owner'||(['dashboard','bookings'].includes(id)&&has(permission)));
 const allowed=id=>tabs.some(([tabId])=>tabId===id);
 function navigateFromDashboard(id,context){
  if(!allowed(id))return;
  const today=activeData?.date||taipeiDate(),hint=typeof context==='string'?{from:context,to:context}:context;
  const suppliedRange=hint?.from&&hint?.to&&validRange(hint)?{from:hint.from,to:hint.to}:null;
  if(staffPage){
   if(id==='bookings')setRange(suppliedRange||{from:today,to:today});
   if(id==='self'&&hint?.section==='my-attendance'&&suppliedRange)setOwnRange(suppliedRange);
   setNavigationContext({...hint,workspaceModule:id});setNotice('');return;
  }
  if(suppliedRange)setRange(suppliedRange);
  else if(id==='bookings')setRange({from:today,to:today});
  else if(['payroll','self','reports'].includes(id))setRange(personalMonth());
  setNavigationContext(hint||null);setNotice('');setTab(id);
 }
 const feedback=<>{syncError&&<p className="alert" role="alert">{syncError}</p>}{error&&<p className="alert" role="alert">{error}</p>}</>;
 const syncToolbar=<div className="row sync-toolbar">
  <button disabled={busy||(rangedTabs.includes(tab)&&!validRange(range))} onClick={()=>load()}>{busy?'更新中…':'重新整理'}</button>
  <span className={`ops-live-status ${timedRefresh?'scheduled':liveUpdate.status}`} role="status">
   {timedRefresh?'每 10 分鐘更新':liveUpdate.status==='connected'?'資料變動時自動更新':liveUpdate.status==='connecting'?'即時連線中…':'即時連線中斷，恢復後會補齊資料。'}
   {!timedRefresh&&liveUpdate.pending?' · 有更新，編輯結束後套用':''}
  </span>
  {lastUpdated&&<span className="muted ops-last-updated">上次更新：{dateTime(lastUpdated)}（台灣時間）</span>}
  {notice&&<span className="success" role="status">{notice}</span>}
 </div>;
 const bookingsContext=!staffPage||navigationContext?.workspaceModule==='bookings'?navigationContext:null;
 const reviewsContext=!staffPage||navigationContext?.workspaceModule==='reviews'?navigationContext:null;
 const attendanceRange=validRange(ownRange)?ownRange:personalMonth();
 return <div className="ops"><main>
 <header className="ops-admin-header"><div className="ops-admin-brand"><span className="eyebrow">ROU SPA OPERATIONS</span><h1>柔療髮浴</h1><p className="ops-admin-identity"><span>{access.role_name||staffRoleNames[role]||role}</span><span>{role==='owner'?session.user.email:(access.username||'人員帳號')}</span></p></div>
  <div className="ops-admin-actions">
   {access.staff_id&&!staffPage&&<button className="primary" onClick={()=>navigateFromDashboard('self',{section:'my-attendance'})}>出勤打卡</button>}
   <a className="button" href={publicWebsiteUrl('/')}>查看網站</a><button onClick={()=>supabase.auth.signOut()}>登出</button>
  </div>
 </header>
 {staffPage?<div className="staff-workspace" aria-label="員工工作台">
  {access.staff_id?<><AttendanceEmployee from={attendanceRange.from} to={attendanceRange.to} compact/>
   <StaffSchedule data={activeData?.self?.value} onReload={load}/></>:<Empty>尚未綁定人員資料，請由店主在「人員與排班」設定帳號。</Empty>}
  {allowed('dashboard')&&<MonthlyOperationsCalendar today={currentDay} refreshToken={activeData} onNavigate={navigateFromDashboard}/>}
  {allowed('bookings')?<section id="staff-bookings" className="staff-workspace-section">
   <h2>預約與日程</h2><DatePanel range={range} setRange={setRange} tab="bookings" catalog={catalog}/>{syncToolbar}{feedback}
   {validRange(range)&&<StaffSectionData packet={activeData?.bookings}>{rows=>catalog&&<Bookings rows={rows} phoneVisible={access.role==='owner'} catalog={catalog} ownStaffId={access.own_bookings_only?access.staff_id:undefined} front={front} cashier={cashier} manager={manager} open={setModal} navigationContext={bookingsContext}/>}</StaffSectionData>}
  </section>:<>{syncToolbar}{feedback}</>}
  {access.staff_id&&<section id="staff-self" className="staff-workspace-section">
   <h2>我的薪資與績效</h2><DatePanel range={ownRange} setRange={setOwnRange} tab="self"/>
   {validRange(ownRange)&&<StaffSectionData packet={activeData?.self}>{details=><StaffSelf data={details} from={ownFrom} to={ownTo} showWorkday={false}/>}</StaffSectionData>}
  </section>}

  {allowed('dashboard')&&<section id="staff-dashboard" className="staff-workspace-section"><StaffSectionData packet={activeData?.dashboard}>{details=><DashboardOS staffPage userKey={session.user.id} data={details} onNavigate={navigateFromDashboard} allowed={allowed} onReload={load}/>}</StaffSectionData></section>}
 </div>:<>
  <nav ref={mainNavRef} className="os-main-nav" aria-label="後台主要功能">{tabs.map(([id])=><button key={id} className={tab===id?'active':''} aria-current={tab===id?'page':undefined} onClick={()=>{setNavigationContext(null);setTab(id);setNotice('');if(['self','payroll'].includes(id))setRange(personalMonth());}}>{moduleName(id)}</button>)}</nav>
  {rangedTabs.includes(tab)&&<DatePanel tab={tab} range={range} setRange={setRange} catalog={catalog}/>}
  {syncToolbar}{feedback}
 </>}
 {!staffPage&&activeData&&catalog&&<>
 {tab==='dashboard'&&<DashboardOS userKey={session.user.id} data={activeData} onNavigate={navigateFromDashboard} allowed={allowed} onReload={load}/>}
 {tab==='bookings'&&<Bookings rows={activeData} phoneVisible={access.role==='owner'} catalog={catalog} front={front} cashier={cashier} manager={manager} open={setModal} navigationContext={navigationContext}/>}
 {tab==='customers'&&<Customers rows={activeData} owner={has('customers.manage')} open={setModal}/>}
 {tab==='pos'&&<PosOS catalog={activeData.store} customers={activeData.customers} onReload={load}/>}
 {tab==='self'&&<><StaffSelf showReviews={role==='owner'} data={activeData} from={from} to={to} onReload={load}/><MonthlyOperationsCalendar today={taipeiDate()} refreshToken={activeData}/></>}
 {tab==='team'&&<TeamOS data={activeData} catalog={catalog} canManage={has('team.manage')} canAccounts={role==='owner'} onReload={load} navigationContext={navigationContext}/>}
 {tab==='payroll'&&<PayrollOS data={activeData} staff={activeData.staff} from={from} to={to} canManage={has('payroll.manage')} onReload={load} navigationContext={navigationContext} onNavigate={navigateFromDashboard}/>}
 {tab==='catalog'&&<CatalogOS data={activeData} canManage={has('catalog.manage')} onReload={load}/>}
 {tab==='reviews'&&<Reviews data={activeData} open={setModal} canManage={has('reviews.manage')} navigationContext={navigationContext}/>}
 {tab==='reports'&&<Reports data={activeData} open={setModal}/>}
 {tab==='access'&&<AccessOS data={activeData} onReload={load}/>}
 {tab==='settings'&&<SettingsOS catalog={catalog} data={activeData} onReload={load}/>}
 </>}
 {modal&&<Modal title={modal.title} onClose={()=>setModal(null)}>
 {modal.kind==='status'&&<ReasonAction modal={modal} saved={saved} action={(_id,reason)=>rpc('spa_set_status',{p_id:modal.row.id,p_status:modal.status,p_reason:reason})}/>}
 {modal.kind==='refund'&&<ReasonAction modal={modal} saved={saved} action={(id,reason)=>rpc('spa_refund',{p_request:id,p_appointment:modal.row.id,p_reason:reason})}/>}
 {modal.kind==='checkout'&&<Checkout row={modal.row} manager={manager} saved={saved}/>}
 {modal.kind==='new-booking'&&<NewBooking catalog={catalog} saved={saved}/>}
 {modal.kind==='reschedule'&&<Reschedule row={modal.row} catalog={catalog} saved={saved}/>}
 {modal.kind==='reassign'&&<ReassignStaff row={modal.row} catalog={catalog} saved={saved}/>}
 {modal.kind==='commission-flags'&&<CommissionFlags row={modal.row} saved={saved}/>}
 {modal.kind==='customer'&&<CustomerForm row={modal.row} manager={manager} saved={saved}/>}
 {modal.kind==='customer-delete'&&<CustomerDelete row={modal.row} saved={saved}/>}
 {modal.kind==='customer-restore'&&<MutationForm action={()=>rpc('spa_customer_restore',{p_customer:modal.row.id})} onSaved={saved} submit="恢復顧客檔案"><p>{modal.row.name} · {modal.row.phone}</p><p className="muted">恢復後會重新出現在目前顧客與會員清單。</p></MutationForm>}
 {modal.kind==='detail'&&<CustomerDetail row={modal.row} catalog={catalog} refresh={()=>load({background:true})}/>}
 {modal.kind==='staff-account'&&<StaffAccountForm row={modal.row} account={modal.account} saved={saved}/>}
 {modal.kind==='staff-archive'&&<StaffArchiveForm row={modal.row} saved={saved}/>}
 {modal.kind==='care'&&<CustomerCareSearch customer={modal.customer} query={modal.query}/>}
 {modal.kind==='employee-customer'&&<EmployeeCustomer row={modal.row}/>}
 {modal.kind==='staff'&&<StaffForm row={modal.row} catalog={catalog} saved={saved}/>}
 {modal.kind==='shift'&&<ShiftForm row={modal.row} saved={saved}/>}
 {modal.kind==='off'&&<TimeOffForm row={modal.row} saved={saved}/>}
 {modal.kind==='off-delete'&&<MutationForm action={()=>rpc('spa_time_off_delete',{p_id:modal.row.id})} onSaved={saved}><p>刪除休假：{modal.row.reason}</p></MutationForm>}
 {modal.kind==='review'&&<Moderate row={modal.row} kind="review" saved={saved}/>}
 {modal.kind==='feedback'&&<Moderate row={modal.row} kind="feedback" saved={saved}/>}
 {modal.kind==='expense'&&<ExpenseForm saved={saved}/>}
 {modal.kind==='settings'&&<SettingsForm row={catalog.settings} saved={saved}/>}
 {modal.kind==='service'&&<ServiceForm row={modal.row} saved={saved}/>}
  </Modal>}
 <OperationsNotifications userKey={session.user.id} enabled={allowed('dashboard')} allowed={allowed} onNavigate={navigateFromDashboard} onAccessDenied={accessDenied}/>
 <AskSteward userKey={session.user.id} accessKey={JSON.stringify([role,access.staff_id||null,[...permissions].sort()])} page={staffPage?(access.staff_id?'self':'dashboard'):tab} pageLabel={moduleName(tab)} range={staffPage&&access.staff_id?ownRange:range} disabled={!!modal} onAccessDenied={accessDenied}/>
 <footer className="ops-legal-footer"><a href={publicWebsiteUrl('/privacy/')}>隱私權說明</a><span aria-hidden="true">·</span><a href={publicWebsiteUrl('/support/')}>支援</a></footer>
 </main></div>;
}
function StaffSectionData({packet,children}){
 if(packet?.error)return <p className="alert" role="alert">{packet.error}</p>;
 return packet?<>{children(packet.value)}</>:<Empty>正在載入…</Empty>;
}

function DatePanel({range,setRange,tab,catalog}){
 const {from,to}=range,valid=validRange(range);
 return <div className="card date-panel">
  <div className="toolbar">
   <Field label="開始日期"><input required type="date" value={from} onChange={event=>{const next=event.target.value;setRange({from:next,to:next&&next>to?dateAfter(6,next):to});}}/></Field>
   <Field label="結束日期"><input required type="date" min={from} value={to} onChange={event=>setRange({...range,to:event.target.value})}/></Field>
   <div className="range-shortcuts">
    <button onClick={()=>{const today=taipeiDate();setRange({from:today,to:today});}}>今天</button>
    <button onClick={()=>setRange(sevenDayRange())}>未來 7 天</button>
    <button onClick={()=>{const today=taipeiDate();setRange({from:dateAfter(-6,today),to:today});}}>最近 7 天</button>
    {tab==='bookings'&&catalog&&<button onClick={()=>setRange({from:taipeiDate(),to:dateAfter(catalog.settings.booking_days)})}>全部可預約日期</button>}
    <button disabled={!valid} onClick={()=>setRange(shiftRange(range,-1))}>上一段</button>
    <button disabled={!valid} onClick={()=>setRange(shiftRange(range,1))}>下一段</button>
   </div>
  </div>
  {!valid?<p className="alert" role="alert">請選擇完整日期，結束日期不得早於開始日期，查詢範圍最多 367 天。</p>:tab!=='bookings'&&
   <p className="muted">目前顯示 {from} ～ {to}，共 {rangeDays(range)} 天。{tab==='self'?'按營業日期統計自己的服務和薪資。':tab==='payroll'?'依核准工時及已結帳紀錄試算。':'預約依營業日期統計，收支依入帳日期統計。'}</p>}
 </div>;
}

function Bookings({rows,phoneVisible=false,catalog,ownStaffId,front,cashier,manager,open,navigationContext}){
 const bookingStaff=ownStaffId?[catalog.staff.find(person=>person.id===ownStaffId)||{id:ownStaffId,name:rows.find(row=>row.staff_id===ownStaffId)?.therapist||'本人'}]:catalog.staff;
 const now=useBookingClock(rows.flatMap(row=>[row.starts_at,row.ends_at,row.blocked_until,row.change_before]));
 const [filter,setFilter]=useState('all'),[staff,setStaff]=useState('all'),[view,setView]=useState('list'),[search,setSearch]=useState('');
 const [contextEnabled,setContextEnabled]=useState(true);
 useEffect(()=>{setContextEnabled(true);},[navigationContext]);
 const query=search.trim();
 const openCare=customer=>open({kind:'care',title:'顧客服務紀錄',customer,query});
 const careButton=row=>ownStaffId&&row.customer_id&&!['cancelled','no_show'].includes(row.status)&&
  <button onClick={()=>openCare(row.customer_id)}>服務紀錄與備註</button>;
 const filtered=rows.filter(r=>(!contextEnabled||bookingMatchesContext(r,navigationContext))&&(filter==='all'||r.status===filter)&&(staff==='all'||r.staff_id===staff)&&`${r.customer_name} ${r.phone||''} ${r.reference}`.toLowerCase().includes(query.toLowerCase()));
 return <>{navigationContext&&contextEnabled&&<p className="muted" role="status">已帶入營運首頁篩選 · {filtered.length} 筆 <button onClick={()=>setContextEnabled(false)}>清除待辦篩選</button></p>}<MetricTiles label="所選日期預約指標" items={[['範圍內預約',rows.length],['範圍內待確認',rows.filter(r=>r.status==='pending').length],['超出容量待聯絡',rows.filter(r=>r.status==='pending'&&r.capacity_exceeded).length],...(front?[['範圍內待結帳',rows.filter(r=>r.status==='completed'&&!r.has_checkout).length]]:[])]}/><div className="toolbar">{front&&<button className="primary" onClick={()=>open({kind:'new-booking',title:'新增門店預約'})}>新增預約</button>}{ownStaffId?<form className="care-search" onSubmit={event=>{event.preventDefault();if(query)openCare();}}>
  <input type="search" aria-label="搜尋預約" placeholder="姓名或預約編號" maxLength={80} autoComplete="off" value={search} onChange={e=>setSearch(e.target.value)}/>
  <button type="submit" className="primary" disabled={!query}>搜尋</button>
  <small>輸入完整姓名或預約編號，按搜尋查看服務紀錄與備註，不限上方日期。</small>
 </form>:<input aria-label="搜尋預約" placeholder={phoneVisible?'姓名、手機或預約編號':'姓名或預約編號'} value={search} onChange={e=>setSearch(e.target.value)}/>} <select aria-label="預約狀態" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">全部狀態</option>{Object.entries(statusNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>{!ownStaffId&&<select aria-label="技師篩選" value={staff} onChange={e=>setStaff(e.target.value)}><option value="all">全部技師</option>{bookingStaff.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select>}<button onClick={()=>setView(view==='list'?'schedule':'list')}>{view==='list'?'查看排程':'查看列表'}</button>{front&&phoneVisible&&<button onClick={()=>exportCSV('預約.csv',filtered.map(r=>({編號:r.reference,顧客:r.customer_name,手機:r.phone,療程:r.service_name,原預約技師:r.original_therapist,實際服務技師:r.therapist,開始:dateTime(r.starts_at),結束:dateTime(r.ends_at),建議床位:r.suggested_bed??(Object.hasOwn(r,'suggested_bed')?'待協調':''),超出建議容量:r.capacity_exceeded?'是':'否',狀態:statusNames[r.status]})))}>匯出 CSV</button>}</div>
 {view==='schedule'?<div className="table-wrap"><table className="schedule"><thead><tr><th>技師</th><th>療程排程</th></tr></thead><tbody>{bookingStaff.map(s=><tr key={s.id}><th>{s.name}</th><td><div className="row">{filtered.filter(r=>r.staff_id===s.id).map(r=><div key={r.id} className={`card occupied ${isInactiveBooking(r,now)?'booking-inactive':''}`}><strong>{dateTime(r.starts_at)} → {dateTime(r.ends_at)}</strong>{Date.parse(r.blocked_until)>Date.parse(r.ends_at)&&<p className="muted">清潔提醒 {Math.round((Date.parse(r.blocked_until)-Date.parse(r.ends_at))/60000)} 分鐘（不佔時段）</p>}<p>{r.customer_name} · {r.service_name}</p>{careButton(r)}<BedSuggestion booking={r}/><span className="badge">{statusNames[r.status]}</span>{r.capacity_exceeded&&<p className="alert" role="alert">{r.capacity_current_count}／{r.capacity_limit} 位，請致電顧客協調</p>}</div>)}</div></td></tr>)}</tbody></table></div>:<>{!filtered.length&&<Empty>{rows.length?'目前篩選沒有符合的預約，請調整姓名、狀態或技師。':'所選日期範圍沒有預約，請調整上方日期或查看全部可預約日期。'}</Empty>}{filtered.map(r=><article className={`card ${isInactiveBooking(r,now)?'booking-inactive':''}`} data-booking-id={r.id} key={r.id} style={{marginTop:16}}><div className="row" style={{justifyContent:'space-between'}}><h3>{r.customer_name} <span className="badge">{statusNames[r.status]}</span></h3><span className="muted">{r.reference}</span></div><p>{dateTime(r.starts_at)} → {dateTime(r.ends_at)} · 實際技師：<strong>{r.therapist}</strong></p><BedSuggestion booking={r}/>{r.capacity_exceeded&&<p className="alert" role="alert">此時段同時 {r.capacity_current_count} 位，超出建議上限 {r.capacity_limit} 位。預約已保留，請先致電顧客協調，確認安排後再更新狀態。</p>}{Number(r.staff_change_count)>0&&<p className="staff-attribution"><span>原預約：{r.original_therapist}</span><span>目前計入：{r.therapist}</span>{r.last_reassignment_reason&&<small>更換原因：{r.last_reassignment_reason}</small>}</p>}<p>{r.service_name}{front&&<> · {money(Number(r.price_cents)+Number(r.tea_cents))}</>}{phoneVisible&&r.phone&&<> · {r.phone}</>}</p>{r.note&&<p className="muted">{r.note}</p>}{r.has_checkout&&<p className="badge">{r.checkout_refunded?'已全額退款':r.checkout?`已結帳 ${money(r.checkout.revenue_cents)} · 提成 ${money(r.checkout.commission_cents)}`:'已結帳'}</p>}
 <div className="actions">{careButton(r)}{(front?({pending:['confirmed','cancelled'],confirmed:['checked_in','cancelled','no_show'],checked_in:['completed']}[r.status]||[]):[]).map(status=><button key={status} onClick={()=>open({kind:'status',title:statusNames[status],row:r,status})}>{statusNames[status]}</button>)}{front&&['pending','confirmed'].includes(r.status)&&<button onClick={()=>open({kind:'reschedule',title:'預約改期／更換預約技師',row:r})}>改期</button>}{front&&['pending','confirmed','checked_in','in_service','completed'].includes(r.status)&&<button onClick={()=>open({kind:'reassign',title:'指定實際服務技師',row:r})}>指定實際技師</button>}{front&&cashier&&r.status==='completed'&&!r.has_checkout&&<button className="primary" onClick={()=>open({kind:'checkout',title:'療程結帳',row:r})}>收款／扣儲值金</button>}{manager&&['pending','confirmed','checked_in','in_service','completed'].includes(r.status)&&(r.self_sourced_client||catalog.staff.find(s=>s.id===r.staff_id)?.employment_type_code==='contractor')&&<button onClick={()=>open({kind:'commission-flags',title:'承攬自帶客認定',row:r})}>{r.self_sourced_client?'自帶客・更正':'認定自帶客'}</button>}{manager&&r.has_checkout&&!r.checkout_refunded&&r.checkout&&<button className="danger" onClick={()=>open({kind:'refund',title:'全額退款並恢復儲值金',row:r,required:true})}>全額退款</button>}</div>
 {front&&r.manage_token&&<PrivateLink path={`manage/${r.manage_token}`} label="顧客預約連結"/>}{front&&r.review_token&&r.status==='completed'&&<PrivateLink path={`review/${r.review_token}`} label="顧客評價連結"/>}
 </article>)}</>}
 </>;
}
function NewBooking({catalog,saved}){
 const [service,setService]=useState(catalog.services[0]?.id||''),[staff,setStaff]=useState(''),[date,setDate]=useState(taipeiDate),[start,setStart]=useState(''),[slots,setSlots]=useState([]),[name,setName]=useState(''),[phone,setPhone]=useState(''),[note,setNote]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let live=true;setStart('');setSlots([]);setError('');rpc('spa_availability',{p_service:service,p_date:date,p_staff:staff||null}).then(s=>{if(live)setSlots(s);}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[date,staff,service]);
 return <MutationForm action={id=>rpc('spa_create_booking',{p_request:id,p_service:service,p_date:date,p_start:start,p_staff:staff||null,p_name:name,p_phone:phone,p_tea:0,p_note:note})} onSaved={()=>saved({bookingDate:date})}><div className="form-grid"><Field label="顧客姓名"><input required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></Field><Field label="手機"><input required type="tel" value={phone} onChange={e=>setPhone(e.target.value)}/></Field><Field label="療程"><select value={service} onChange={e=>{setService(e.target.value);setStaff('');}}>{catalog.services.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="技師"><select value={staff} onChange={e=>setStaff(e.target.value)}><option value="">自動安排</option>{catalog.staff.filter(s=>isTechnician(s)&&catalog.skills.some(sk=>sk.staff_id===s.id&&sk.service_id===service)).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="日期"><input required type="date" value={date} min={taipeiDate()} onChange={e=>setDate(e.target.value)}/></Field><Field label="可用時段"><select required value={start} onChange={e=>setStart(e.target.value)}><option value="">請選擇</option>{slots.filter(s=>s.available).map(s=><option key={s.starts_at} value={s.starts_at}>{s.time_label}</option>)}</select></Field><Field wide label="備註"><textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></Field></div>{error&&<p className="alert">{error}</p>}<p className="muted">依門店確認規則建立，可在預約列表確認。手機相同會連結既有會員。</p></MutationForm>;
}
function ReasonAction({modal,saved,action}){
 const [reason,setReason]=useState(''); const required=modal.required||['cancelled','no_show'].includes(modal.status);
 return <MutationForm action={id=>action(id,reason)} onSaved={saved}><p>{modal.row.reference} · {modal.row.customer_name}</p><Field label={required?'原因（必填）':'備註'}><textarea maxLength={1000} required={required} value={reason} onChange={e=>setReason(e.target.value)}/></Field></MutationForm>;
}
function Checkout({row,manager,saved}){
 const [detail,setDetail]=useState(null),[coupons,setCoupons]=useState([]),[coupon,setCoupon]=useState(''),[error,setError]=useState(''),[discount,setDiscount]=useState('0'),[wallet,setWallet]=useState('0'),[pkg,setPkg]=useState(''),[tip,setTip]=useState('0'),[method,setMethod]=useState('cash');
 useEffect(()=>{let live=true;Promise.all([rpc('spa_customer_detail',{p_customer:row.customer_id}),rpc('spa_customer_coupons_admin',{p_customer:row.customer_id})]).then(([next,rewards])=>{if(live){setDetail(next);setCoupons(rewards);}}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[row.customer_id]);
 const balance=detail?.wallet.reduce((n,w)=>n+Number(w.amount_cents),0)||0,availableCoupons=coupons.filter(item=>item.appointment_id!==row.id);
 const packages=detail?.packages.filter(p=>p.service_id===row.service_id&&p.remaining>0&&new Date(p.expires_at)>new Date())||[];
 const gross=Number(row.price_cents)+Number(row.tea_cents);
 const reward=availableCoupons.find(item=>item.id===coupon),couponDiscount=pkg?0:Number(reward?.amount_cents||0);
 const parseAmount=value=>{try{return cents(value||0);}catch{return null;}};
 const discountCents=pkg?0:parseAmount(discount),walletCents=parseAmount(wallet),tipCents=parseAmount(tip);
 const baseDue=pkg?Number(row.tea_cents):gross,afterDiscount=discountCents==null?null:baseDue-discountCents-couponDiscount;
 const payable=afterDiscount==null||walletCents==null||tipCents==null?null:afterDiscount-walletCents+tipCents;
 const amountInvalid=[discountCents,walletCents,tipCents].some(value=>value==null||value<0)||afterDiscount==null||afterDiscount<0||walletCents>balance||walletCents>afterDiscount;
 const requestKey=JSON.stringify({id:row.id,discount,wallet,pkg,tip,method,coupon});
 return <MutationForm requestKey={requestKey} disabled={!detail||!!error||amountInvalid} action={id=>rpc('spa_checkout_with_coupon',{p_request:id,p_appointment:row.id,p_discount:discountCents,p_wallet:walletCents,p_package:pkg||null,p_tip:tipCents,p_method:method,p_coupon:pkg?null:(coupon||null)})} onSaved={saved} submit="確認已收款並結帳">
  <p>{row.customer_name} · {row.service_name} · 原價 {money(gross)}</p><p>可用儲值 {money(balance)}</p>{error&&<p className="alert">{error}</p>}
  <div className="form-grid"><Field label="使用療程套票"><select value={pkg} onChange={e=>{setPkg(e.target.value);setDiscount('0');setCoupon('');}}><option value="">不使用</option>{packages.map(p=><option value={p.id} key={p.id}>{p.name} · 剩 {p.remaining} 次</option>)}</select></Field><Field label="折扣金額 NT$（主管權限）"><input type="number" min="0" step="0.01" disabled={!manager||!!pkg} value={discount} onChange={e=>setDiscount(e.target.value)}/></Field><Field label="會員優惠券"><select disabled={!!pkg} value={coupon} onChange={e=>setCoupon(e.target.value)}><option value="">不使用</option>{availableCoupons.map(item=><option key={item.id} value={item.id}>{item.code} · {money(item.amount_cents)}</option>)}</select></Field><Field label="使用儲值 NT$"><input type="number" min="0" step="0.01" max={Math.min(balance,Math.max(0,afterDiscount??0))/100} value={wallet} onChange={e=>setWallet(e.target.value)}/></Field><Field label="另收小費 NT$"><input type="number" min="0" step="0.01" value={tip} onChange={e=>setTip(e.target.value)}/></Field><Field label="剩餘款項支付方式"><Method value={method} onChange={setMethod}/></Field></div>
  <div className="pos-receivable"><p><span>療程／茶飲原額</span><strong>{money(baseDue)}</strong></p><p><span>折扣與優惠券</span><strong>− {money((discountCents??0)+couponDiscount)}</strong></p><p><span>儲值折抵</span><strong>− {money(walletCents??0)}</strong></p><p><span>另收小費</span><strong>＋ {money(tipCents??0)}</strong></p><p className="metric"><span>本次現場應收</span><strong>{money(Math.max(0,payable??0))}</strong></p></div>
  {amountInvalid&&<p className="alert" role="alert">折扣、優惠券與儲值不可超過本次應付；儲值也不可超過會員可用餘額。請核對金額後再結帳。</p>}
  <p className="muted">請先核對現金、刷卡或轉帳入帳。評價券供之後消費使用，每單限一張且不與套票同用；退款會恢復原券有效期限。同一療程只允許一次結帳。</p>
 </MutationForm>;
}
function Reschedule({row,catalog,saved}){
 const [date,setDate]=useState(row.business_date),[staff,setStaff]=useState(row.staff_id),[start,setStart]=useState(''),[slots,setSlots]=useState([]),[reason,setReason]=useState(''),[error,setError]=useState('');
 useEffect(()=>{setStart('');setSlots([]);setError('');let live=true;rpc('spa_reschedule_availability',{p_id:row.id,p_date:date,p_staff:staff||null}).then(s=>{if(live)setSlots(s);}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[row.id,date,staff]);
 return <MutationForm action={()=>rpc('spa_reschedule',{p_id:row.id,p_date:date,p_start:start,p_staff:staff||null,p_reason:reason})} onSaved={()=>saved({bookingDate:date})}><div className="form-grid"><Field label="日期"><input type="date" required value={date} min={taipeiDate()} onChange={e=>setDate(e.target.value)}/></Field><Field label="技師"><select value={staff} onChange={e=>setStaff(e.target.value)}><option value="">自動安排</option>{catalog.staff.filter(s=>isTechnician(s)&&catalog.skills.some(sk=>sk.staff_id===s.id&&sk.service_id===row.service_id&&sk.enabled!==false)).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="可用時段"><select required value={start} onChange={e=>setStart(e.target.value)}><option value="">請選擇</option>{slots.filter(s=>s.available).map(s=><option key={s.starts_at} value={s.starts_at}>{s.time_label}</option>)}</select></Field><Field label="改期原因"><input required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></Field></div>{error&&<p className="alert">{error}</p>}<p className="muted">保留原價與療程長度。開始時間須在營業和技師班表內，療程可延後結束。清潔緩衝只作提醒。儲存時會再檢查休假和預約衝突，超出建議容量時需電話協調。</p></MutationForm>;
}
function ReassignStaff({row,catalog,saved}){
 const candidates=catalog.staff.filter(s=>isTechnician(s)&&s.id!==row.staff_id&&catalog.skills.some(sk=>sk.staff_id===s.id&&sk.service_id===row.service_id&&sk.enabled!==false));
 const [staff,setStaff]=useState(candidates[0]?.id||''),[reason,setReason]=useState('');
 return <MutationForm action={()=>rpc('spa_appointment_reassign',{p_appointment:row.id,p_staff:staff,p_reason:reason})} onSaved={saved} submit="確認實際服務技師"><p>{row.reference} · {row.customer_name} · {row.service_name}</p><p>療程時間 {dateTime(row.starts_at)} → {dateTime(row.ends_at)}</p><p>目前計入：<strong>{row.therapist}</strong>{Number(row.staff_change_count)>0&&<>（原預約：{row.original_therapist}）</>}</p><div className="form-grid"><Field label="實際服務技師"><select required value={staff} onChange={e=>setStaff(e.target.value)}><option value="">請選擇</option>{candidates.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field wide label="更換原因"><textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)} placeholder="例如：門店換手、暫時調班、歷史資料更正"/></Field></div><p className="muted">儲存後，完成堂數、服務收入、提成及顧客評價會全部計入實際技師；原預約技師與每次更換仍保留在稽核紀錄。未完成療程以原預約開始時間核對班表，可跨過下班時間。清潔緩衝不擋單，療程不可與休假或其他療程重疊。</p>{!candidates.length&&<p className="alert">目前沒有另一位可以提供此療程資格且可接單的技師。</p>}</MutationForm>;
}
function CommissionFlags({row,saved}){
 const [selfSourced,setSelfSourced]=useState(!!row.self_sourced_client),[reason,setReason]=useState('');
 return <MutationForm action={()=>rpc('spa_appointment_commission_flags',{p_id:row.id,p_self_sourced:selfSourced,p_reason:reason})} onSaved={saved} submit="儲存自帶客認定"><p>{row.reference} · 實際技師 {row.therapist}</p><Field label="承攬技師自帶客"><label><input type="checkbox" checked={selfSourced} onChange={e=>setSelfSourced(e.target.checked)}/>由店主確認為這位實際承攬技師帶來的客人</label></Field><Field label="認定／更正原因"><textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></Field><p className="muted">僅實際承攬技師可使用自帶客比例；客人指定技師不等於自帶客。該堂自帶比例取代普通服務抽成與指定加成。更換實際技師會清除此認定，須重新核對；已結算月份須先重開。</p></MutationForm>;
}
function Customers({rows,owner,open}){
 const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[type,setType]=useState('all'),[archived,setArchived]=useState(false);
 const submitted=search.trim()===query&&!!query;
 const normalized=query.normalize('NFKC').toLocaleLowerCase();
 const phone=value=>String(value||'').normalize('NFKC').replace(/^\+?886/,'0').replace(/\D/g,'');
 const searchedPhone=/^\+?[\d ()-]+$/.test(normalized)?phone(normalized):'';
 const selected=submitted?rows.filter(row=>(archived||!row.archived_at)&&(type==='all'||row.customer_type===type)&&(
  searchedPhone?phone(row.phone).includes(searchedPhone):row.name.normalize('NFKC').toLocaleLowerCase().includes(normalized)
 )):[];
 const exportResults=()=>exportCSV('顧客會員.csv',selected.map(row=>({姓名:row.name,手機:row.phone,類型:row.customer_type==='member'?'會員':'消費客人',等級:row.tier,儲值餘額:Number(row.balance_cents)/100,完成次數:row.visits,狀態:row.archived_at?'已封存':'使用中',最近到店:row.last_visit?dateTime(row.last_visit):''})));
 return <>
  <form className="card toolbar customer-search" onSubmit={event=>{event.preventDefault();setQuery(search.trim());}}>
   <input type="search" aria-label="搜尋顧客" value={search} onChange={event=>setSearch(event.target.value)} placeholder="輸入顧客姓名或手機"/>
   <button className="primary" type="submit" disabled={!search.trim()}>查詢</button>
   <select aria-label="顧客類型" value={type} onChange={event=>setType(event.target.value)}><option value="all">全部類型</option><option value="guest">消費客人</option><option value="member">會員</option></select>
   <label className="auto-refresh"><input type="checkbox" checked={archived} onChange={event=>setArchived(event.target.checked)}/>顯示已封存</label>
   {owner&&<><button type="button" onClick={()=>open({kind:'customer',title:'新增顧客／會員',row:null})}>新增顧客／會員</button>{submitted&&<button type="button" disabled={!selected.length} onClick={exportResults}>匯出 CSV</button>}</>}
  </form>
  {submitted&&(selected.length?<div className="table-wrap"><table><thead><tr><th>顧客</th><th>手機</th><th>類型</th><th>等級</th><th>儲值餘額</th><th>已完成療程</th><th>操作</th></tr></thead><tbody>{selected.map(row=><tr key={row.id} className={row.archived_at?'booking-inactive':''}>
   <td>{row.name}{row.archived_at&&<small className="table-sub">已封存</small>}</td><td>{row.phone}</td><td><span className="badge">{row.customer_type==='member'?'會員':'消費客人'}</span></td><td>{row.customer_type==='member'?row.tier:'—'}</td><td>{money(row.balance_cents)}</td><td>{row.visits}</td>
   <td><div className="row">
    <button onClick={()=>open({kind:owner?'detail':'employee-customer',title:`${row.name} · 顧客帳戶`,row})}>{owner?'帳戶／套票':'查看顧客'}</button>
    {owner&&!row.archived_at&&<><button onClick={()=>open({kind:'customer',title:'修改顧客資料',row})}>編輯</button><button className="danger" onClick={()=>open({kind:'customer-delete',title:'刪除／封存顧客',row})}>刪除</button></>}
    {owner&&row.archived_at&&<button onClick={()=>open({kind:'customer-restore',title:'恢復顧客檔案',row})}>恢復</button>}
   </div></td></tr>)}</tbody></table></div>:<Empty>找不到符合姓名或手機的顧客。</Empty>)}
 </>;
}
function CustomerForm({row,manager,saved}){
 const [form,setForm]=useState(row||{name:'',phone:'',email:'',tier:'一般會員',notes:'',auth_user_id:'',customer_type:'guest'});const set=(key,value)=>setForm({...form,[key]:value});
 return <MutationForm action={()=>rpc('spa_customer_save_v2',{p_id:row?.id||null,p_name:form.name,p_phone:form.phone,p_email:form.email,p_tier:form.tier,p_notes:form.notes,p_customer_type:form.customer_type||'guest',p_user:manager?(form.auth_user_id||null):null})} onSaved={saved}><div className="form-grid"><Field label="姓名"><input required maxLength={80} value={form.name||''} onChange={e=>set('name',e.target.value)}/></Field><Field label="手機"><input required type="tel" maxLength={80} value={form.phone||''} onChange={e=>set('phone',e.target.value)}/></Field><Field label="顧客類型"><select value={form.customer_type||'guest'} onChange={e=>set('customer_type',e.target.value)}><option value="guest">消費客人</option><option value="member">會員</option></select></Field><Field label="會員等級"><input disabled={(form.customer_type||'guest')!=='member'} maxLength={80} value={form.tier||''} onChange={e=>set('tier',e.target.value)}/></Field><Field label="電子郵件"><input type="email" maxLength={254} value={form.email||''} onChange={e=>set('email',e.target.value)}/></Field>{manager&&<Field wide label="會員登入 User UUID（Supabase Authentication）"><input value={form.auth_user_id||''} onChange={e=>set('auth_user_id',e.target.value)}/></Field>}<Field wide label="內部服務偏好與備註"><textarea maxLength={4000} value={form.notes||''} onChange={e=>set('notes',e.target.value)}/></Field></div><p className="muted">首次預約、儲值或購買套票後會自動轉為會員。會員可用檔案中的完整姓名與手機登入會員中心，不需要綁定電子郵件。</p></MutationForm>;
}
function CustomerDelete({row,saved}){const [confirmation,setConfirmation]=useState('');return <MutationForm action={()=>rpc('spa_customer_delete',{p_customer:row.id,p_confirmation:confirmation})} onSaved={saved} submit="確認刪除／封存"><p>{row.name} · {row.phone}</p><p className="alert">沒有任何交易歷史的檔案會直接刪除；有預約、訂單、儲值或套票歷史的檔案會安全封存，帳務記錄不會消失。</p><Field label="輸入 DELETE 確認"><input required autoComplete="off" value={confirmation} onChange={e=>setConfirmation(e.target.value)} placeholder="DELETE"/></Field></MutationForm>}
function CustomerDetail({row,catalog,refresh}){
 const [mode,setMode]=useState('ledger'),[notice,setNotice]=useState('');
 const options=[['ledger','套票紀錄'],...(!row.archived_at?[['package','購買套票']]:[]),['history','歷史預約'],...(!row.archived_at&&row.status!=='inactive'?[['care','服務偏好與備註']]:[])];
 return <>
  <p>{row.phone} · {row.tier||'消費客人'}</p>
  <nav>{options.map(([id,label])=><button key={id} type="button" className={mode===id?'active':''} onClick={()=>{setMode(id);setNotice('');}}>{label}</button>)}</nav>
  {notice&&<p className="success" role="status">{notice}</p>}
  {mode==='ledger'&&<PackageLedger customer={row.id} archived={!!row.archived_at}/>}
  {mode==='package'&&<PackageSale customer={row.id} catalog={catalog} saved={()=>{setMode('ledger');setNotice('套票已購買，已記錄本次收款。');return refresh();}}/>}
  {mode==='history'&&<CustomerHistory customer={row.id}/>}
  {mode==='care'&&<CustomerCare customer={row.id}/>}
 </>;
}
function CustomerHistory({customer}){
 const [detail,setDetail]=useState(null),[error,setError]=useState('');
 useEffect(()=>{let live=true;rpc('spa_customer_detail',{p_customer:customer}).then(next=>{if(live)setDetail(next);}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[customer]);
 if(error)return <p role="alert" className="alert">{error}</p>;
 if(!detail)return <Empty>載入中…</Empty>;
 return <>
  <h3>歷史預約</h3>
  {detail.appointments.length===0&&<Empty/>}
  {detail.appointments.map(a=><p key={a.id} className="customer-history-entry">
   <span>{dateTime(a.starts_at)} · {a.service_name}</span>
   <span>{statusNames[a.status]??a.status}{a.status==='completed'&&<> · <strong>服務技師：{a.therapist?.trim()||'未記錄'}</strong></>}</span>
  </p>)}
  {detail.wallet.length>0&&<details><summary>既有儲值紀錄</summary>{detail.wallet.map(w=><p key={w.id}>{dateTime(w.created_at)} · {money(w.amount_cents)} · {w.note}</p>)}</details>}
 </>;
}
function ExpenseForm({saved}){
 const [amount,setAmount]=useState(''),[method,setMethod]=useState('cash'),[note,setNote]=useState('');
 return <MutationForm action={id=>rpc('spa_expense',{p_request:id,p_cents:cents(amount),p_method:method,p_note:note})} onSaved={saved}>
  <div className="form-grid"><Field label="金額 NT$"><input type="number" step="0.01" min="0.01" required value={amount} onChange={e=>setAmount(e.target.value)}/></Field>
  <Field label="付款方式"><Method value={method} onChange={setMethod}/></Field>
  <Field wide label="支出項目／憑證編號"><input required maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></Field></div>
 </MutationForm>;
}
function PackageSale({customer,catalog,saved}){
 const [name,setName]=useState(''),[service,setService]=useState(catalog.services[0]?.id||''),[sessions,setSessions]=useState(5),[amount,setAmount]=useState(''),[expires,setExpires]=useState(''),[method,setMethod]=useState('cash');
 const [sellers,setSellers]=useState(null),[seller,setSeller]=useState(''),[sellerError,setSellerError]=useState('');
 useEffect(()=>{let live=true;rpc('spa_package_sellers').then(value=>{if(live)setSellers(value);}).catch(error=>{if(live)setSellerError(errorText(error));});return()=>{live=false;};},[]);
 return <MutationForm submit="確認購買套票" disabled={!sellers||!service} action={id=>rpc('spa_package_sell_v2',{p_request:id,p_customer:customer,p_service:service,p_name:name,p_sessions:Number(sessions),p_cents:cents(amount),p_expires:`${expires}T23:59:59+08:00`,p_method:method,p_seller:seller||null})} onSaved={saved}>
  {sellerError&&<p className="alert" role="alert">{sellerError}</p>}<div className="form-grid"><Field label="銷售人員"><select required={sellers?.required} value={seller} onChange={event=>setSeller(event.target.value)}><option value="">{sellers?'選擇實際銷售人員':'載入人員…'}</option>{sellers?.staff.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}</select></Field><Field label="套票名稱"><input required value={name} onChange={e=>setName(e.target.value)}/></Field><Field label="適用療程"><select value={service} onChange={e=>setService(e.target.value)}>{catalog.services.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="療程總堂數（含贈送）"><input required type="number" min="1" max="200" value={sessions} onChange={e=>setSessions(e.target.value)}/></Field><Field label="實收金額 NT$"><input required type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></Field><Field label="有效期限（台灣日期）"><input required type="date" min={taipeiDate()} value={expires} onChange={e=>setExpires(e.target.value)}/></Field><Field label="收款方式"><Method value={method} onChange={setMethod}/></Field></div></MutationForm>;
}
function Team({data,catalog,manager,open}){
 const [archived,setArchived]=useState(false);
 const rows=data.staff.filter(s=>!!s.archived_at===archived);
 return <><div className="toolbar"><button className="primary" onClick={()=>open({kind:'staff',title:'新增人員',row:null})}>新增人員</button><button onClick={()=>setArchived(!archived)}>{archived?'查看在職人員':'查看已封存人員'}</button></div>
 <p className="muted">人員資料、職稱與薪酬集中管理。所有非店主帳號僅可查看日程、會員與自己的資料。封存人員保留歷史，不會刪除療程或評價。</p>
 {!rows.length&&<Empty/>}<div className="grid">{rows.map(s=>{const account=data.roles.find(r=>r.staff_id===s.id);return <article className="card" key={s.id}><h3>{s.name} · {s.title}</h3><p>{s.specialty}</p><p className="muted">{s.bio}</p><p>{s.archived_at?'已封存':s.active?'可接單':'不接單'} · {payLabel(s)} · 提成 {(s.commission_bps/100).toFixed(2)}%</p><p>登入：{account?`${account.username || (account.role==='owner'?account.email:'使用電子郵件登入')} · ${account.role==='owner'?'店主':staffRoleNames[account.role]} · ${account.active?'啟用':'停用'}`:'尚未建立'}</p><p>可服務：{catalog.services.filter(v=>catalog.skills.some(sk=>sk.staff_id===s.id&&sk.service_id===v.id)).map(v=>v.name).join('、')||'無'}</p>
 <div className="muted">{data.shifts.filter(sh=>sh.staff_id===s.id).map(sh=><p key={sh.id}>週{'日一二三四五六'[sh.weekday]}：{minuteLabel(sh.start_minute)}–{minuteLabel(sh.end_minute)}</p>)}</div>
 <div className="actions">{!s.archived_at&&<><button onClick={()=>open({kind:'staff',title:'人員資料、職稱與薪酬',row:s})}>編輯資料</button>{account?.role!=='owner'&&<button onClick={()=>open({kind:'staff-account',title:account?'登入帳號與密碼':'建立登入帳號',row:s,account})}>{account?'帳號／密碼':'建立登入帳號'}</button>}<button onClick={()=>open({kind:'shift',title:'設定每週排班',row:s})}>排班</button><button onClick={()=>open({kind:'off',title:'休假／不可預約時段',row:s})}>新增休假</button></>}{account?.role!=='owner'&&<button className={s.archived_at?'':'danger'} onClick={()=>open({kind:'staff-archive',title:s.archived_at?'恢復人員':'封存人員並停用登入',row:s})}>{s.archived_at?'恢復人員':'封存人員'}</button>}</div></article>;})}</div>
 <h2>休假與封鎖時段</h2>{!data.time_off.length&&<Empty/>}{data.time_off.map(t=><div className="card" key={t.id}><p>{data.staff.find(s=>s.id===t.staff_id)?.name} · {dateTime(t.starts_at)}–{dateTime(t.ends_at)}</p><p>{t.reason}</p><button onClick={()=>open({kind:'off-delete',title:'刪除休假',row:t})}>刪除休假</button></div>)}<p className="muted">完整人員績效在「經營與收支」。薪酬設定不代表已支付薪資，實際發薪請記錄支出；提成按結帳快照估算。</p></>;
}
function minuteLabel(n){return `${n>=1440?'翌日 ':''}${String(Math.floor(n/60)%24).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;}
function StaffForm({row,catalog,saved}){
 const [f,setF]=useState(row||{name:'',name_en:'',title:'調理師',specialty:'',bio:'',active:true,commission_bps:0,pay_basis:'monthly',base_pay_cents:null}),[services,setServices]=useState(row?catalog.skills.filter(s=>s.staff_id===row.id).map(s=>s.service_id):catalog.services.map(s=>s.id)),[salary,setSalary]=useState(row?.base_pay_cents==null?'':String(row.base_pay_cents/100));const set=(key,value)=>setF({...f,[key]:value});
 return <MutationForm action={()=>rpc('spa_staff_profile_save',{p_id:row?.id||null,p_name:f.name,p_name_en:f.name_en,p_title:f.title,p_specialty:f.specialty,p_bio:f.bio,p_commission:Number(f.commission_bps),p_active:f.active,p_services:services,p_pay_basis:f.pay_basis||'monthly',p_base_pay:salary===''?null:cents(salary)})} onSaved={saved}><div className="form-grid">{[['name','姓名'],['name_en','英文姓名'],['title','職稱'],['specialty','專長']].map(([key,label])=><Field key={key} label={label}><input required={key==='name'} maxLength={80} value={f[key]} onChange={e=>set(key,e.target.value)}/></Field>)}<Field label="薪酬計算方式"><select value={f.pay_basis||'monthly'} onChange={e=>set('pay_basis',e.target.value)}>{Object.entries(payBasisNames).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></Field><Field label="基本薪酬 NT$（留空為未設定）"><input type="number" min="0" step="0.01" value={salary} onChange={e=>setSalary(e.target.value)}/></Field><Field label="療程提成 %"><input type="number" min="0" max="100" step="0.01" value={Number(f.commission_bps)/100} onChange={e=>set('commission_bps',Math.round(Number(e.target.value)*100))}/></Field><Field label="接單狀態"><select value={String(f.active)} onChange={e=>set('active',e.target.value==='true')}><option value="true">可接單</option><option value="false">停用</option></select></Field><Field wide label="員工介紹"><textarea value={f.bio} maxLength={2000} onChange={e=>set('bio',e.target.value)}/></Field><Field wide label="可提供的療程"><div className="row">{catalog.services.map(s=><label className="row" key={s.id}><input type="checkbox" checked={services.includes(s.id)} onChange={e=>setServices(e.target.checked?[...services,s.id]:services.filter(id=>id!==s.id))}/>{s.name}</label>)}</div></Field></div><p className="muted">新員工儲存後，請設定每週排班才會出現在可預約時段。</p></MutationForm>;
}
function ShiftForm({row,saved}){
 const [day,setDay]=useState('1'),[start,setStart]=useState(600),[end,setEnd]=useState(1560);
 return <MutationForm action={()=>rpc('spa_shift_save',{p_staff:row.id,p_weekday:Number(day),p_start:Number(start),p_end:Number(end)})} onSaved={saved}><div className="form-grid"><Field label="星期"><select value={day} onChange={e=>setDay(e.target.value)}>{[0,1,2,3,4,5,6].map(d=><option key={d} value={d}>週{'日一二三四五六'[d]}</option>)}</select></Field><MinuteField label="開始" value={start} change={setStart}/><MinuteField label="結束（可選翌日）" value={end} change={setEnd}/></div><p className="muted">排班調整不會自動取消既有預約，請另行處理。</p></MutationForm>;
}
function MinuteField({label,value,change}) {return <Field label={label}><select value={value} onChange={e=>change(Number(e.target.value))}>{Array.from({length:97},(_,i)=>i*30).map(n=><option key={n} value={n}>{n===2880?'第三日 00:00':minuteLabel(n)}</option>)}</select></Field>;}
function TimeOffForm({row,saved}){
 const [start,setStart]=useState(''),[end,setEnd]=useState(''),[reason,setReason]=useState('');
 return <MutationForm action={()=>rpc('spa_time_off_save',{p_staff:row.id,p_start:`${start}:00+08:00`,p_end:`${end}:00+08:00`,p_reason:reason})} onSaved={saved}><div className="form-grid"><Field label="開始（台灣時間）"><input type="datetime-local" required value={start} onChange={e=>setStart(e.target.value)}/></Field><Field label="結束（台灣時間）"><input type="datetime-local" required value={end} onChange={e=>setEnd(e.target.value)}/></Field><Field wide label="原因"><input required value={reason} onChange={e=>setReason(e.target.value)}/></Field></div></MutationForm>;
}
function Reviews({data,open,canManage,navigationContext}){const [contextEnabled,setContextEnabled]=useState(true);useEffect(()=>{setContextEnabled(true);},[navigationContext]);const reviews=data.reviews.filter(r=>!contextEnabled||reviewMatchesContext(r,navigationContext));return <>{navigationContext&&contextEnabled&&<p className="muted" role="status">已帶入待辦評價篩選 · {reviews.length} 筆 <button onClick={()=>setContextEnabled(false)}>清除待辦篩選</button></p>}<h2>完成療程評價</h2>{!reviews.length&&<Empty/>}{reviews.map(r=><div className="card" key={r.id} style={{marginTop:14}}><h3>{'★'.repeat(r.rating)} · {r.therapist}</h3><p>{r.customer_name} · {r.reference} · {dateTime(r.created_at)} · {r.status}</p><p style={{whiteSpace:'pre-wrap'}}>{r.comment}</p>{r.reply&&<p>店家回覆：{r.reply}</p>}{canManage&&<button onClick={()=>open({kind:'review',title:'評價審核與回覆',row:r})}>處理評價</button>}</div>)}{canManage&&<><h2 style={{marginTop:32}}>匿名改善建議</h2>{!data.feedback.length&&<Empty/>}{data.feedback.map(f=><div className="card" key={f.id} style={{marginTop:14}}><p>{dateTime(f.created_at)} · {f.status}</p><p style={{whiteSpace:'pre-wrap'}}>{f.message}</p><button onClick={()=>open({kind:'feedback',title:'處理匿名建議',row:f})}>更新狀態</button></div>)}</>}</>;}
function Moderate({row,kind,saved}){
 const [status,setStatus]=useState(row.status),[reply,setReply]=useState(row.reply||'');const choices=kind==='review'?[['pending','待審核'],['published','公開'],['hidden','隱藏']]:[['unread','未讀'],['read','已讀'],['resolved','已處理']];
 return <MutationForm action={()=>rpc('spa_moderate',{p_kind:kind,p_id:row.id,p_status:status,p_reply:reply})} onSaved={saved}><p>{row.comment||row.message}</p><Field label="處理狀態"><select value={status} onChange={e=>setStatus(e.target.value)}>{choices.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></Field>{kind==='review'&&<Field label="店家公開回覆"><textarea maxLength={1000} value={reply} onChange={e=>setReply(e.target.value)}/></Field>}</MutationForm>;
}
function Reports({data,open}){
 return <><div className="grid">{[['營業收入',money(data.revenue_cents)],['預約服務收入',money(data.service_revenue_cents??data.revenue_cents)],['門店 POS 收入',money(data.pos_revenue_cents??0)],['實收款（含儲值／套票／小費）',money(data.cash_in_cents)],['實付款（支出／退款）',money(data.cash_out_cents)],['收支淨額',money(Number(data.cash_in_cents)-Number(data.cash_out_cents))],['費用支出',money(data.expenses_cents)],['目前未使用儲值',money(data.wallet_liability_cents)],['目前未兌換套票金額',money(data.package_liability_cents)],['完成／取消／未到',`${data.completed} / ${data.cancelled} / ${data.no_show}`]].map(([label,value])=><div className="card" key={label}><span className="muted">{label}</span><div className="metric">{value}</div></div>)}</div><p className="muted">員工績效只列目前有效在職人員，職稱來自人事主資料。預約服務在完成結帳後認列；POS 服務與商品在收款時認列。</p><div className="toolbar"><button className="primary" onClick={()=>open({kind:'expense',title:'記錄門店支出'})}>記錄支出</button><button onClick={()=>exportCSV('收支流水.csv',data.cash_entries.map(e=>({日期:dateTime(e.created_at),分類:e.category,方式:e.method,金額:Number(e.amount_cents)/100,備註:e.note})))}>匯出收支</button><button onClick={()=>exportCSV('員工績效.csv',data.staff.map(s=>({員工:s.name,職稱:s.job_title_name,完成:s.completed,分鐘:s.minutes,淨收入:Number(s.revenue_cents)/100,提成:Number(s.commission_cents)/100,評分:s.rating,評價數:s.reviews})))}>匯出績效</button></div><h2>每日收支</h2><div className="card spark">{data.daily.map(d=><div key={d.date}><span>{money(d.net_cents)}</span><i style={{height:Math.max(4,Math.abs(Number(d.net_cents))/Math.max(1,...data.daily.map(x=>Math.abs(Number(x.net_cents))))*100),background:Number(d.net_cents)<0?'#ba8274':undefined}}/><span>{d.date.slice(5)}</span></div>)}{!data.daily.length&&<Empty/>}</div><h2 style={{marginTop:24}}>有效在職人員績效</h2><div className="table-wrap"><table><thead><tr><th>員工／職稱</th><th>完成療程</th><th>服務分鐘</th><th>服務收入</th><th>提成估算</th><th>評分／評價數</th></tr></thead><tbody>{data.staff.map(s=><tr key={s.id}><td>{s.name}<small className="table-sub">{s.job_title_name}</small></td><td>{s.completed}</td><td>{s.minutes}</td><td>{money(s.revenue_cents)}</td><td>{money(s.commission_cents)}</td><td>{s.rating??'—'} / {s.reviews}</td></tr>)}</tbody></table></div><h2 style={{marginTop:24}}>完整收支流水</h2><div className="table-wrap"><table><thead><tr><th>時間</th><th>分類</th><th>支付方式</th><th>金額</th><th>備註</th></tr></thead><tbody>{data.cash_entries.map(e=><tr key={e.id}><td>{dateTime(e.created_at)}</td><td>{e.category}</td><td>{e.method}</td><td>{money(e.amount_cents)}</td><td>{e.note}</td></tr>)}</tbody></table></div><h2 style={{marginTop:24}}>操作紀錄（最近 200 筆）</h2><div className="table-wrap"><table><thead><tr><th>時間</th><th>操作</th><th>操作人</th><th>記錄</th></tr></thead><tbody>{data.audit.map(a=><tr key={a.id}><td>{dateTime(a.created_at)}</td><td>{a.action}</td><td>{a.actor||'顧客'}</td><td>{JSON.stringify(a.detail)}</td></tr>)}</tbody></table></div></>;
}
function Settings({catalog,data,owner,open}){return <><div className="card" style={{marginTop:20}}><h2>門店與預約規則</h2><p>Asia/Taipei · TWD · {minuteLabel(catalog.settings.opening_minute)}–{minuteLabel(catalog.settings.closing_minute)}</p><p>可預約 {catalog.settings.booking_days} 天 · 建議同時接客 {catalog.settings.simultaneous_capacity??4} 位 · {catalog.settings.auto_confirm?'自動確認':'店員審核後確認'} · 取消期限 {catalog.settings.cancellation_hours} 小時前</p><button onClick={()=>open({kind:'settings',title:'預約規則'})}>修改</button></div><h2 style={{marginTop:24}}>服務與價格</h2><div className="grid">{catalog.services.map(s=><div className="card" key={s.id}><h3>{s.name}</h3><p>{s.duration_minutes} 分鐘 · 清潔提醒 {s.buffer_minutes} 分鐘 · {money(s.price_cents)}</p><button onClick={()=>open({kind:'service',title:'修改療程',row:s})}>修改</button></div>)}</div><h2>舊預約遷移</h2><p className="muted">原始記錄完整保留；未能對應技師、療程或手機的資料需人工核對。</p>{(data.legacy||[]).map(r=><p key={r.source_id}>舊編號 {r.source_id} · {r.date} · {r.service} · {r.outcome==='imported'?'已匯入':`待核對：${r.reason}`}</p>)}{owner&&<div className="card"><h2>帳號權限</h2><p>請在「人員管理」的人員卡片設定登入帳號、密碼及權限。店主帳號保持不變。</p></div>}</>;}
function SettingsForm({row,saved}){
 const [f,setF]=useState(row);const set=(k,v)=>setF({...f,[k]:v});
 return <MutationForm action={()=>Promise.all([rpc('spa_settings_save',{p_open:Number(f.opening_minute),p_close:Number(f.closing_minute),p_days:Number(f.booking_days),p_auto:f.auto_confirm,p_cancel:Number(f.cancellation_hours)}),rpc('spa_booking_capacity_save',{p_capacity:Number(f.simultaneous_capacity??4)})])} onSaved={saved}><div className="form-grid"><MinuteField label="營業開始" value={f.opening_minute} change={v=>set('opening_minute',v)}/><MinuteField label="營業結束" value={f.closing_minute} change={v=>set('closing_minute',v)}/><Field label="可預約天數"><input required type="number" min="1" max="180" value={f.booking_days} onChange={e=>set('booking_days',e.target.value)}/></Field><Field label="時段建議接客上限（人）"><input required type="number" min="1" max="20" value={f.simultaneous_capacity??4} onChange={e=>set('simultaneous_capacity',e.target.value)}/></Field><Field label="取消提前小時"><input required type="number" min="0" value={f.cancellation_hours} onChange={e=>set('cancellation_hours',e.target.value)}/></Field><Field label="預約確認方式"><select value={String(f.auto_confirm)} onChange={e=>set('auto_confirm',e.target.value==='true')}><option value="false">店員審核</option><option value="true">自動確認</option></select></Field></div><p className="muted">容量為提醒門檻，不會阻止顧客送出；超過時保留預約並轉為待確認。</p></MutationForm>;
}
function ServiceForm({row,saved}){
 const [f,setF]=useState({...row,price:Number(row.price_cents)/100});const set=(k,v)=>setF({...f,[k]:v});
 return <MutationForm action={()=>rpc('spa_service_save',{p_id:row.id,p_name:f.name,p_name_en:f.name_en,p_minutes:Number(f.duration_minutes),p_buffer:Number(f.buffer_minutes),p_cents:cents(f.price),p_active:f.active})} onSaved={saved}><div className="form-grid">{[['name','療程名稱','text'],['name_en','英文名稱','text'],['duration_minutes','療程分鐘','number'],['buffer_minutes','清潔提醒（分鐘，不佔時段）','number'],['price','價格 NT$','number']].map(([k,l,t])=><Field key={k} label={l}><input required type={t} min="0" step={k==='price'?'0.01':'1'} value={f[k]} onChange={e=>set(k,e.target.value)}/></Field>)}</div><p className="muted">只影響新預約；已建立預約保留原本價格與時長。</p></MutationForm>;
}
