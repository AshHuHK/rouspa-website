import { useEffect, useRef, useState } from 'react';
import { supabase, rpc, errorText, money, dateTime } from './lib/spa.js';
import { Field, MutationForm, Empty, Modal, MetricTiles } from './OperationsShared.jsx';
import { ScheduleReminder } from './ScheduleReminders.jsx';
import { AttendanceEmployee } from './Attendance.jsx';
import PayrollSources from './PayrollSources.jsx';
import { confirmedStaffPassword } from './lib/staff-account.js';
import { useRosterSelection, RosterSelectionTools } from './RosterSelection.jsx';
import { shiftLabel, requestedShift, sameShift, scheduleDayChanged, reconcileStaffSchedule, applyStaffSchedule } from './lib/operations-drafts.js';

export const staffRoleNames = {owner:'店主',manager:'主管',receptionist:'櫃台',therapist:'技師'};
export const payBasisNames = {monthly:'月薪',hourly:'時薪',session:'每堂薪酬'};
export function payLabel(person) {
 return person.base_pay_cents == null ? '薪酬尚未設定' : `${payBasisNames[person.pay_basis]} ${money(person.base_pay_cents)}`;
}
async function accountAction(body) {
 const {data,error} = await supabase.functions.invoke('staff-accounts',{body});
 if (error) {
  let code = '';
  try { code = (await error.context?.json())?.error || ''; } catch {}
  throw new Error(code || 'ACCOUNT_SERVICE_UNAVAILABLE');
 }
 if (data?.error) throw new Error(data.error);
 return data;
}
export function StaffAccountForm({row,account,saved,roles=[]}) {
 const [mode,setMode] = useState(account?'access':'create'), [username,setUsername] = useState(account?.username || (row.phone||'').replace(/\D/g,'')), [password,setPassword] = useState(''), [passwordConfirm,setPasswordConfirm] = useState('');
 const [role,setRole] = useState(account?.role || 'therapist'), [active,setActive] = useState(account?.active ?? true);
 const choices=roles.filter(r=>r.code!=='owner'&&r.active).length?roles.filter(r=>r.code!=='owner'&&r.active):Object.entries(staffRoleNames).filter(([id])=>id!=='owner').map(([code,name])=>({code,name}));
 return <><p>{row.name} · {account?.username || '尚未建立登入帳號'}</p>
 {account && <nav>{[['access','角色與登入權限'],['password','重設密碼'],['username','修改登入帳號']].map(([id,label])=><button key={id} onClick={()=>{setMode(id);setPassword('');setPasswordConfirm('');}} className={mode===id?'active':''}>{label}</button>)}</nav>}
 <MutationForm key={mode} action={()=>accountAction({action:mode,staff_id:row.id,...(mode==='create'?{username,password:confirmedStaffPassword(password,passwordConfirm),role}:mode==='password'?{password:confirmedStaffPassword(password,passwordConfirm)}:mode==='username'?{username}:{role,active})})} onSaved={saved} submit={mode==='create'?'建立帳號':mode==='password'?'確認重設密碼':mode==='username'?'確認修改登入帳號':'儲存登入權限'}>
 <div className="form-grid">
 {['create','username'].includes(mode) && <Field wide label="登入帳號（電話號碼）"><input required autoComplete="off" inputMode="tel" minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,31}" value={username} onChange={e=>setUsername(e.target.value)}/></Field>}
 {['create','password'].includes(mode) && <Field wide label="設定密碼（6～7 位數字）"><input required type="password" autoComplete="new-password" inputMode="numeric" pattern="[0-9]{6,7}" minLength={6} maxLength={7} value={password} onChange={e=>setPassword(e.target.value)}/></Field>}
 {['create','password'].includes(mode) && <Field wide label="再次輸入密碼"><input required type="password" autoComplete="new-password" inputMode="numeric" pattern="[0-9]{6,7}" minLength={6} maxLength={7} value={passwordConfirm} onChange={e=>setPasswordConfirm(e.target.value)}/></Field>}
 {['create','access'].includes(mode) && <Field label="後台角色"><select value={role} onChange={e=>setRole(e.target.value)}>{choices.map(item=><option key={item.code} value={item.code}>{item.name}</option>)}</select></Field>}
 {mode==='access' && <Field label="後台登入"><select value={String(active)} onChange={e=>setActive(e.target.value==='true')}><option value="true">啟用</option><option value="false">停用</option></select></Field>}
 </div><p className="muted">角色權限由店主在「角色與權限」統一設定；職稱、薪酬與登入角色彼此獨立，店主帳號保持不變。</p>
 {mode==='password' && <p className="muted">密碼無法查看。重設後舊後台會話失效，請由門店把新密碼交給本人，再重新登入。</p>}
 {mode==='username' && <p className="muted">修改後請使用新使用者名稱登入。原密碼不變，舊後台會話失效。</p>}
 {mode==='create' && <p className="muted">預設使用員工電話號碼作為帳號，密碼可用 6～7 位數字。電話開頭的 0 會保留。</p>}
 </MutationForm></>;
}
export function StaffArchiveForm({row,saved}) {
 const [reason,setReason]=useState('');
 const archived=!!row.archived_at;
 return <MutationForm disabled={!reason.trim()} action={()=>accountAction({action:archived?'restore':'archive',staff_id:row.id,reason:reason.trim()})} onSaved={saved} submit={archived?'恢復人員資料':'確認封存並停用登入'}>
 <p><strong>{row.name}</strong>{row.phone&&` · ${row.phone}`}</p><p>{archived?'恢復原檔案與歷史紀錄，暫不恢復在職、接單或登入。若要重新任職，請在恢復後點選「辦理復職」。':'封存後停止接單並停用後台登入。歷史療程、薪酬設定、提成與評價保留。已有未結束預約時，請先處理預約。'}</p>
 <Field label="處理原因"><textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></Field></MutationForm>;
}
function scheduleCells(month){const [y,m]=month.split('-').map(Number),first=new Date(Date.UTC(y,m-1,1)),pad=(first.getUTCDay()+6)%7,last=new Date(Date.UTC(y,m,0)).getUTCDate(),out=Array(pad).fill(null);for(let day=1;day<=last;day++)out.push(`${month}-${String(day).padStart(2,'0')}`);while(out.length%7)out.push(null);return out;}
function ScheduleTime({label,value,onChange,disabled}){
 const minute=Number(value)||0,day=Math.floor(minute/1440),clock=String(Math.floor(minute%1440/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
 return <div className="schedule-time-control">
  <Field label={label}><input type="time" required step="60" disabled={disabled} value={clock} onChange={event=>{
   if(!event.target.value)return;
   const [hour,minute]=event.target.value.split(':').map(Number);
   onChange(day*1440+hour*60+minute);
  }}/></Field>
  <Field label={label+'日期'}><select disabled={disabled} value={day} onChange={event=>onChange(Number(event.target.value)*1440+minute%1440)}>
   <option value={0}>當日</option><option value={1}>翌日</option>{day===2&&<option value={2}>後日</option>}
  </select></Field>
 </div>;
}
const scheduleEditor = day => ({is_working:!!day?.is_working,start_minute:Number(day?.start_minute??600),end_minute:Number(day?.end_minute??1080)});
function EmployeeRosterCalendar({plan,draft,selected,onChange,disabled}){
 const month=plan.target_month.slice(0,7),dates=(plan.days||[]).map(day=>day.business_date);
 const selection=useRosterSelection({dates,month,selected,onChange,disabled,single:!plan.edit_open});
 const pending=new Set(plan.requests.filter(row=>row.status==='pending').map(row=>row.business_date));
 return <div>
  {plan.edit_open&&<RosterSelectionTools selection={selection} hintSuffix="先套用到所選日期，再按「完成修改並同步」提交整月。"/>}
  <div className="schedule-calendar-scroll" role="region" aria-label={`${plan.isCurrent?'本月':'下月'}班表`} tabIndex={0}>
   <div className="schedule-weekdays">{['一','二','三','四','五','六','日'].map(x=><span key={x}>週{x}</span>)}</div>
   <div className="schedule-month-grid">{scheduleCells(month).map((date,i)=>date?<button type="button" key={date} disabled={disabled||!draft[date]} aria-pressed={selected.includes(date)}
    aria-current={date===plan.today?'date':undefined}
    aria-label={`${date}，${draft[date]?.is_working?`上班 ${minutes(draft[date].start_minute)}至${minutes(draft[date].end_minute)}`:'休班'}，${draft[date]?.appointment_count||0} 筆預約${pending.has(date)?'，待審核':''}`}
    className={`${selected.includes(date)?'selected':''} ${draft[date]?.is_working?'working':'off'} ${draft[date]?.appointment_count?'booked':''}`} {...selection.dateHandlers(date)}>
    <strong>{Number(date.slice(-2))}</strong><small aria-hidden="true">{draft[date]?.is_working?<><span>{minutes(draft[date].start_minute)}</span><span>{minutes(draft[date].end_minute)}</span></>:'休班'}</small>{pending.has(date)&&<em className="shift-waiting">待審核</em>}{draft[date]?.appointment_count>0&&<em>{draft[date].appointment_count} 約</em>}
   </button>:<span className="outside" key={`blank-${i}`}/>)}</div>
  </div>
 </div>;
}
// Keep the two sets of local edits separate. A server month rollover must
// never promote an unsubmitted next-month draft to the official timetable.
function rosterView(previous,plan,reset){
 const sameMonth=previous?.plan.target_month===plan.target_month&&previous.plan.staff?.id===plan.staff?.id;
 const keep=sameMonth&&!reset&&previous.plan.edit_open===plan.edit_open;
 const draft=reconcileStaffSchedule(previous?.draft||{},previous?.plan.days||[],plan.days,keep&&plan.edit_open);
 const initial=plan.isCurrent?plan.today:plan.target_month;
 const retained=sameMonth?previous.selected.filter(date=>draft[date]):[];
 const selected=retained.length?(plan.edit_open?retained:retained.slice(0,1)):sameMonth&&plan.edit_open?[]:[initial];
 const date=selected[0];
 const changed=keep&&!plan.edit_open&&(!sameShift(previous.draft[date],draft[date])||
  date<plan.today||plan.requests.some(row=>row.business_date===date&&row.status==='pending'));
 const editing=keep&&!changed;
 const reviewed=keep&&previous.plan.requests.find(r=>r.business_date===date&&r.status==='pending');
 const decision=reviewed&&plan.requests.find(r=>r.id===reviewed.id&&r.status!=='pending');
 const notice=decision?date+(decision.status==='approved'?' 已核准。':' 未核准，維持原班表。'):sameMonth?previous.notice:'';
 return {plan,draft,selected,editor:editing?previous.editor:scheduleEditor(draft[date]),
  editorDirty:editing&&previous.editorDirty,reason:editing?previous.reason:'',
  error:'',notice:changed&&previous.editorDirty?'這一天的班表或審核狀態已更新，請重新核對。':notice};
}

export function EmployeeSchedulePlanner({refreshToken,onReload}){
 const [views,setViews]=useState({}),[tab,setTab]=useState('current');
 const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[readError,setReadError]=useState('');
 const sequence=useRef(0),editorRef=useRef(null);
 const update=patch=>setViews(old=>({...old,[tab]:{...old[tab],...patch}}));
 async function load(resetTab){
  const id=++sequence.current;
  setLoading(true);setReadError('');
  try{
   const next=await rpc('spa_staff_schedule_plan');
   if(id!==sequence.current)return;
   if(!next?.today||!next.current_days?.length||!next.days?.length)throw new Error('INVALID_SCHEDULE');
   const currentMonth=next.today.slice(0,7)+'-01';
   const current={today:next.today,staff:next.staff,target_month:currentMonth,days:next.current_days,
    schedule_reminder:next.schedule_reminder,isCurrent:true,edit_open:false};
   const forMonth=plan=>({...plan,requests:(next.requests||[]).filter(row=>row.business_date.startsWith(plan.target_month.slice(0,7)))});
   setViews(old=>({
    current:rosterView(old.current,forMonth(current),resetTab==='current'),
    next:rosterView(old.next,forMonth(next),resetTab==='next')
   }));
  }catch(e){if(id===sequence.current)setReadError(errorText(e));}
  finally{if(id===sequence.current)setLoading(false);}
 }
 useEffect(()=>{if(!busy)load();return()=>{sequence.current++;};},[refreshToken]);
 const retry=readError&&<div className="alert" role="alert">{readError} <button type="button" disabled={loading||busy} onClick={()=>load()}>重新讀取班表</button></div>;
 if(!views[tab])return <section id="my-schedule" className="card staff-schedule-self"><h2>個人班表</h2>{retry||<p className="muted" role="status">正在讀取班表…</p>}</section>;
 const {plan,draft,selected,editor,editorDirty,reason,error,notice}=views[tab];
 const month=plan.target_month.slice(0,7),date=selected[0],current=selected.length===1?draft[date]:null;
 const pending=plan.requests.find(r=>r.business_date===date&&r.status==='pending');
 const past=date<plan.today;
 const changed=plan.edit_open&&plan.days.some(day=>scheduleDayChanged(draft[day.business_date],day));
 const canRequest=current&&!plan.edit_open&&!past&&!pending&&editorDirty&&!sameShift(current,editor)&&reason.trim().length>=2
  &&(!editor.is_working?current.can_turn_off!==false:editor.start_minute<editor.end_minute);
 const blocked=busy||loading||!!readError;
 const updateEditor=patch=>update({editor:{...editor,...patch},editorDirty:true,error:'',notice:''});
 function showEditor(){
  editorRef.current?.focus({preventScroll:true});
  editorRef.current?.scrollIntoView({block:'nearest'});
 }
 function changeSelection(dates){
  if(plan.edit_open){update({selected:dates,error:'',notice:''});return;}
  if(dates[0]!==date)update({selected:dates,editor:scheduleEditor(draft[dates[0]]),editorDirty:false,reason:'',error:'',notice:''});
  if(window.matchMedia('(max-width:960px)').matches)requestAnimationFrame(showEditor);
 }
 function apply(){
  if(blocked||!plan.edit_open||!selected.length)return;
  try{update({draft:applyStaffSchedule(draft,selected,editor),editorDirty:false,error:'',notice:`已套用 ${selected.length} 日至班表草稿；請按「完成修改並同步」正式提交。`});}
  catch(e){update({error:e.message==='EXISTING_BOOKINGS'?'所選日期包含已有預約的日子，不能改為休班。這次沒有套用，請取消選取該日或交由店主處理。':e.message==='INVALID_SCHEDULE'?'請確認所選日期及起迄時間；結束須晚於開始，跨夜請選擇正確日期。':errorText(e)});}
 }
 async function submit(){
  if(blocked||editorDirty||!changed||!plan.edit_open||tab!=='next')return;
  setBusy(true);update({error:'',notice:''});
  try{
   await rpc('spa_staff_schedule_submit',{p_month:plan.target_month,p_days:Object.values(draft).map(day=>({date:day.business_date,is_working:day.is_working,start_minute:Number(day.start_minute),end_minute:Number(day.end_minute)}))});
   update({notice:'下月班表已完成提交，店主後台和營運月表已同步。'});
   await load(tab);await onReload?.();
  }catch(e){
   if(e.message?.includes('SCHEDULE_LOCKED')){await load();update({error:'排班已由台灣伺服器鎖定，請改送單日更動申請。'});}
   else update({error:errorText(e)});
  }finally{setBusy(false);}
 }
 async function request(){
  if(blocked||!canRequest)return;
  if(!window.confirm(date+'\n目前：'+shiftLabel(current)+'\n申請：'+shiftLabel(editor)+'\n確認送交店主審核？'))return;
  setBusy(true);update({error:'',notice:''});
  try{
   await rpc('spa_staff_schedule_request',{p_date:date,p_working:editor.is_working,p_start:Number(editor.is_working?editor.start_minute:current.start_minute),p_end:Number(editor.is_working?editor.end_minute:current.end_minute),p_reason:reason.trim()});
   update({reason:'',editorDirty:false,notice:date+' 已申請'+shiftLabel(editor)+'，待店主核准。'});
   await load(tab);await onReload?.();
  }catch(e){update({error:errorText(e)});}
  finally{setBusy(false);}
 }
 return <section id="my-schedule" className="card staff-schedule-self">
  <div className="staff-schedule-heading">
   <div><p className="eyebrow">MY ROSTER</p><h2>個人班表</h2></div>
   <div role="group" aria-label="切換班表月份" className="staff-month-switch">
    {['current','next'].map(key=>{
     const period=views[key].plan;
     return <button type="button" key={key} aria-pressed={tab===key} disabled={busy} onClick={()=>setTab(key)}>
      <strong>{period.isCurrent?'本月':'下月'} · {Number(period.target_month.slice(5,7))} 月</strong>
      <span>{period.edit_open?'自主排班':'申請改班'}</span>
     </button>;
    })}
   </div>
  </div>
  {retry}
  <ScheduleReminder value={plan.schedule_reminder}/>
  <div className="staff-month-info">
   <div>
    <h3>{month.replace('-',' 年 ')} 月{plan.edit_open?'自助排班':'正式班表'}</h3>
    <p>{plan.edit_open?'每月 1–7 日可多選日期，套用後整月提交。':plan.isCurrent?'點選今天起的日期，改班須經店主核准。':'已過自助排班期限。點選日期申請改班，店主核准後才生效。'}</p>
   </div>
   {!plan.edit_open&&<button type="button" className="primary" onClick={showEditor}>{date.slice(5).replace('-','/')} · {past?'查看班別':pending?'查看待審核':'申請改班'}</button>}
  </div>
  {plan.edit_open&&<div className="staff-schedule-status"><span>{plan.submission?`已提交第 ${plan.submission.version} 版 · ${dateTime(plan.submission.submitted_at)}`:'下月尚未提交'}</span><span>自由排班</span></div>}
  <div className="staff-schedule-layout">
   <EmployeeRosterCalendar key={`${month}:${plan.edit_open}`} plan={plan} draft={draft} selected={selected} onChange={changeSelection} disabled={busy}/>
   <aside className="schedule-self-editor" ref={editorRef} tabIndex={-1} aria-label={plan.edit_open?'自助排班':'單日改班'}>
    <p className="eyebrow">{plan.edit_open?'已選日期':past?'過去班表':pending?'待店主審核':'改班申請'}</p>
    <h3>{selected.length===1?date:selected.length?`已選 ${selected.length} 日`:'請先選擇日期'}</h3>
    {plan.edit_open&&<><p className="muted">日期可逐一加入或取消，時間設定會保留。未選日期維持原草稿；取消選取不會自動改休班。</p><button type="button" disabled={busy||!current} onClick={()=>update({editor:scheduleEditor(current),editorDirty:false,error:''})}>帶入所選單日班表</button></>}
    {!plan.edit_open&&<div className="shift-comparison"><span>正式班表 · {shiftLabel(current)}</span>{pending&&<strong>待審核 · {shiftLabel(requestedShift(pending))}</strong>}</div>}
    {current&&<p className="muted">目前已有 {current.appointment_count} 筆預約{current.off_count!=null&&`，當天休班人數 ${current.off_count} 人`}。</p>}
    {past?<p>已過日期，僅供查看。</p>:pending?<p>已送出審核，核准前仍依正式班表出勤。</p>:<>
     <Field label={plan.edit_open?'排班狀態':'申請變更為'}>
      <select disabled={busy||!selected.length} value={plan.edit_open||editorDirty?String(editor.is_working):''} onChange={e=>updateEditor({is_working:e.target.value==='true'})}>
       {!plan.edit_open&&<option disabled value="">請選擇休班或調整上班時段</option>}
       <option value="true">上班／開放預約</option>
       <option value="false" disabled={!plan.edit_open&&current?.can_turn_off===false}>整天休班／不開放預約</option>
      </select>
     </Field>
     {!plan.edit_open&&current?.can_turn_off===false&&<p className="muted">已有未結束的預約，請聯絡店主處理後再申請休班。</p>}
     {editor.is_working&&(plan.edit_open||editorDirty)&&<div className="form-grid"><ScheduleTime label="開始" value={editor.start_minute} onChange={value=>updateEditor({start_minute:value})} disabled={busy||!selected.length}/><ScheduleTime label="結束" value={editor.end_minute} onChange={value=>updateEditor({end_minute:value})} disabled={busy||!selected.length}/></div>}
     {plan.edit_open?<>
      <button type="button" disabled={blocked||!selected.length} onClick={apply}>套用到所選日期</button>
      <p className="muted" role="status">{editorDirty?'時間／狀態尚未套用，請先套用到所選日期。':changed?'班表草稿有修改，尚未同步至正式班表。':'尚無未提交的班表修改。'}</p>
      <button type="button" className="primary" disabled={blocked||!changed||editorDirty} onClick={submit}>{busy?'提交中…':'完成修改並同步'}</button>
     </>:<>
      {editorDirty&&<p className="muted">{sameShift(current,editor)?'與正式班表相同，請先調整。':editor.is_working&&editor.start_minute>=editor.end_minute?'結束須晚於開始，跨夜請選擇翌日。':'申請後 · '+shiftLabel(editor)}</p>}
      <Field label="更動原因"><textarea required disabled={busy||!current} maxLength="1000" value={reason} onChange={e=>update({reason:e.target.value})} placeholder="請填寫更動原因，至少 2 字"/></Field>
      <button type="button" className="primary" disabled={blocked||!canRequest} onClick={request}>{busy?'送出中…':'送出審核'}</button>
     </>}
    </>}
    {error&&<p className="alert" role="alert">{error}</p>}{notice&&<p className="success" role="status">{notice}</p>}
   </aside>
  </div>
  {plan.requests.length>0&&<details key={month} className="schedule-request-history"><summary>查看我的更動申請（{plan.requests.length}）</summary>{plan.requests.map(row=><p key={row.id}><strong>{row.business_date}</strong> · 申請{shiftLabel(requestedShift(row))} · {{pending:'待店主確認',approved:'已核准',rejected:'未核准'}[row.status]}
   {plan.days.some(d=>d.business_date===row.business_date)&&<strong> · 現行：{shiftLabel(plan.days.find(d=>d.business_date===row.business_date))}</strong>}<br/><span className="muted">{row.reason}{row.review_note?` · 店主備註：${row.review_note}`:''}</span></p>)}</details>}
 </section>;
}
export function StaffSchedule({data,onReload}) {
 return <section aria-label="個人班表">
  <EmployeeSchedulePlanner refreshToken={data} onReload={onReload}/>
  {data?.profile&&<details className="card staff-roster-details">
   <summary>我的排班與休假紀錄</summary>
   <h3>每日排班</h3>
   {(data.daily_shifts||[]).map(row=><p key={row.id}>{row.business_date} · {row.is_working?`${minutes(row.start_minute)}–${minutes(row.end_minute)}`:'休班'}{row.note?` · ${row.note}`:''}</p>)}
   {!(data.daily_shifts||[]).length&&<Empty>所選期間沒有每日覆蓋設定。</Empty>}
   <h3>每週排班</h3>
   {data.shifts.map(row=><p key={row.id}>週{'日一二三四五六'[row.weekday]} {minutes(row.start_minute)}–{minutes(row.end_minute)}</p>)}
   {!data.shifts.length&&<Empty/>}
   <h3>休假</h3>
   {data.time_off.map(row=><p key={row.id}>{dateTime(row.starts_at)}–{dateTime(row.ends_at)} · {row.reason}</p>)}
   {!data.time_off.length&&<Empty/>}
  </details>}
 </section>;
}
export function StaffSelf({data,from,to,onReload,showWorkday=true,showReviews=false}) {
 const [sourcesOpen,setSourcesOpen]=useState(false);
 if (!data.profile) return <Empty>此帳號尚未綁定人員資料，請由店主在「人員管理」配置登入帳號。</Empty>;
 const s=data.profile,m=data.metrics,wage=data.payroll;
 const notice=wage?.calculation?.calculation_engine==='notice_v1',missingMonth=!wage&&from.slice(0,7)!==to.slice(0,7);
 const commission=Number(m.commission_cents)+Number(wage?.package_bonus_cents||0);
 return <>{showWorkday&&<><AttendanceEmployee from={from} to={to}/><StaffSchedule data={data} onReload={onReload}/></>}<div className="card"><h2>{s.name}</h2>
 {notice?<><p>{wage.role} · {wage.notice_category==='04'?'依合作比例計酬':payLabel(s)}</p><p className="muted">累計完成 {data.lifetime_completed} 堂。服務抽成與指定客資格請查看本期薪資明細。</p></>
 :<><p>{s.title} · {s.employment_type}{!missingMonth&&' · '+payLabel(s)}</p>{!missingMonth&&<p>基本服務提成 {(Number(s.commission_bps)/100).toFixed(2)}% · 商品銷售提成 {(Number(s.product_commission_bps)/100).toFixed(2)}% · 指定客服務加成 {(Number(s.designated_client_bonus_bps||0)/100).toFixed(2)}%</p>}<p className="muted">累計完成 {data.lifetime_completed} 堂。</p></>}
 </div>
 <MetricTiles label="個人服務指標" items={[['實際完成療程',m.completed],['已結帳／待結帳',`${m.settled_completed} / ${m.unsettled_completed}`],['已完成服務分鐘',wage?.service_minutes??m.minutes],[m.payroll_status==='finalized'?'已結算提成':'本期試算提成',missingMonth?'—':money(commission)],...(showReviews?[['平均評分／評價數',`${m.rating??'—'} / ${m.reviews}`]]:[])]}/>
 <section className="card">{missingMonth?<p>請選擇同一個月份查看薪資。</p>:<><div className="os-page-title"><div><p className="muted">{m.payroll_status==='finalized'?'本期已結算應發':'本期應發試算'}</p><strong className="metric">{money(m.total_cents)}</strong></div><button onClick={()=>setSourcesOpen(true)}>核對我的薪資來源</button></div><p className="muted">完成堂數、提成與評價均依實際服務技師計入。可核對本薪、提成、出勤、加班與加扣的來源；試算金額仍須店主確認結算。</p></>}</section>
 {sourcesOpen&&!missingMonth&&<Modal title="我的薪資來源" onClose={()=>setSourcesOpen(false)}><PayrollSources staffId={wage?.staff_id||s.id} from={from} to={to} expectedRow={wage}/></Modal>}
 {showReviews&&<> <h2>我的評價</h2>{!data.reviews.length&&<Empty>這段期間尚未收到評價。</Empty>}{data.reviews.map((r,i)=><article className="card" key={i} style={{marginTop:12}}><h3>{'★'.repeat(r.rating)} · {r.service_name}</h3><p className="muted">{r.reference} · {dateTime(r.created_at)} · {{pending:'待審核',published:'已公開',hidden:'未公開'}[r.status]}</p><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{r.comment || '僅評分'}</p>{r.reply&&<p>店家回覆：{r.reply}</p>}</article>)}
 <p className="muted">最多顯示最近 100 則，評價總數包含整個所選期間。</p></>}</>;
}
const minutes=n=>`${n>=1440?'翌日 ':''}${String(Math.floor(n/60)%24).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
export function EmployeeCustomer({row}) {
 const [detail,setDetail]=useState(null),[error,setError]=useState('');
 useEffect(()=>{let live=true;rpc('spa_employee_customer',{p_customer:row.id}).then(d=>{if(live)setDetail(d);}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[row.id]);
 return <><p>{row.name} · {row.phone} · {row.tier}</p><p>儲值餘額 {money(row.balance_cents)} · 完成 {row.visits} 堂</p>{error&&<p role="alert" className="alert">{error}</p>}<h3>會員療程套票</h3>{detail?detail.packages.length?detail.packages.map(p=><div className="card" key={p.id}><p>{p.name} · {p.service_name}</p><p>剩 {p.remaining} / {p.sessions} 次 · 到期 {dateTime(p.expires_at)}</p></div>):<Empty>尚無療程套票。</Empty>:!error&&<Empty>載入中…</Empty>}<p className="muted">員工僅可查看會員資料。加值、扣款、編輯及完整帳務由店主處理。</p></>;
}
