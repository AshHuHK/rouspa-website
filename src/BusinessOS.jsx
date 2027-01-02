import PayrollSettlementList from './PayrollSettlementList.jsx';
import {ScheduleReminderSettings} from './ScheduleReminders.jsx';
import { AttendanceManager } from './Attendance.jsx';
import { useEffect, useRef, useState } from 'react';
import { cents, dateAfter, dateTime, errorText, exportCSV, money, rpc, payrollRead, statusNames, taipeiDate } from './lib/spa.js';
import { BedSuggestion, Empty, Field, MetricTiles, Modal, MutationForm } from './OperationsShared.jsx';
import { StaffAccountForm, StaffArchiveForm } from './StaffPortal.jsx';
import { exportPayrollXlsx } from './lib/payroll-xlsx.js';
import { payrollRuleDisplayName, payrollRuleStatus, showSettlementVersion } from './lib/payroll-rule-display.js';
import { OperationsConvenience } from './OperationsConvenience.jsx';
import { useLiveRefresh } from './lib/useLiveRefresh.js';
import { shiftLabel, requestedShift, sameShift, weeklyRosterFields, reconcileWeeklyRoster } from './lib/operations-drafts.js';
import PayrollSources from './PayrollSources.jsx';
import { isCurrentStaff } from './lib/staff-work-roles.js';
import StaffProfileForm from './StaffProfileEditor.jsx';
import ProductCategories from './ProductCategories.jsx';
import ProductEditor from './ProductEditor.jsx';
import PayrollPolicyEditor from './PayrollPolicyEditor.jsx';
import PayrollNoticeEditor, { PayrollNoticeSetup } from './PayrollNoticeEditor.jsx';
import PosWorkspace from './PosWorkspace.jsx';
import RosterDatePicker from './RosterDatePicker.jsx';
import { attendanceStatusLabels, dashboardAttendanceBoundaries, summarizeDashboardAttendance } from './lib/dashboard-attendance.js';
import { useBookingClock } from './lib/useBookingClock.js';
import { saveDownload } from './lib/native-platform.js';
import { payrollLoadError } from './lib/payroll-loading.js';
import { isInvalidSession } from './lib/rpc-result.js';
import { DEFAULT_BUSINESS_HOURS } from './lib/public-copy.js';

const moduleLabels={dashboard:'營運首頁',bookings:'預約與日程',customers:'會員與儲值金',pos:'門店 POS',team:'人員與排班',payroll:'薪資與提成',catalog:'服務・商品・庫存',reviews:'評價',reports:'經營報表',access:'角色與權限',settings:'系統設定',self:'我的薪資與績效','staff-home':'員工工作台'};
const overtimeNames={weekday:'平日延長工時',rest_day:'休息日出勤',national_holiday:'國定／特別休假',regular_holiday:'例假日出勤'};
const employmentStatusNames={active:'在職',departed:'已離職',inactive:'停用／未任職'};

export function moduleName(id){return moduleLabels[id]||id;}

export function DashboardOS({data,onNavigate,allowed,onReload,userKey,staffPage=false}){
 const [hoursModal,setHoursModal]=useState(false);
 const cards=[
  ['bookings','預約工作台','今日 '+data.appointments+' 筆預約，'+data.pending+' 筆待確認','◎'],
  ['customers','會員中心','今日新增 '+data.new_members+' 位會員','◇'],
  ['pos','門店 POS','商品銷售、庫存與收款','▣'],
  ['team','人員系統','今日排班 '+data.staff_working+' 人','♙'],
  ['payroll','薪資系統','工時、加班、提成與結算','＄'],
  ['catalog','目錄中心','服務、商品與官網同步','▤'],
  ['reviews','評價管理','療程評價與匿名建議','☆'],
  ['reports','經營報表','營收、客單與趨勢','↗'],
  ['access','角色權限','後台角色與功能授權','⌘'],
  ['settings','系統設定','門店、時段容量與預約規則','⚙'],
  ['self','我的薪資與績效','堂數、評價、提成與薪資','◈']
 ].filter(([id])=>allowed(id));
 const metrics=[[data.own_bookings_only?'我的今日預約':'今日預約',data.appointments],['已完成',data.completed],['今日排班',data.staff_working],['建議同時接客',`${data.simultaneous_capacity??4} 位`]];
 if(data.revenue_cents!=null)metrics.splice(2,0,['今日營業收入',money(data.revenue_cents)]);
 if(data.unsettled_completed!=null)metrics.push(['今日待結帳',data.unsettled_completed]);
 if(data.low_stock!=null)metrics.push(['低庫存商品',data.low_stock]);
 const today=data.today_hours||{};
 const saved=async()=>{setHoursModal(false);await onReload();};
 return <>
  <section className="os-hero"><h2>{staffPage?'營運概況':'今天的門店，一頁掌握'}</h2>{allowed('bookings')&&<button className="primary" onClick={()=>onNavigate('bookings')}>開啟今日工作台</button>}</section>
  <MetricTiles items={metrics} label="今日營運指標"/>
  <section className={`card os-today-hours ${today.is_open?'is-open':'is-closed'}`}>
   <div className="os-hours-heading"><span className="eyebrow">TODAY · LIVE</span><h2>{today.is_open?'今日營業':'今日休假'}</h2></div>
   <div className="os-hours-actions"><span>{today.is_open?`${minuteLabel(today.opening_minute)}–${minuteLabel(today.closing_minute)}`:'官網今日不提供新預約時段'}</span>{allowed('settings')&&<button className="primary" onClick={()=>setHoursModal(true)}>設定今日營業／休假</button>}</div>
   {today.note&&<p className="os-hours-note">{today.note}</p>}
  </section>
  {data.attendance_today&&<TodayAttendance data={data.attendance_today} canOpenTeam={allowed('team')} onOpen={()=>onNavigate('team',{from:data.date,to:data.date,section:'attendance-review'})}/>}
  <OperationsConvenience userKey={userKey} refreshToken={data} onNavigate={onNavigate} allowed={allowed} staffPage={staffPage}/>
  {!staffPage&&<><MonthlyOperationsCalendar today={data.date} refreshToken={data} onNavigate={onNavigate}/>
   <h2>系統直通車</h2><div className="os-launcher">{cards.map(([id,title,desc,icon])=><button key={id} onClick={()=>onNavigate(id)}><span className="os-icon">{icon}</span><span><strong>{title}</strong><small>{desc}</small></span></button>)}</div></>}
  <div className="split os-dashboard-lower"><section className="card"><h2>接下來的預約</h2>{!data.next_appointments.length&&<Empty>今天目前沒有有效預約。</Empty>}{data.next_appointments.map(row=><button className="os-list-button" key={row.id} onClick={()=>onNavigate('bookings')}><span><strong>{dateTime(row.starts_at)}</strong><small>{row.customer_name} · {row.service_name}</small></span><span>{row.staff_name}{row.capacity_exceeded&&<><br/><small className="alert">超出建議容量</small></>}</span></button>)}</section><section className="card"><h2>今日提醒</h2><p>{data.pending?`還有 ${data.pending} 筆預約等待確認。`:'待確認預約已清空。'}</p><p>{data.cancelled?`今日取消或未到 ${data.cancelled} 筆。`:'今日沒有取消或未到。'}</p>{data.low_stock!=null&&<p>{data.low_stock?`${data.low_stock} 項商品已達低庫存門檻。`:'目前沒有低庫存提醒。'}</p>}<p>{data.capacity_attention_count?`今日有 ${data.capacity_attention_count} 筆超出建議容量的預約，請核對並聯絡顧客。`:`今日沒有超出 ${data.simultaneous_capacity??4} 位建議容量的待處理預約。`}</p></section></div>
  {hoursModal&&<Modal title="今日營業狀態" onClose={()=>setHoursModal(false)}><DayOverrideForm date={data.date} value={today} saved={saved}/></Modal>}
 </>;
}

function TodayAttendance({data,canOpenTeam,onOpen}){
 const now=useBookingClock(dashboardAttendanceBoundaries(data)),summary=summarizeDashboardAttendance(data,now);
 return <section className="card dashboard-attendance" aria-labelledby="dashboard-attendance-title"><div className="ops-convenience-heading"><div><p className="eyebrow">ATTENDANCE · LIVE</p><h2 id="dashboard-attendance-title">今日出勤</h2></div>{canOpenTeam&&<button onClick={onOpen}>開啟出勤審核</button>}</div><div className="dashboard-attendance-metrics"><article><span>今日應到</span><strong>{summary.scheduled}</strong><small>人</small></article><article><span>已到崗</span><strong>{summary.arrived}</strong><small>人</small></article><article><span>正在上班</span><strong>{summary.working}</strong><small>人</small></article><article className={summary.lateMissing?'is-warning':''}><span>遲到／未到</span><strong>{summary.lateMissing}</strong><small>人</small></article></div>{summary.staff.length?<div className="dashboard-attendance-list">{summary.staff.map(row=><article className={`attendance-${row.display_status}`} key={row.staff_id}><span className="dashboard-attendance-person"><strong>{row.staff_name}</strong><small>{row.staff_title}</small></span><span className="dashboard-attendance-shift"><strong>{clockTime(row.shift_start)}–{clockTime(row.shift_end)}</strong><small>{attendanceDetail(row,now)}</small></span><span className="dashboard-attendance-state">{attendanceStatusLabels[row.display_status]}</span></article>)}</div>:<Empty>今天沒有安排人員上班。</Empty>}</section>;
}

function attendanceDetail(row,now){
 if(row.display_status==='working')return `上班卡 ${clockTime(row.open_clock_in)}`;
 if(row.display_status==='completed')return `已到 ${clockTime(row.first_clock_in)} · 已離 ${clockTime(row.last_clock_out)}`;
 if(row.display_status==='on_leave'){const leave=(row.time_off||[]).find(item=>Date.parse(item.starts_at)<=now&&now<Date.parse(item.ends_at));return leave?.reason||'核准休假時段';}
 if(row.display_status==='upcoming')return `預定 ${clockTime(row.shift_start)} 到班`;
 return `應於 ${clockTime(row.shift_start)} 到班，尚無有效打卡`;
}

export function MonthlyOperationsCalendar({today,refreshToken,onNavigate}){
 const initialMonth=today.slice(0,7),[month,setMonth]=useState(initialMonth),[selected,setSelected]=useState(today),[calendar,setCalendar]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 useEffect(()=>{let live=true;setLoading(true);setError('');rpc('spa_monthly_operations',{p_month:`${month}-01`}).then(result=>{if(live){setCalendar(result);setLoading(false);}}).catch(e=>{if(live){setError(errorText(e));if(e.message?.includes('FORBIDDEN'))setCalendar(null);setLoading(false);}});return()=>{live=false;};},[month,refreshToken]);
 const previousToday=useRef(today);
 useEffect(()=>{const prior=previousToday.current;if(today!==prior&&selected===prior&&month===prior.slice(0,7)){setMonth(today.slice(0,7));setSelected(today);}previousToday.current=today;},[today]);
 const changeMonth=step=>{const next=moveMonth(month,step);setMonth(next);setSelected(next===initialMonth?today:`${next}-01`);};
 const days=calendar?.month===month?(calendar.days||[]):[],byDate=new Map(days.map(day=>[day.date,day])),cells=monthCells(month),day=byDate.get(selected)||days[0];
 const leaveIds=new Set((day?.leaves||[]).map(row=>row.staff_id)),visibleRests=(day?.rests||[]).filter(row=>!leaveIds.has(row.staff_id));
 const label=calendarMonthLabel(month),hours=day?.store_hours||{};
 return <section className="card operations-calendar" aria-labelledby="operations-calendar-title">
  <div className="operations-calendar-heading"><div><p className="eyebrow">MONTHLY OPERATIONS</p><h2 id="operations-calendar-title">當月營運總表</h2></div><div className="operations-calendar-nav" aria-label="切換月份"><button onClick={()=>changeMonth(-1)} aria-label="上一個月">‹</button><strong>{label}</strong><button onClick={()=>changeMonth(1)} aria-label="下一個月">›</button><button onClick={()=>{setMonth(initialMonth);setSelected(today);}}>本月</button></div></div>
  {error&&<p className="alert" role="alert">月曆載入失敗：{error}</p>}
  <div className={`operations-calendar-grid ${loading?'is-loading':''}`} role="grid" aria-label={`${label}營運月曆`}>
   {['一','二','三','四','五','六','日'].map(name=><span className="operations-weekday" role="columnheader" key={name}>週{name}</span>)}
   {cells.map(date=>{const current=date.startsWith(month),item=byDate.get(date);if(!current)return <span className="operations-day outside" aria-hidden="true" key={date}/>;const closed=item?.store_hours?.is_open===false;return <button key={date} role="gridcell" aria-selected={selected===date} aria-label={operationsDayAria(item,date)} className={`operations-day ${selected===date?'selected':''} ${date===today?'today':''} ${closed?'closed':''}`} onClick={()=>setSelected(date)}><span className="operations-date">{Number(date.slice(-2))}{date===today&&<em>今</em>}</span>{closed?<strong className="operations-closed">店休</strong>:<div className="operations-day-counts"><small><b>{item?.appointment_count||0}</b> 約</small><small><b>{item?.shift_count||0}</b> 班</small><small><b>{item?.off_count||0}</b> 休</small></div>}</button>;})}
  </div>
  {loading&&calendar?.month!==month?<div className="empty" role="status">正在讀取 {label} 的班表與預約…</div>:day&&<section className="operations-day-detail" aria-label={`${selected} 營運明細`}>
   <div className="operations-detail-heading"><div><p className="eyebrow">SELECTED DAY</p><h2>{selectedDateLabel(selected)}</h2><p className="muted">{hours.is_open?`營業 ${minuteLabel(hours.opening_minute)}–${minuteLabel(hours.closing_minute)}`:'門店休假'}{hours.note?` · ${hours.note}`:''}</p></div></div><MetricTiles label="選定日期營運指標" items={[['人上班',day.shift_count],['人休班／休假',day.off_count],[calendar.own_bookings_only?'筆本人預約':'筆預約',day.appointment_count],['同時接客峰值',(day.peak_simultaneous_count??0)+'／'+(calendar.simultaneous_capacity??4)]]}/>{Number(day.capacity_attention_count)>0&&<p className="alert">{day.capacity_attention_count} 筆需協調</p>}
   <div className="operations-detail-grid">
    <section><div className="operations-section-title"><h3>上班時段</h3><span>{day.shifts.length} 人</span></div>{!day.shifts.length&&<Empty>當日沒有排班。</Empty>}<div className="operations-person-list">{day.shifts.map(row=><article key={row.staff_id}><div><strong>{row.staff_name}</strong><small>{row.staff_title}</small></div><span>{minuteLabel(row.start_minute)}–{minuteLabel(row.end_minute)}</span>{leaveIds.has(row.staff_id)&&<em>另有休假</em>}{row.note&&<small>{row.note}</small>}</article>)}</div></section>
    <section><div className="operations-section-title"><h3>休班／休假</h3><span>{day.off_count} 人</span></div>{!day.leaves.length&&!visibleRests.length&&<Empty>當日沒有人休班或休假。</Empty>}<div className="operations-person-list">{day.leaves.map(row=><article className="leave" key={row.id}><div><strong>{row.staff_name}</strong><small>{row.staff_title}</small></div><span>休假 · {leaveTimeLabel(row,selected)}</span>{row.reason&&<small>{row.reason}</small>}</article>)}{visibleRests.map(row=><article key={row.staff_id}><div><strong>{row.staff_name}</strong><small>{row.staff_title}</small></div><span>當日休班</span>{row.note&&<small>{row.note}</small>}</article>)}</div></section>
    <section className="operations-appointments"><div className="operations-section-title"><h3>預約排程</h3><div><span>{day.appointments.length} 筆</span>{onNavigate&&<button onClick={()=>onNavigate('bookings',selected)}>開啟工作台</button>}</div></div>{!day.appointments.length&&<Empty>當日沒有有效預約。</Empty>}<div className="operations-appointment-list">{day.appointments.map(row=><article className={`${row.is_own?'is-own':''} ${row.capacity_exceeded?'capacity-warning':''}`} key={row.id}><time>{clockTime(row.starts_at)}<small>至 {clockTime(row.ends_at)}</small></time><div><strong>{row.customer_name}</strong><span>{row.service_name}</span><small>{row.reference}</small></div><div><span>{row.staff_name} · {row.staff_title}</span><BedSuggestion booking={row}/>{row.capacity_exceeded&&<strong className="alert">{row.capacity_current_count}／{row.capacity_limit} · 需電話協調</strong>}<small>{statusNames[row.status]||row.status}</small></div></article>)}</div></section>
   </div>
  </section>}
 </section>;
}

function ScheduleReviewPanel({team,canManage,refreshToken,onReload,navigationContext}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[note,setNote]=useState({}),[contextEnabled,setContextEnabled]=useState(true);
 useEffect(()=>setContextEnabled(true),[navigationContext]);
 const sequence=useRef(0),working=useRef(false);
 const load=async()=>{const request=++sequence.current;try{const next=await rpc('spa_schedule_admin');if(request===sequence.current){setData(next);setError('');}}catch(e){if(request===sequence.current)setError(errorText(e));}};
 useEffect(()=>{load();return()=>{sequence.current++;};},[refreshToken]);
 useLiveRefresh(load,{audience:'operations',scopes:['schedule','team'],paused:!!busy});
 const [notice,setNotice]=useState('');
 const currentShift=row=>{
  const daily=team.daily_shifts?.find(d=>d.staff_id===row.staff_id&&d.business_date===row.business_date);
  const weekly=team.shifts?.find(d=>d.staff_id===row.staff_id&&d.weekday===dateWeekday(row.business_date));
  return daily||{...weekly,is_working:!!weekly};
 };
 async function review(row,approve){
  if(working.current)return;
  const current=currentShift(row),desired=requestedShift(row);
  if(approve&&!window.confirm(row.staff_name+' · '+row.business_date+'\n目前：'+shiftLabel(current)+'\n核准後：'+shiftLabel(desired)+'\n確認套用到正式班表？'))return;
  working.current=true;sequence.current++;setBusy(row.id);setError('');setNotice('');
  try{
   const args={p_id:row.id,p_note:note[row.id]||''};
   if(approve){
    const applied=await rpc('spa_schedule_approve_checked',{...args,p_expected_working:current.is_working,p_expected_start:current.start_minute??null,p_expected_end:current.end_minute??null});
    setNotice(row.staff_name+' · '+row.business_date+' 已套用：'+shiftLabel(applied));
   }else await rpc('spa_staff_schedule_request_review',{...args,p_approve:false});
   await Promise.all([load(),onReload()]);
  }catch(e){
   if(e.message?.includes('SCHEDULE_STALE'))await onReload();
   setError(errorText(e));
  }finally{working.current=false;setBusy('');}
 }
 if(!data)return <section className="card schedule-admin-review"><h2>員工班表與改班審核</h2><p className="muted">正在讀取提交狀態…</p>{error&&<p className="alert">{error}</p>}</section>;
 const pending=(data.requests||[]).filter(row=>row.status==='pending'&&(!contextEnabled||navigationContext?.section!=='schedule-review'||((!navigationContext.from||row.business_date>=navigationContext.from)&&(!navigationContext.to||row.business_date<=navigationContext.to)&&(!navigationContext.requested_since||new Date(row.requested_at)>new Date(navigationContext.requested_since)))));
 return <section className="card schedule-admin-review"><div className="os-page-title"><div><p className="eyebrow">STAFF SUBMISSION</p><h2>員工班表與改班審核</h2><p className="muted">本月改班與下月鎖定後的申請，核准後才會更新正式班表。下月開放期間可由員工直接提交。</p></div><span className="badge">{data.edit_open?'員工填班開放中':'員工填班已鎖定'}</span></div>
 <h3>{data.target_month.slice(0,7).replace('-',' 年 ')} 月班表提交狀態</h3>
 <div className="schedule-submission-grid">{data.staff.map(row=><article key={row.id} className={row.submission?'submitted':'missing'}><strong>{row.name}</strong><small>{row.title}</small><span>{row.submission?`已交第 ${row.submission.version} 版`:'尚未提交 · 將沿用每週班表'}</span>{row.submission&&<time>{dateTime(row.submission.submitted_at)}</time>}</article>)}</div>
 {contextEnabled&&navigationContext?.section==='schedule-review'&&<p className="muted">已帶入首頁查詢範圍 <button onClick={()=>setContextEnabled(false)}>查看全部申請</button></p>}<h3>待確認更動申請 <span className="badge">{pending.length}</span></h3>{!pending.length&&<Empty>目前沒有待確認的班表更動。</Empty>}{pending.map(row=><article className="schedule-change-request" key={row.id}><div><strong>{row.staff_name} · {row.business_date}</strong><div className="shift-comparison"><span>目前 · {shiftLabel(currentShift(row))}</span><strong>申請改為 · {shiftLabel(requestedShift(row))}</strong>{sameShift(currentShift(row),requestedShift(row))&&<small>與目前班表相同</small>}</div><p>{row.reason}</p></div>{canManage&&<div><input aria-label="審批備註" maxLength="1000" placeholder="審批備註（選填）" value={note[row.id]||''} onChange={e=>setNote(value=>({...value,[row.id]:e.target.value}))}/><div className="actions"><button className="primary" disabled={!!busy} onClick={()=>review(row,true)}>{row.desired_working?'核准上班時段':'核准整天休班'}</button><button className="danger" disabled={!!busy} onClick={()=>review(row,false)}>不核准</button></div></div>}</article>)}{error&&<p className="alert">{error}</p>}
 {notice&&<p role="status" className="success">{notice}</p>}
 {canManage&&<details className="schedule-request-history"><summary>已審核的更動申請</summary>
 {(data.requests||[]).filter(r=>r.status!=='pending').map(r=><p key={r.id}>
  <strong>{r.staff_name} · {r.business_date}</strong> · {r.status==='approved'?'已核准':'未核准'} · 申請{shiftLabel(requestedShift(r))}
  {r.business_date>=taipeiDate()&&<strong> · 現行：{shiftLabel(currentShift(r))}</strong>}
 </p>)}</details>}
 </section>;
}

function staffStatus(person){
 if(person.employment_status==='departed')return 'departed';
 return isCurrentStaff(person)?'active':'inactive';
}

function matchesStaff(person,query){
 const term=query.trim().toLowerCase();
 const fields=[person.name,person.name_en,person.phone,person.job_title_name,person.title,person.employment_type_name];
 return fields.some(value=>value?.toLowerCase().includes(term))||
  (/^[\d\s()-]+$/.test(term)&&term.match(/\d/)&&person.phone?.replace(/\D/g,'').includes(term.replace(/\D/g,'')));
}

function StaffArchiveDirectory({people,accounts,saved}){
 const [query,setQuery]=useState(''),[selected,setSelected]=useState(null);
 const rows=people.filter(person=>matchesStaff(person,query));
 const person=people.find(row=>row.id===selected);
 if(person)return <>
  <button type="button" onClick={()=>setSelected(null)}>← 返回封存清單</button>
  <StaffArchiveForm row={person} saved={()=>saved(person)}/>
 </>;
 return <div className="staff-archive">
  <input type="search" aria-label="搜尋已封存人員" placeholder="搜尋姓名、手機、職稱" value={query} onChange={event=>setQuery(event.target.value)}/>
  {!rows.length&&<Empty>{people.length?'找不到符合的人員，請調整搜尋條件。':'目前沒有已封存的人員。'}</Empty>}
  {rows.map(row=><article key={row.id}>
   <div>
    <h3>{row.name}</h3>
    <p>{[row.job_title_name||row.title,row.employment_type_name,row.phone].filter(Boolean).join(' · ')}</p>
    <small>封存於 {dateTime(row.archived_at)}{row.departed_on&&` · 離職日 ${row.departed_on}`}</small>
   </div>
   {!accounts.some(account=>account.staff_id===row.id&&account.role==='owner')&&
    <button onClick={()=>setSelected(row.id)}>恢復檔案</button>}
  </article>)}
 </div>;
}

export function TeamOS({data,catalog,canManage,canAccounts,onReload,navigationContext}){
 const activeStaff=data.staff.filter(isCurrentStaff);
 const archived=canAccounts?data.staff.filter(s=>s.archived_at).sort((a,b)=>Date.parse(b.archived_at)-Date.parse(a.archived_at)):[];
 const [modal,setModal]=useState(null),[query,setQuery]=useState(''),[status,setStatus]=useState('employment'),[rosterStaff,setRosterStaff]=useState(activeStaff[0]?.id||'');
 const [restoredId,setRestoredId]=useState(null),restoredCard=useRef(null);
 const rows=data.staff.filter(s=>!s.archived_at&&matchesStaff(s,query)&&
  (status==='all'||(status==='employment'?staffStatus(s)!=='inactive':staffStatus(s)===status)));
 const restored=data.staff.find(s=>s.id===restoredId&&!s.archived_at);
 useEffect(()=>{
  if(restored?.id)restoredCard.current?.focus();
 },[restored?.id]);
 const afterRestore=async person=>{
  setStatus('all');setQuery(person.name);setRestoredId(person.id);
  setModal(null);await onReload();
 };
 const roles=data.role_profiles||[];
 const saved=async()=>{setModal(null);await onReload();};
 return <>
  <div className="os-page-title"><div><h2>人員與排班</h2></div><div className="actions">{canAccounts&&<button onClick={()=>setModal({kind:'archives'})}>已封存人員（{archived.length}）</button>}{canAccounts&&<button onClick={()=>setModal({kind:'schedule-reminders'})}>職務與排班提醒</button>}{canManage&&<button className="primary" onClick={()=>setModal({kind:'profile',row:null})}>新增人員</button>}</div></div>
  <div id="schedule-review"><ScheduleReviewPanel team={data} canManage={canManage} refreshToken={data} onReload={onReload} navigationContext={navigationContext}/></div>
  {activeStaff.length>0&&<SmartRoster data={data} staffId={rosterStaff||activeStaff[0].id} setStaffId={setRosterStaff} canManage={canManage} onReload={onReload}/>}
  <div className="toolbar"><input aria-label="搜尋人員" placeholder="搜尋姓名、手機、職稱" value={query} type="search" onChange={e=>setQuery(e.target.value)}/><select aria-label="任職狀態" value={status} onChange={e=>setStatus(e.target.value)}><option value="employment">在職與已離職</option>{Object.entries(employmentStatusNames).map(([id,label])=><option key={id} value={id}>{label}</option>)}<option value="all">全部未封存人員</option></select>{query&&<button onClick={()=>setQuery('')}>清除搜尋</button>}</div>
  {!rows.length&&<Empty/>}
  <div className="grid os-team-grid">{rows.map(person=>{
   const status=staffStatus(person);
   const current=status==='active';
   const account=data.accounts.find(item=>item.staff_id===person.id);
   const justRestored=person.id===restoredId&&!current;
   return <article className={`card ${status==='departed'?'staff-departed':''}`} key={person.id} ref={justRestored?restoredCard:null} tabIndex={justRestored?-1:undefined}>
    {justRestored&&<p role="status">檔案已恢復，尚未復職。登入與接單仍停用。</p>}
    <div className="os-person"><span className="os-avatar">{person.name.slice(0,1)}</span><div><h3>{person.name}</h3><p>{person.job_title_name||person.title} · {person.employment_type_name||'未設定'}</p></div></div>
    <div className="row"><span className="badge">{employmentStatusNames[status]}</span><span className="badge">{current&&person.is_bookable&&!person.archived_at?'可接單':'不接單'}</span><span className="badge">{current&&person.website_visible?'官網顯示':'官網隱藏'}</span></div>
    {person.phone&&<p>{person.phone}</p>}
    {canManage&&<div className="actions">
     {!current&&canAccounts&&account?.role!=='owner'&&<button className="primary" onClick={()=>setModal({kind:'rehire',row:person})}>辦理復職</button>}
     <button onClick={()=>setModal({kind:'profile',row:person})}>編輯檔案</button>
     {current&&<>
      <button onClick={()=>{setRosterStaff(person.id);requestAnimationFrame(()=>document.getElementById('smart-roster')?.scrollIntoView({behavior:'smooth',block:'start'}));}}>排班日曆</button>
      <button onClick={()=>setModal({kind:'off',row:person})}>休假／封鎖</button>
      {canAccounts&&account?.role!=='owner'&&<button onClick={()=>setModal({kind:'account',row:person,account})}>登入帳號</button>}
     </>}
     {canAccounts&&account?.role!=='owner'&&<button onClick={()=>setModal({kind:'archive',row:person})}>封存</button>}
    </div>}
   </article>;
  })}</div>
  {canAccounts&&<AttendanceManager initialRange={navigationContext?.section==='attendance-review'?navigationContext:null}/>}
  <h2>休假與特殊封鎖</h2><p className="muted">這些時段會立即從官網可預約時段排除；可用於請假、休息、訓練或特殊日期停班。</p>{!data.time_off.length&&<Empty>目前沒有休假或封鎖時段。</Empty>}<div className="grid">{data.time_off.map(t=><article className="card" key={t.id}><h3>{data.staff.find(s=>s.id===t.staff_id)?.name||'已封存人員'}</h3><p>{dateTime(t.starts_at)} ～ {dateTime(t.ends_at)}</p><p className="muted">{t.reason}</p>{canManage&&<button className="danger" onClick={()=>setModal({kind:'off-delete',row:t})}>刪除</button>}</article>)}</div>
  {modal?.kind==='archives'&&canAccounts&&<Modal title="已封存人員" onClose={()=>setModal(null)}>
   <StaffArchiveDirectory people={archived} accounts={data.accounts} saved={afterRestore}/>
  </Modal>}
  {modal?.kind==='rehire'&&canAccounts&&<Modal title="辦理復職" onClose={()=>setModal(null)}>
   <StaffProfileForm row={modal.row} rehire data={data} catalog={catalog} saved={async()=>{setRestoredId(null);setStatus('all');setQuery('');await saved();}}/>
  </Modal>}
  {modal&&!['archives','rehire'].includes(modal.kind)&&<Modal title={{'schedule-reminders':'職務與排班提醒',profile:modal.row?'編輯人員':'新增人員',account:'登入帳號與角色',archive:'封存人員',off:'新增休假／封鎖時段','off-delete':'刪除休假／封鎖時段'}[modal.kind]} onClose={()=>setModal(null)}>{modal.kind==='schedule-reminders'&&<ScheduleReminderSettings rows={data.schedule_reminders} saved={onReload}/>} {modal.kind==='profile'&&<StaffProfileForm row={modal.row} data={data} catalog={catalog} saved={saved}/>} {modal.kind==='account'&&<StaffAccountForm row={modal.row} account={modal.account} roles={roles} saved={saved}/>} {modal.kind==='archive'&&<StaffArchiveForm row={modal.row} saved={saved}/>} {modal.kind==='off'&&<TimeOffEditor row={modal.row} saved={saved}/>} {modal.kind==='off-delete'&&<MutationForm action={()=>rpc('spa_time_off_delete',{p_id:modal.row.id})} onSaved={saved} submit="確認刪除"><p>{modal.row.reason}</p><p className="alert">刪除後，這段時間將重新開放供預約引擎判斷。</p></MutationForm>}</Modal>}
 </>;
}

function minuteLabel(n){return `${n>=1440?'翌日 ':''}${String(Math.floor(n/60)%24).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;}
function isoDate(date){return date.toISOString().slice(0,10);}
function utcDate(value){const [y,m,d]=value.split('-').map(Number);return new Date(Date.UTC(y,m-1,d));}
function moveDate(value,days){const date=utcDate(value);date.setUTCDate(date.getUTCDate()+days);return isoDate(date);}
function moveMonth(value,months){const [y,m]=value.split('-').map(Number),date=new Date(Date.UTC(y,m-1+months,1));return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}`;}
function monthCells(month){const first=`${month}-01`,date=utcDate(first),pad=(date.getUTCDay()+6)%7,start=moveDate(first,-pad),last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)),count=pad+last.getUTCDate(),cells=count>35?42:35;return Array.from({length:cells},(_,i)=>moveDate(start,i));}
function dateWeekday(value){return utcDate(value).getUTCDay();}
function calendarMonthLabel(month){const [year,value]=month.split('-').map(Number);return `${year} 年 ${value} 月`;}
function selectedDateLabel(value){const date=utcDate(value),week='日一二三四五六'[date.getUTCDay()];return `${date.getUTCMonth()+1} 月 ${date.getUTCDate()} 日 · 星期${week}`;}
function clockTime(value){return new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));}
function taipeiValueDate(value){const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value)),take=type=>parts.find(part=>part.type===type)?.value;return `${take('year')}-${take('month')}-${take('day')}`;}
function leaveTimeLabel(row,selected){const endDate=taipeiValueDate(new Date(new Date(row.ends_at).getTime()-1));return taipeiValueDate(row.starts_at)===selected&&endDate===selected?`${clockTime(row.starts_at)}–${clockTime(row.ends_at)}`:`${dateTime(row.starts_at)}–${dateTime(row.ends_at)}`;}
function operationsDayAria(item,date){if(!item)return date;const hours=item.store_hours?.is_open===false?'店休':`${item.shift_count} 人上班`;return `${date}，${hours}，${item.appointment_count} 筆預約，${item.off_count} 人休班或休假`;}

function SmartRoster({data,staffId,setStaffId,canManage,onReload}){
 const staff=data.staff.find(s=>s.id===staffId&&isCurrentStaff(s))||data.staff.find(isCurrentStaff);
 const today=taipeiDate(),[month,setMonth]=useState(today.slice(0,7)),[selected,setSelected]=useState([today]),[pickerReset,setPickerReset]=useState(0);
 const [working,setWorking]=useState(true),[start,setStart]=useState(600),[end,setEnd]=useState(1080),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [weekDay,setWeekDay]=useState(1),[weekWorking,setWeekWorking]=useState(true),[weekStart,setWeekStart]=useState(600),[weekEnd,setWeekEnd]=useState(1080),[weekDirty,setWeekDirty]=useState(false);
 const weekSource=useRef({staffId:null,day:null,value:null});
 const weekly=(data.shifts||[]).filter(row=>row.staff_id===staff?.id),daily=(data.daily_shifts||[]).filter(row=>row.staff_id===staff?.id),cells=monthCells(month);
 useEffect(()=>{if(!staff)return;setMonth(today.slice(0,7));choose(today);setPickerReset(value=>value+1);},[staff?.id]);
 useEffect(()=>{
  if(busy)return;
  const incoming=weeklyRosterFields(weekly.find(row=>row.weekday===weekDay)),previous=weekSource.current;
  const reset=previous.staffId!==staff?.id||previous.day!==weekDay;
  const next=reconcileWeeklyRoster(previous.value,{working:weekWorking,start:weekStart,end:weekEnd},incoming,{reset,dirty:weekDirty});
  setWeekWorking(next.draft.working);setWeekStart(next.draft.start);setWeekEnd(next.draft.end);setWeekDirty(next.dirty);
  if(next.officialChanged)setNotice('正式每週班表已更新；您尚未儲存的選擇已保留，請核對後再儲存。');
  weekSource.current={staffId:staff?.id,day:weekDay,value:incoming};
 },[staff?.id,weekDay,data.shifts,busy]);
 if(!staff)return null;
 const scheduleFor=date=>{const override=daily.find(row=>row.business_date===date);if(override)return {...override,source:'daily'};const template=weekly.find(row=>row.weekday===dateWeekday(date));return template?{...template,is_working:true,source:'weekly'}:{is_working:false,source:'none'};};
 const choose=date=>{if(date<today)return;setSelected([date]);const current=scheduleFor(date);setWorking(current.is_working);setStart(current.start_minute??600);setEnd(current.end_minute??1080);setNote(current.source==='daily'?(current.note||''):'');setError('');setNotice('');};
 const changeMonth=step=>{setMonth(value=>moveMonth(value,step));setSelected([]);setError('');setNotice('');};
 const saveDaily=async()=>{if(!selected.length||busy)return;setBusy(true);setError('');setNotice('');try{await rpc('spa_daily_shift_bulk_save',{p_staff:staff.id,p_dates:selected,p_is_working:working,p_start:Number(start),p_end:Number(end),p_note:note});await onReload();setNotice(`已同步 ${selected.length} 日排班，官網可預約時段已更新。`);}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 const restore=async()=>{if(!selected.length||busy)return;setBusy(true);setError('');setNotice('');try{await rpc('spa_daily_shift_bulk_delete',{p_staff:staff.id,p_dates:selected});await onReload();setNotice(`已讓 ${selected.length} 日恢復使用每週排班。`);}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 const saveWeekly=async()=>{if(busy)return;setBusy(true);setError('');setNotice('');try{await rpc('spa_weekly_shift_save',{p_staff:staff.id,p_weekday:weekDay,p_is_working:weekWorking,p_start:Number(weekStart),p_end:Number(weekEnd)});setWeekDirty(false);await onReload();setNotice(`每週${'日一二三四五六'[weekDay]}排班已更新。`);}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 return <section id="smart-roster" className="card roster-workspace">
  <div className="roster-heading"><div><p className="eyebrow">SMART ROSTER</p><h2>智能排班日曆</h2><p className="muted">可一次選多個日期，再統一套用上班時間；點已選日期即可取消。儲存後同步官網可預約時段。</p></div><label>排班人員<select aria-label="排班人員" disabled={busy} value={staff.id} onChange={e=>{setSelected([]);setStaffId(e.target.value);}}>{data.staff.filter(isCurrentStaff).map(s=><option key={s.id} value={s.id}>{s.name} · {s.job_title_name||s.title}</option>)}</select></label></div>
  <div className="roster-layout"><div>
   <div className="roster-month-nav"><button disabled={busy} aria-label="上個月" onClick={()=>changeMonth(-1)}>‹</button><strong>{month.replace('-',' 年 ')} 月</strong><button disabled={busy} aria-label="下個月" onClick={()=>changeMonth(1)}>›</button><button disabled={busy} onClick={()=>{setMonth(today.slice(0,7));choose(today);setPickerReset(value=>value+1);}}>今天</button></div>
   <RosterDatePicker key={`${staff.id}:${month}:${pickerReset}`} cells={cells} month={month} today={today} lastDate={dateAfter(366,today)} selected={selected} scheduleFor={scheduleFor} disabled={busy} onChange={dates=>{setSelected(dates);setError('');setNotice('');}}/>
   <div className="roster-legend"><span><i className="weekly"/>每週設定</span><span><i className="override"/>指定日期</span><span><i className="off"/>休班</span></div>
  </div><aside className="roster-editor">
   <div><p className="eyebrow">SELECTED DATES</p><h3>{!selected.length?'請先選擇日期':selected.length===1?selected[0]:`${selected[0]} ～ ${selected[selected.length-1]}`}</h3><p className="muted">已選 {selected.length} 日，沿用下方設定。未選日期不會變更。</p><button type="button" disabled={busy||selected.length!==1} onClick={()=>choose(selected[0])}>帶入所選單日班表</button></div>
   <Field label="排班狀態"><select disabled={!canManage||busy} value={String(working)} onChange={e=>setWorking(e.target.value==='true')}><option value="true">上班／開放預約</option><option value="false">休班／不開放預約</option></select></Field>
   {working&&<TimeRange start={start} end={end} setStart={setStart} setEnd={setEnd} disabled={!canManage||busy}/>}<Field label="備註"><input disabled={!canManage||busy} maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder={working?'例如：連續早班':'例如：排休'}/></Field>
   {error&&<p role="alert" className="alert">{error}</p>}{notice&&<p role="status" className="success">{notice}</p>}{canManage&&<div className="actions"><button className="primary" disabled={busy||!selected.length} onClick={saveDaily}>{busy?'儲存中…':'套用到所選日期'}</button><button disabled={busy||!selected.length} onClick={restore}>恢復每週設定</button></div>}
  </aside></div>
  <details className="roster-weekly"><summary><span><strong>固定每週排班</strong><small>展開設定星期模板</small></span><span>›</span></summary><div className="roster-weekly-body"><div className="roster-weekday-tabs">{[1,2,3,4,5,6,0].map(day=>{const shift=weekly.find(row=>row.weekday===day);return <button key={day} className={weekDay===day?'active':''} onClick={()=>setWeekDay(day)}><strong>週{'日一二三四五六'[day]}</strong><small>{shift?`${minuteLabel(shift.start_minute)}–${minuteLabel(shift.end_minute)}`:'休班'}</small></button>;})}</div><div className="roster-weekly-edit"><Field label="狀態"><select disabled={!canManage||busy} value={String(weekWorking)} onChange={e=>{setWeekDirty(true);setWeekWorking(e.target.value==='true');}}><option value="true">固定上班</option><option value="false">固定休班</option></select></Field>{weekWorking&&<TimeRange start={weekStart} end={weekEnd} setStart={value=>{setWeekDirty(true);setWeekStart(value);}} setEnd={value=>{setWeekDirty(true);setWeekEnd(value);}} disabled={!canManage||busy}/>} {canManage&&<button className="primary" disabled={busy} onClick={saveWeekly}>儲存每週設定</button>}</div></div></details>
 </section>;
}

function TimeRange({start,end,setStart,setEnd,disabled}){
 const choices=Array.from({length:97},(_,i)=>i*30);
 const changeStart=value=>{const next=Number(value);setStart(next);if(next>=end)setEnd(Math.min(2880,next+60));};
 return <div className="roster-time-range"><div className="roster-time-head"><span>拖動設定時間</span><strong>{minuteLabel(start)} — {minuteLabel(end)}</strong></div><label>開始<input disabled={disabled} type="range" min="0" max="1440" step="30" value={start} onChange={e=>changeStart(e.target.value)}/><select disabled={disabled} value={start} onChange={e=>changeStart(e.target.value)}>{choices.slice(0,49).map(n=><option key={n} value={n}>{minuteLabel(n)}</option>)}</select></label><label>結束<input disabled={disabled} type="range" min={Math.min(2880,start+30)} max="2880" step="30" value={end} onChange={e=>setEnd(Number(e.target.value))}/><select disabled={disabled} value={end} onChange={e=>setEnd(Number(e.target.value))}>{choices.filter(n=>n>start).map(n=><option key={n} value={n}>{minuteLabel(n)}</option>)}</select></label></div>;
}
function TimeOffEditor({row,saved}){const [start,setStart]=useState(''),[end,setEnd]=useState(''),[reason,setReason]=useState('');return <MutationForm action={()=>rpc('spa_time_off_save',{p_staff:row.id,p_start:`${start}:00+08:00`,p_end:`${end}:00+08:00`,p_reason:reason})} onSaved={saved}><p>{row.name} · 台灣時間</p><div className="form-grid"><Field label="開始"><input type="datetime-local" required value={start} onChange={e=>setStart(e.target.value)}/></Field><Field label="結束"><input type="datetime-local" required value={end} onChange={e=>setEnd(e.target.value)}/></Field><Field wide label="原因"><input required maxLength="500" value={reason} onChange={e=>setReason(e.target.value)}/></Field></div></MutationForm>}

export function CatalogOS({data,canManage,onReload}){
 const [section,setSection]=useState('services'),[modal,setModal]=useState(null),[selected,setSelected]=useState([]),[query,setQuery]=useState(''),[showArchived,setShowArchived]=useState(false),[error,setError]=useState(''),[bulkBusy,setBulkBusy]=useState(false);
 const rows=(section==='services'?data.services:data.products).filter(x=>(showArchived||x.status!=='archived')&&`${x.name} ${x.code||x.sku||''}`.toLowerCase().includes(query.toLowerCase()));
 const saved=async()=>{setModal(null);setSelected([]);await onReload();};
 const bulk=async action=>{if(!selected.length||bulkBusy)return;setBulkBusy(true);setError('');try{await rpc('spa_catalog_bulk',{p_kind:section==='services'?'service':'product',p_ids:selected,p_action:action,p_value:null});setSelected([]);await onReload();}catch(e){setError(errorText(e));}finally{setBulkBusy(false);}};
 const productChannel=row=>{const category=data.product_categories.find(item=>item.id===row.category_id),categoryAvailable=category?.active&&!category?.archived_at,published=row.website_visible&&row.store_visible,posSellable=row.status==='active'&&categoryAvailable&&Number(row.inventory)>0;return {categoryAvailable,published,posSellable};};
 return <>
  <div className="os-page-title"><div><h2>服務・商品・庫存</h2><p className="muted">45、90、120 分鐘為固定主療程；另外項目是官網第四個獨立大類。商品的生命週期、官網發布與 POS 可售狀態會分別顯示，價格、庫存與薪資仍共用同一份主資料。</p></div>{canManage&&<button className="primary" onClick={()=>setModal({kind:section==='services'?'service':'product',row:null})}>新增{section==='services'?'另外項目':'商品'}</button>}</div>
  <nav><button className={section==='services'?'active':''} onClick={()=>{setSection('services');setSelected([]);}}>服務項目</button><button className={section==='products'?'active':''} onClick={()=>{setSection('products');setSelected([]);}}>商品與庫存</button></nav>
  {section==='products'&&<ProductCategories categories={data.product_categories} products={data.products} canManage={canManage} onReload={onReload}/>}
  <div className="toolbar"><input aria-label="搜尋目錄" placeholder="搜尋名稱、代碼或 SKU" value={query} onChange={e=>setQuery(e.target.value)}/><label className="auto-refresh"><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/>顯示已封存</label>{canManage&&selected.length>0&&<><span className="badge">已選 {selected.length}</span><button disabled={bulkBusy} onClick={()=>bulk('publish')}>{section==='products'?'官網＋POS 上架':'上架'}</button><button disabled={bulkBusy} onClick={()=>bulk('unpublish')}>{section==='products'?'官網下架（保留 POS）':'隱藏'}</button><button disabled={bulkBusy} className="danger" onClick={()=>bulk('archive')}>封存</button></>}</div>
  {error&&<p className="alert" role="alert">{error}</p>}{!rows.length&&<Empty/>}
  <div className="table-wrap"><table><thead><tr>{canManage&&<th>選取</th>}<th>名稱</th><th>{section==='services'?'時間':'SKU'}</th><th>售價</th><th>{section==='services'?'預約／官網':'庫存'}</th>{section==='products'&&<th>銷售渠道</th>}<th>狀態</th>{canManage&&<th>操作</th>}</tr></thead><tbody>{rows.map(row=>{const channel=section==='products'?productChannel(row):null;return <tr key={row.id}>{canManage&&<td><input aria-label={`選取${row.name}`} type="checkbox" checked={selected.includes(row.id)} onChange={e=>setSelected(e.target.checked?[...selected,row.id]:selected.filter(id=>id!==row.id))}/></td>}<td><strong>{row.name}</strong><small className="table-sub">{row.category_code==='add_on'?'另外項目':(row.category_name||'未分類')}{row.name_en?` · ${row.name_en}`:''}</small></td><td>{section==='services'?`${row.duration_minutes} 分鐘 · 清潔提醒 ${row.buffer_minutes} 分鐘`:row.sku}</td><td>{money(row.price_cents)}</td><td>{section==='services'?`${row.category_code==='add_on'?'第四大類項目':(row.online_booking_enabled?'可預約':'不預約')}／${row.website_visible?'顯示':'隱藏'}`:<><span className={Number(row.inventory)<=Number(row.low_stock_threshold)?'alert-inline':''}>{row.inventory}</span> {row.unit_label||'件'}</>}</td>{channel&&<td><span className="badge">官網 {channel.published&&channel.categoryAvailable?'已上架':'隱藏'}</span> <span className="badge">POS {channel.posSellable?'可售':'不可售'}</span>{!channel.categoryAvailable&&<small className="table-sub alert-inline">分類已停用</small>}</td>}<td><span className="badge">{section==='products'?{active:'銷售中',draft:'草稿',archived:'封存'}[row.status]:{active:'上架',draft:'草稿',archived:'封存'}[row.status]}</span></td>{canManage&&<td><div className="actions"><button onClick={()=>setModal({kind:section==='services'?'service':'product',row})}>編輯</button>{section==='products'&&<button onClick={()=>setModal({kind:'inventory',row})}>調庫存</button>}<button className="danger" onClick={()=>setModal({kind:'delete',row,itemKind:section==='services'?'service':'product'})}>刪除</button></div></td>}</tr>;})}</tbody></table></div>
  {modal&&<Modal title={modal.kind==='inventory'?'庫存調整':modal.kind==='delete'?`刪除${modal.itemKind==='service'?'服務':'商品'}`:modal.kind==='service'?(modal.row?(modal.row.category_code==='add_on'?'編輯另外項目':'編輯主療程'):'新增另外項目'):`${modal.row?'編輯':'新增'}商品`} onClose={()=>setModal(null)}>{modal.kind==='service'&&<ServiceEditor row={modal.row} categories={data.service_categories} saved={saved}/>} {modal.kind==='product'&&<ProductEditor row={modal.row} categories={data.product_categories} saved={saved}/>} {modal.kind==='inventory'&&<InventoryEditor row={modal.row} saved={saved}/>} {modal.kind==='delete'&&<CatalogDelete row={modal.row} kind={modal.itemKind} saved={saved}/>}</Modal>}
 </>;
}

function ServiceEditor({row,categories,saved}){
 const mainCategories=categories.filter(c=>c.active&&/^duration_(45|90|120)$/.test(c.code)).sort((a,b)=>a.display_order-b.display_order);
 const addonCategory=categories.find(c=>c.active&&c.code==='add_on');
 const isAddon=!row||row.category_code==='add_on';
 const [f,setF]=useState(row?{...row,price:Number(row.price_cents)/100,member_price:row.member_price_cents==null?'':Number(row.member_price_cents)/100}:{code:'',name:'',name_en:'',category_id:addonCategory?.id||'',description:'',description_en:'',duration_minutes:60,buffer_minutes:0,price:0,member_price:'',image_url:'',status:'draft',online_booking_enabled:false,website_visible:false,display_order:0,website_content:{}});const set=(key,value)=>setF(v=>({...v,[key]:value}));
 const setCategory=id=>{const category=mainCategories.find(item=>item.id===id);setF(value=>({...value,category_id:id,duration_minutes:Number(category?.code.replace('duration_',''))||value.duration_minutes}));};
 const payload=()=>({...f,id:row?.id||'',category_id:isAddon?(addonCategory?.id||''):f.category_id,target_category_ids:[],online_booking_enabled:isAddon?false:f.online_booking_enabled,price_cents:cents(f.price),member_price_cents:f.member_price===''?'':cents(f.member_price),duration_minutes:Number(f.duration_minutes),buffer_minutes:Number(f.buffer_minutes),display_order:Number(f.display_order)});
 return <MutationForm action={()=>rpc('spa_service_save_v2',{p_payload:payload()})} onSaved={saved}><div className="form-grid"><Field label="中文名稱"><input required value={f.name} onChange={e=>set('name',e.target.value)}/></Field><Field label="英文名稱"><input value={f.name_en||''} onChange={e=>set('name_en',e.target.value)}/></Field><Field label="代碼"><input disabled={!!row} placeholder="留空自動建立" value={f.code||''} onChange={e=>set('code',e.target.value)}/></Field>{isAddon?<><Field label="項目類型"><input readOnly value="另外項目（獨立大類）"/></Field><Field label="項目時間（分鐘）"><input required type="number" min="15" max="480" step="1" value={f.duration_minutes} onChange={e=>set('duration_minutes',e.target.value)}/></Field></>:<><Field label="主療程分類"><select required value={f.category_id||''} onChange={e=>setCategory(e.target.value)}>{mainCategories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><Field label="療程時間（由分類決定）"><input readOnly value={`${f.duration_minutes} 分鐘`}/></Field></>}<Field label="清潔提醒（分鐘，不佔時段）"><input required type="number" min="0" max="180" step="1" value={f.buffer_minutes} onChange={e=>set('buffer_minutes',e.target.value)}/></Field><Field label="售價 NT$（元）"><input required type="number" min="0" step="0.01" value={f.price} onChange={e=>set('price',e.target.value)}/></Field><Field label="會員價 NT$（元）"><input type="number" min="0" step="0.01" value={f.member_price} onChange={e=>set('member_price',e.target.value)}/></Field><Field label="狀態"><select value={f.status} onChange={e=>set('status',e.target.value)}><option value="draft">草稿</option><option value="active">上架</option><option value="archived">封存</option></select></Field><Field label="分類內排序"><input type="number" step="1" value={f.display_order} onChange={e=>set('display_order',e.target.value)}/></Field>{!isAddon&&<Field label="線上預約"><select value={String(f.online_booking_enabled)} onChange={e=>set('online_booking_enabled',e.target.value==='true')}><option value="true">開放</option><option value="false">關閉</option></select></Field>}<Field label="官網顯示"><select value={String(f.website_visible)} onChange={e=>set('website_visible',e.target.value==='true')}><option value="true">顯示</option><option value="false">隱藏</option></select></Field><Field wide label="中文介紹"><textarea value={f.description||''} onChange={e=>set('description',e.target.value)}/></Field><Field wide label="英文介紹"><textarea value={f.description_en||''} onChange={e=>set('description_en',e.target.value)}/></Field><Field wide label="圖片網址"><input type="url" value={f.image_url||''} onChange={e=>set('image_url',e.target.value)}/></Field></div><WebsiteCardsEditor value={f.website_content||{}} onChange={value=>set('website_content',value)} service={f}/><p className="muted">{isAddon?'新建服務固定為另外項目，不會成為獨立預約療程；上架並開啟官網顯示後，統一出現在 45、90、120 分鐘之後的「另外項目」大類。':'45、90、120 分鐘主療程保留原本設定；歷史預約使用成交快照，不受後續編輯影響。'}</p></MutationForm>;
}

function WebsiteCardsEditor({value,onChange,service}){
 const languages=[['zh','中文'],['en','英文']];
 const cards=lang=>Array.isArray(value?.[lang])?value[lang]:[];
 const replace=(lang,next)=>onChange({...value,[lang]:next});
 const update=(lang,index,key,next)=>replace(lang,cards(lang).map((card,i)=>i===index?{...card,[key]:next}:card));
 const add=lang=>replace(lang,[...cards(lang),{stamp:'',name:'',sub:'',steps:[]}]);
 const remove=(lang,index)=>replace(lang,cards(lang).filter((_,i)=>i!==index));
 return <section className="catalog-presentation-editor"><div><h3>官網療程卡片</h3><p className="muted">沒有自訂卡片時，官網會依療程名稱、介紹與時間自動生成統一樣式；需要多個方子時可在這裡新增。</p></div>{languages.map(([lang,label])=><details key={lang} open={lang==='zh'}><summary>{label}卡片 <span className="badge">{cards(lang).length||'自動'}</span></summary><div className="catalog-presentation-list">{cards(lang).map((card,index)=><article className="card" key={index}><div className="catalog-presentation-title"><strong>{label}卡片 {index+1}</strong><button type="button" className="danger" onClick={()=>remove(lang,index)}>刪除卡片</button></div><div className="form-grid"><Field label="章字（1–2 字）"><input maxLength="2" value={card.stamp||''} onChange={e=>update(lang,index,'stamp',e.target.value)} placeholder="留空自動產生"/></Field><Field label="卡片標題"><input required value={card.name||''} onChange={e=>update(lang,index,'name',e.target.value)}/></Field><Field wide label="卡片副標"><input value={card.sub||''} onChange={e=>update(lang,index,'sub',e.target.value)}/></Field><Field wide label="療程步驟（每行一項）"><textarea value={(card.steps||[]).join('\n')} onChange={e=>update(lang,index,'steps',e.target.value.split('\n'))} placeholder={lang==='zh'?'頭肩頸按摩\n頭皮清潔\n手技收尾':'Head and neck massage\nScalp cleanse\nFinishing massage'}/></Field></div></article>)}<button type="button" onClick={()=>add(lang)}>＋ 新增{label}卡片</button>{!cards(lang).length&&<p className="muted">目前使用自動卡片：{lang==='zh'?(service.description||service.name||'尚未輸入內容'):(service.description_en||service.name_en||service.name||'No content yet')}</p>}</div></details>)}</section>;
}

function CatalogDelete({row,kind,saved}){const [confirmation,setConfirmation]=useState('');return <MutationForm action={()=>rpc('spa_catalog_delete',{p_kind:kind,p_id:row.id,p_confirmation:confirmation})} onSaved={saved} submit="確認刪除"><p><strong>{row.name}</strong></p><p className="alert">若已有預約、套票或訂單歷史，系統會安全封存並保留帳務；沒有歷史才會永久刪除。</p><Field label="輸入 DELETE 確認"><input required autoComplete="off" value={confirmation} onChange={e=>setConfirmation(e.target.value)} placeholder="DELETE"/></Field></MutationForm>}
function InventoryEditor({row,saved}){const [quantity,setQuantity]=useState(''),[reason,setReason]=useState('');return <MutationForm action={id=>rpc('spa_inventory_adjust',{p_request:id,p_product:row.id,p_delta:Number(quantity),p_reason:reason})} onSaved={saved}><p>{row.name} · 目前庫存 {row.inventory}</p><Field label="調整數量（增加為正數，扣除為負數）"><input required type="number" step="1" value={quantity} onChange={e=>setQuantity(e.target.value)}/></Field><Field label="原因"><textarea required maxLength="500" value={reason} onChange={e=>setReason(e.target.value)}/></Field></MutationForm>}

export function PayrollOS({data,staff,from,to,canManage,onReload,navigationContext,onNavigate}){
 const rules=data.rules.map(rule=>({...rule,name:payrollRuleDisplayName(rule)}));
 const activeRuleId=rules.filter(x=>x.status==='active'&&x.effective_from<=to).sort((a,b)=>b.effective_from.localeCompare(a.effective_from)||b.version_no-a.version_no)[0]?.id||rules.find(x=>x.status==='active')?.id||'';
 const [tab,setTab]=useState(navigationContext?.section==='history'?'history':'summary'),[modal,setModal]=useState(null),[rule,setRule]=useState(navigationContext?.rule_id||activeRuleId),[previewData,setPreviewData]=useState(null),[previewError,setPreviewError]=useState(''),[previewLoading,setPreviewLoading]=useState(true),[draftBusy,setDraftBusy]=useState(false),[draftNotice,setDraftNotice]=useState(''),[loadAttempt,setLoadAttempt]=useState(0);
 useEffect(()=>{if(['history','summary'].includes(navigationContext?.section))setTab(navigationContext.section);},[navigationContext]);
 const selected=rules.find(x=>x.id===rule),noticeRule=selected?.calculation_engine==='notice_v1';
 const noticeRangeInvalid=noticeRule&&(to<selected.effective_from||from.slice(0,7)!==to.slice(0,7));
 const contextStale=!!data.payroll_context_stale,previewKey=JSON.stringify([from,to,rule]),previewReady=!contextStale&&previewData?.key===previewKey&&previewData?.token===data.preview&&!previewLoading&&!previewError,previewAvailable=previewData?.key===previewKey&&!noticeRangeInvalid,preview=previewAvailable?previewData.rows:[];
 useEffect(()=>{setRule(navigationContext?.rule_id&&rules.some(row=>row.id===navigationContext.rule_id)?navigationContext.rule_id:activeRuleId);},[activeRuleId,navigationContext?.rule_id]);
 useEffect(()=>{let live=true;setPreviewError('');setDraftNotice('');setPreviewLoading(true);if(!rule||noticeRangeInvalid){setPreviewLoading(false);return;}payrollRead('spa_payroll_preview',{p_from:from,p_to:to,p_rule:rule}).then(rows=>{if(live)setPreviewData({key:previewKey,token:data.preview,rows});}).catch(error=>{if(live){setPreviewError(payrollLoadError(error,errorText));if(isInvalidSession(error)||error?.message?.includes('FORBIDDEN')){setPreviewData(null);void onReload();}}}).finally(()=>{if(live)setPreviewLoading(false);});return()=>{live=false;};},[rule,from,to,data.preview,noticeRangeInvalid,loadAttempt]);
 async function saveDraft(){if(!previewReady||!policyReady||draftBusy)return;setDraftBusy(true);setPreviewError('');try{await rpc('spa_payroll_run_save',{p_from:from,p_to:to,p_rule:rule,p_finalize:false});await onReload();setDraftNotice('薪資草稿已儲存。');}catch(e){setPreviewError(errorText(e));}finally{setDraftBusy(false);}}
 const [policyState,setPolicyState]=useState(null),[policyError,setPolicyError]=useState(''),[policyLoading,setPolicyLoading]=useState(false);
 const parentPolicyReady=data.selected_rule_id===rule&&data.period_start===from&&data.period_end===to;
 useEffect(()=>{let live=true;setPolicyError('');setPolicyLoading(!!rule&&!parentPolicyReady);if(!rule||parentPolicyReady)return;payrollRead('spa_payroll_context',{p_from:from,p_to:to,p_rule:rule}).then(value=>{if(live)setPolicyState({key:previewKey,token:data.preview,value});}).catch(e=>{if(live){setPolicyError(payrollLoadError(e,errorText));if(isInvalidSession(e)||e?.message?.includes('FORBIDDEN')){setPreviewData(null);void onReload();}}}).finally(()=>{if(live)setPolicyLoading(false);});return()=>{live=false;};},[rule,from,to,data.preview,parentPolicyReady,loadAttempt]);
 const policyReady=!contextStale&&(parentPolicyReady||(policyState?.key===previewKey&&policyState?.token===data.preview&&!policyError&&!policyLoading)),policyData=parentPolicyReady?{...data,rules}:policyReady?{...policyState.value,rules}:{...data,rules,compensation_profiles:[],rates:[],tiers:[]};
 const settlementRules=rules.filter(showSettlementVersion);
 const activeChoice=rules.find(item=>item.id===activeRuleId);
 const previousChoice=selected&&selected.id!==activeRuleId&&!showSettlementVersion(selected);
 const total=preview.reduce((sum,row)=>sum+Number(row.total_cents),0),serviceRevenue=preview.reduce((sum,row)=>sum+Number(row.service_sales_cents),0),commissionTotal=preview.reduce((sum,row)=>sum+Number(row.service_commission_cents)+Number(row.product_commission_cents)+Number(row.designated_bonus_cents)+Number(row.package_bonus_cents||0),0),adjustmentTotal=preview.reduce((sum,row)=>sum+Number(row.entered_bonus_cents??row.bonus_cents)+Number(row.allowance_cents)-Number(row.deduction_cents),0),settled=preview.reduce((n,row)=>n+Number(row.service_count),0),unsettled=preview.reduce((n,row)=>n+Number(row.unsettled_completed_count),0),warningCount=preview.filter(row=>row.commission_warning||row.overtime_warning).length;
 const monthStart=from.slice(0,7)+'-01',monthEnd=new Date(Date.UTC(Number(from.slice(0,4)),Number(from.slice(5,7)),0)).toISOString().slice(0,10),fullMonth=from===monthStart&&to===monthEnd,ordered=noticeRule||selected?.calculation_engine==='ordered_v2',classificationPending=preview.filter(row=>row.classification_pending),canFinalize=previewReady&&policyReady&&(!ordered||fullMonth)&&!classificationPending.length&&(!noticeRule||(selected.status==='active'&&selected.effective_from<=taipeiDate()&&rule===activeRuleId));
 const previewNoticeMonth=()=>{const month=selected.effective_from.slice(0,7);const [year,number]=month.split('-').map(Number);onNavigate?.('payroll',{from:month+'-01',to:new Date(Date.UTC(year,number,0)).toISOString().slice(0,10),section:'summary',rule_id:rule});};
 const saved=async()=>{setModal(null);await onReload();};
 const exportRows=()=>exportCSV(`薪資試算_${from}_${to}.csv`,preview.map(r=>({員工:r.employee,任職狀態:employmentStatusNames[r.employment_status]||r.employment_status,離職日:r.departed_on||'',職稱:r.role,聘僱:r.employment_type,薪酬基準:r.pay_basis,出勤分鐘:r.work_minutes,服務分鐘:r.service_minutes,完成堂數:r.completed_count,已結帳堂數:r.service_count,待結帳堂數:r.unsettled_completed_count,退款堂數:r.refunded_service_count,服務業績:r.service_sales_cents/100,商品業績:r.product_sales_cents/100,本薪:r.base_cents/100,療程提成:r.service_commission_cents/100,商品提成:r.product_commission_cents/100,指定獎金:r.designated_bonus_cents/100,課程券獎金:Number(r.package_bonus_cents||0)/100,加班費:r.overtime_cents/100,其他獎金:Number(r.entered_bonus_cents??r.bonus_cents)/100,津貼:r.allowance_cents/100,扣款:r.deduction_cents/100,應發合計:r.total_cents/100,警示:[r.commission_warning,r.overtime_warning].filter(Boolean).join('；')})));
 const titles={'notice-setup':'建立技師薪資制度草稿',profiles:'職稱薪資設定',attendance:'登錄出勤',overtime:'登錄加班',adjustment:'薪資加扣項',rule:'建立薪資制度版本','delete-rule':'刪除薪資制度版本',tiers:'職稱抽成階梯',rates:'加班倍率設定',finalize:'確認薪資結算',reopen:'重開薪資結算',detail:'薪資計算明細'};
 return <>
  <div className="os-page-title payroll-title"><div><p className="eyebrow">PAYROLL</p><h2>人員薪資與抽成</h2><p className="muted">{from} ～ {to} · 服務時數依實際技師的已完成單累計；抽成按已結帳實收。</p></div><div className="actions"><button disabled={!previewReady||!policyReady} onClick={exportRows}>匯出 CSV</button><button disabled={!previewReady||!policyReady} onClick={()=>exportPayrollXlsx({rows:preview,from,to,rule:selected,rates:policyData.rates,tiers:policyData.tiers,profiles:policyData.compensation_profiles}).catch(e=>globalThis.alert?.(errorText(e)))}>匯出 XLSX</button></div></div>
  <nav className="payroll-tabs" aria-label="薪資功能">
   {[['summary','薪資結算'],['time','工時與加扣'],['policy','制度設定'],['history','結算紀錄']].map(([id,label])=><button type="button" key={id} className={tab===id?'active':''} aria-current={tab===id?'page':undefined} onClick={()=>{if(id==='policy'&&!showSettlementVersion(selected)){const next=settlementRules.find(item=>item.status==='draft')||settlementRules[0];if(next)setRule(next.id);}setTab(id);}}>{label}</button>)}
  </nav>
  {(policyError||previewError)&&<div className="alert" role="alert"><span>{policyError?`制度載入失敗：${policyError}`:previewError}</span> <button type="button" disabled={previewLoading} onClick={()=>setLoadAttempt(value=>value+1)}>重新載入薪資</button></div>}
  {(!previewReady||!policyReady)&&previewAvailable&&<p role="status" className="payroll-notice">目前保留同一期間上次成功的試算，尚未更新；完成核對前暫停匯出與結算。{contextStale&&<button type="button" onClick={()=>onReload()}>重新載入薪資</button>}</p>}
  {previewLoading&&<p role="status" className="muted">正在核對本期薪資…</p>}{draftNotice&&<p role="status" className="success">{draftNotice}</p>}
  {tab==='summary'&&<section className="payroll-panel">
   <div className="card payroll-command"><div><span className="payroll-command-label">目前制度</span><strong>{selected?(showSettlementVersion(selected)?`v${selected.version_no} · ${selected.name}`:selected.name):'尚未設定'}</strong><small>{payrollRuleStatus(selected,taipeiDate())} · {selected?.effective_from||'—'}</small></div><Field label="試算版本"><select value={rule} onChange={e=>setRule(e.target.value)}>{activeChoice&&!showSettlementVersion(activeChoice)&&<option value={activeChoice.id}>目前生效制度</option>}{previousChoice&&<option value={selected.id}>歷史結算使用制度</option>}{settlementRules.map(item=><option key={item.id} value={item.id}>v{item.version_no} · {item.name}{item.status==='draft'?'（草稿）':''}</option>)}</select></Field>{canManage&&<div className="actions"><button onClick={()=>setModal({kind:'adjustment'})}>加扣項</button><button disabled={!previewReady||!policyReady||draftBusy} onClick={saveDraft}>{draftBusy?'儲存中…':'儲存草稿'}</button><button disabled={!canFinalize||draftBusy} className="primary" onClick={()=>setModal({kind:'finalize'})}>確認結算</button></div>}</div>
   {noticeRangeInvalid&&<div className="payroll-notice"><span>請選單一月份試算。此制度自 {selected.effective_from.slice(0,7)} 適用。</span><button onClick={previewNoticeMonth}>試算生效月份</button></div>}
   {noticeRule&&selected.status==='draft'&&<p className="payroll-notice">草稿僅供試算，請在「制度設定」核對後啟用。</p>}
   {ordered&&!fullMonth&&!noticeRangeInvalid&&<div className="payroll-notice"><span>目前是區間試算；新制度需完整自然月才能正式結算。資格與級距仍按所屬月份計算。</span><button onClick={()=>onNavigate?.('payroll',{from:monthStart,to:monthEnd,section:'summary',rule_id:rule})}>切換 {monthStart.slice(0,7)} 全月</button></div>}
   {!!classificationPending.length&&<div className="payroll-notice"><span>{classificationPending.length} 位人員尚未完成新職稱對應，不能按新制度結算。請依實際任職選擇職稱，不能由舊名稱猜測職級。</span>{canManage&&<button onClick={()=>noticeRule?setTab('policy'):onNavigate?.('team')}>前往人員設定</button>}</div>}
   {previewAvailable&&<><div className="payroll-kpis"><article className="card"><span>本期應發</span><strong>{money(total)}</strong><small>本期加扣淨額 {adjustmentTotal>=0?'+':''}{money(adjustmentTotal)}</small></article><article className="card"><span>計抽服務營業額</span><strong>{money(serviceRevenue)}</strong></article><article className="card"><span>抽成與指定客</span><strong>{money(commissionTotal)}</strong></article><article className={`card ${unsettled||warningCount?'needs-attention':''}`}><span>待處理</span><strong>{unsettled+warningCount}</strong><small>{unsettled} 堂待結帳 · {warningCount} 個警示</small></article></div>
   {(unsettled>0||warningCount>0)&&<div className="payroll-notice">{unsettled>0&&<span>{unsettled} 堂完成服務尚未結帳，不會提前計薪。</span>}{warningCount>0&&<span>{warningCount} 位人員有出勤或加班警示。</span>}</div>}
   <PayrollSettlementList readOnly={!previewReady||!policyReady} rows={preview} total={total} from={from} to={to} ruleId={rule} onDetail={row=>setModal({kind:'detail',row})}/>
   </>}{!previewAvailable&&!noticeRangeInvalid&&<p role="status">{previewError?'薪資尚未載入，請重新載入後再核對；目前沒有顯示零元試算。':'正在準備薪資試算資料…'}</p>}
   <p className="muted payroll-footnote">點選「明細」可核對預約、POS 服務、商品銷售與實際技師歸屬；離職人員只在仍需結算的期間顯示。</p>
  </section>}
  {tab==='time'&&<PayrollTimePanel data={data} canManage={canManage} open={kind=>setModal({kind})}/>}
  {tab==='policy'&&<>
   <div className="card payroll-command">
    <Field label="制度版本"><select value={rule} onChange={event=>setRule(event.target.value)}>{selected&&!showSettlementVersion(selected)&&<option value={selected.id}>歷史結算使用制度（唯讀）</option>}{settlementRules.map(item=><option key={item.id} value={item.id}>v{item.version_no} · {item.name}{item.status==='draft'?'（草稿）':''}</option>)}</select></Field>
    {canManage&&!rules.some(item=>item.calculation_engine==='notice_v1'&&item.status==='draft')&&<button className="primary" onClick={()=>setModal({kind:'notice-setup'})}>建立 03-1 制度草稿</button>}
   </div>
   {noticeRule?<PayrollNoticeEditor rule={selected} staff={staff} canManage={canManage} onReload={onReload} onPreview={previewNoticeMonth} onManageStaff={()=>onNavigate?.('team')} inUse={data.runs?.some(run=>run.rule_version_id===rule)} onDelete={()=>setModal({kind:'delete-rule',rule:selected})}/>
    :<PayrollPolicyPanel data={policyData} rule={selected} canManage={canManage} onSelect={setRule} open={(kind,extra={})=>{if(['profiles','tiers','rates'].includes(kind)&&!policyReady)return;setModal({kind,...extra});}}/>}
  </>}
  {tab==='history'&&<PayrollHistory runs={data.runs||[]} canManage={canManage} open={run=>setModal({kind:'reopen',run})} navigationContext={navigationContext} inspect={run=>{onNavigate?.('payroll',{from:run.period_start,to:run.period_end,section:'summary',rule_id:run.rule_version_id});}}/>}
  {modal&&<Modal title={titles[modal.kind]} onClose={()=>setModal(null)}>
   {modal.kind==='notice-setup'&&<PayrollNoticeSetup month={from.slice(0,7)} saved={async id=>{await saved();setRule(id);}}/>}
   {modal.kind==='profiles'&&<PayrollPolicyEditor data={policyData} rule={selected} saved={saved}/>}
   {modal.kind==='attendance'&&<TimeEntryForm staff={staff} saved={saved}/>}
   {modal.kind==='overtime'&&<OvertimeForm staff={staff} saved={saved}/>}
   {modal.kind==='adjustment'&&<AdjustmentForm staff={staff} from={from} to={to} saved={saved}/>}
   {modal.kind==='rule'&&<RuleForm current={rules.find(x=>x.id===activeRuleId)} saved={saved}/>}
   {modal.kind==='delete-rule'&&<PayrollRuleDeleteForm rule={modal.rule} saved={saved}/>}
   {modal.kind==='tiers'&&<PayrollComponentsForm rule={selected} data={policyData} saved={saved} section="tiers"/>}
   {modal.kind==='rates'&&<PayrollComponentsForm rule={selected} data={policyData} saved={saved} section="rates"/>}
   {modal.kind==='detail'&&<PayrollSources staffId={modal.row.staff_id} from={from} to={to} ruleId={rule} expectedRow={modal.row} canManage={canManage} onChanged={onReload}/>}
   {modal.kind==='finalize'&&<MutationForm action={()=>rpc('spa_payroll_run_save',{p_from:from,p_to:to,p_rule:rule,p_finalize:true})} onSaved={saved} submit="確認結算並鎖定"><p>將鎖定 {from} ～ {to} 的薪資，共 {preview.length} 人、{money(total)}。</p><p className="alert">鎖定後需要填寫原因才能重開，歷史計算會保留。</p></MutationForm>}
   {modal.kind==='reopen'&&<ReopenForm run={modal.run} saved={saved}/>}
  </Modal>}
 </>;
}


function PayrollTimePanel({data,canManage,open}){
 const entries=(data.time_entries||[]).slice(0,10),overtime=(data.overtime||[]).slice(0,10),adjustments=(data.adjustments||[]).slice(0,10);
 const worked=row=>Math.max(0,Math.floor((new Date(row.ended_at)-new Date(row.started_at))/60000)-Number(row.break_minutes||0));
 return <section className="payroll-panel"><div className="payroll-section-head"><div><h2>工時與加扣</h2><p className="muted">出勤決定時薪與資格；服務時數由已完成療程自動累計。</p></div>{canManage&&<div className="actions"><button className="primary" onClick={()=>open('attendance')}>登錄出勤</button><button onClick={()=>open('overtime')}>登錄加班</button><button onClick={()=>open('adjustment')}>加扣項</button></div>}</div><div className="payroll-record-grid"><article className="card"><h3>最近出勤</h3>{!entries.length?<Empty>本期尚無出勤紀錄。</Empty>:<div className="table-wrap"><table><thead><tr><th>日期</th><th>人員</th><th>時數</th></tr></thead><tbody>{entries.map(row=><tr key={row.id}><td>{row.work_date}</td><td>{row.employee}</td><td>{(worked(row)/60).toFixed(1)} h</td></tr>)}</tbody></table></div>}</article><article className="card"><h3>最近加班</h3>{!overtime.length?<Empty>本期尚無加班紀錄。</Empty>:<div className="table-wrap"><table><thead><tr><th>日期</th><th>人員</th><th>類型／時數</th></tr></thead><tbody>{overtime.map(row=><tr key={row.id}><td>{row.work_date}</td><td>{row.employee}</td><td>{overtimeNames[row.overtime_type]} · {(Number(row.minutes)/60).toFixed(1)} h</td></tr>)}</tbody></table></div>}</article><article className="card"><h3>本期加扣</h3>{!adjustments.length?<Empty>本期尚無加扣項。</Empty>:<div className="table-wrap"><table><thead><tr><th>日期</th><th>人員</th><th>類型</th><th>金額</th></tr></thead><tbody>{adjustments.map(row=><tr key={row.id}><td>{row.period_start}</td><td>{row.employee}</td><td>{{bonus:'獎金',allowance:'津貼',deduction:'扣款',designated_bonus:'指定客（列入抽成）'}[row.kind]||row.kind}</td><td>{row.kind==='deduction'?'-':'+'}{money(row.amount_cents)}</td></tr>)}</tbody></table></div>}</article></div></section>;
}

function PayrollPolicyPanel({data,rule,canManage,open,onSelect}){
 const activeTiers=(data.tiers||[]).filter(row=>row.rule_version_id===rule?.id),profileCount=(data.compensation_profiles||[]).length;
 const policy=(code,label,summary)=>{const tiers=activeTiers.filter(row=>row.employment_type_code===code),rates=tiers.map(row=>Number(row.rate_bps)/100),starts=tiers.filter(row=>row.metric==='service_minutes'&&Number(row.rate_bps)>0).map(row=>Number(row.threshold_from)/60);return {code,label,summary,count:tiers.length,range:rates.length?`${Math.min(...rates)}%–${Math.max(...rates)}%`:'使用職稱基本比例',start:starts.length?`${Math.min(...starts)} 小時起算`:'按堂數／業績'};};
 const cards=[policy('full_time','正職','正職技師 · 依所選版本與職級計算'),policy('part_time','兼職','兼職技師 · 出勤資格與服務級距分開'),policy('contractor','承攬','承攬技師 · 普通抽成與自帶客分開')];
 return <section className="payroll-panel"><article className="card payroll-policy-hero"><div><span className="badge">{rule?.status==='active'?'啟用中':'歷史版本'}</span><h2>{rule?`v${rule.version_no} · ${rule.name}`:'尚未建立制度'}</h2><p>{rule?`${rule.effective_from} 生效 · 月薪換算時薪除數 ${rule.hourly_divisor}`:''}</p></div>{canManage&&<button className="primary" onClick={()=>open('rule')}>＋ 建立新版本</button>}</article><div className="payroll-version-list card"><div className="payroll-section-head"><div><h3>制度版本</h3><p className="muted">新版本複製當前職稱薪酬、抽成階梯與加班倍率；歷史版本及結算快照保留。</p></div></div>{data.rules.filter(showSettlementVersion).map(item=>{const inUse=(data.runs||[]).some(run=>run.rule_version_id===item.id);return <div className={`payroll-version-row ${item.id===rule?.id?'selected':''}`} key={item.id}><button type="button" className="payroll-version-select" onClick={()=>onSelect(item.id)}><span className="badge">v{item.version_no}</span><span><strong>{item.name}</strong><small>{item.effective_from} · {item.status==='active'?'啟用中':'歷史版本'}{inUse?' · 已有結算':''}</small></span></button>{canManage&&item.status!=='active'&&<button type="button" className="danger" disabled={inUse} title={inUse?'已有薪資結算，不能刪除':''} onClick={()=>open('delete-rule',{rule:item})}>{inUse?'保留':'刪除'}</button>}</div>;})}</div><div className="payroll-policy-grid">{cards.map(item=><article className="card" key={item.code}><span className="payroll-policy-index">{item.label}</span><h3>{item.summary}</h3><p><strong>{item.range}</strong></p><p className="muted">{item.start} · {item.count} 條職稱階梯</p></article>)}</div><div className="payroll-settings-grid"><article className="card"><h3>1 · 職稱薪資</h3><p>底薪／時薪、商品提成、指定客比例和資格門檻。</p><small>{profileCount} 組職稱 × 聘僱設定</small>{canManage&&<button disabled={rule?.status!=='active'||!profileCount||rule?.calculation_engine!=='ordered_v2'} className="primary" onClick={()=>open('profiles')}>編輯職稱薪資</button>}</article><article className="card"><h3>2 · 抽成階梯</h3><p>正職、兼職與承攬的時數／堂數級距。</p><small>七階技師／兼職／承攬；商品另按成交比例</small>{canManage&&rule?.status==='active'&&<button className="primary" onClick={()=>open('tiers')}>編輯抽成表</button>}</article><article className="card"><h3>3 · 加班制度</h3><p>平日、休息日及假日的分鐘區間與倍率。</p><small>一般月上限 {Number(rule?.monthly_overtime_limit_minutes||0)/60} 小時</small>{canManage&&rule?.status==='active'&&<button className="primary" onClick={()=>open('rates')}>編輯加班倍率</button>}</article></div><p className="muted payroll-footnote">上方比例來自所選版本。文件初始值：正職月薪 NT$30,000、前 65 服務小時不計普通抽成；兼職 NT$220／小時、核准出勤滿 40 小時且服務超過 40 小時才累進；承攬合作累計前 100 堂 30%、之後 40%，自帶客 50%。店主可調整啟用版本，實際數值以職稱設定與階梯為準。</p></section>;
}

function PayrollHistory({runs,canManage,open,inspect,navigationContext}){
 const [contextEnabled,setContextEnabled]=useState(true);useEffect(()=>setContextEnabled(true),[navigationContext]);
 const matching=runs.filter(run=>!contextEnabled||navigationContext?.section!=='history'||((!navigationContext.status||run.status===navigationContext.status)&&(!navigationContext.needs_recalculation||run.needs_recalculation)&&(!navigationContext.from||run.period_end>=navigationContext.from)&&(!navigationContext.to||run.period_start<=navigationContext.to)));
 return <section className="payroll-panel"><div className="payroll-section-head"><div><h2>結算紀錄</h2><p className="muted">鎖定後的薪資保留人員、制度與計算快照。</p></div></div>{contextEnabled&&navigationContext?.section==='history'&&<p className="muted">首頁待辦 · {matching.length} 筆 <button onClick={()=>setContextEnabled(false)}>查看全部結算</button></p>}{!matching.length?<Empty>尚無符合篩選的結算紀錄。</Empty>:<div className="card table-wrap"><table><thead><tr><th>期間</th><th>狀態</th><th>鎖定時間</th><th></th></tr></thead><tbody>{matching.map(run=><tr key={run.id}><td><strong>{run.period_start} ～ {run.period_end}</strong></td><td><span className="badge">{run.status==='finalized'?'已鎖定':run.needs_recalculation?'草稿 · 需重新試算':'草稿'}</span></td><td>{run.finalized_at?dateTime(run.finalized_at):'—'}</td><td><button type="button" onClick={()=>inspect(run)}>核對原週期</button>{canManage&&run.status==='finalized'&&<button onClick={()=>open(run)}>重開</button>}</td></tr>)}</tbody></table></div>}</section>;
}

function TimeEntryForm({staff,saved}){
 const people=staff.filter(x=>x.active&&!x.archived_at),[person,setPerson]=useState(people[0]?.id||''),[date,setDate]=useState(taipeiDate()),[start,setStart]=useState('10:00'),[end,setEnd]=useState('18:00'),[breakMinutes,setBreakMinutes]=useState(60),[note,setNote]=useState('');
 const stamp=value=>`${date}T${value}:00+08:00`;
 return <MutationForm action={()=>rpc('spa_time_entry_save',{p_id:null,p_staff:person,p_work_date:date,p_started_at:stamp(start),p_ended_at:stamp(end),p_break_minutes:Number(breakMinutes),p_note:note})} onSaved={saved}><Field label="員工"><select required value={person} onChange={e=>setPerson(e.target.value)}>{people.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><div className="form-grid"><Field label="出勤日期"><input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="上班時間"><input required type="time" value={start} onChange={e=>setStart(e.target.value)}/></Field><Field label="下班時間"><input required type="time" value={end} onChange={e=>setEnd(e.target.value)}/></Field><Field label="休息分鐘"><input required type="number" min="0" max="720" step="1" value={breakMinutes} onChange={e=>setBreakMinutes(e.target.value)}/></Field></div><Field label="備註"><textarea value={note} onChange={e=>setNote(e.target.value)}/></Field><p className="muted">出勤小時用於兼職基本工資和提成資格；服務小時只取已完成、已結帳且未退款的療程，兩者分開計算。</p></MutationForm>;
}
function OvertimeForm({staff,saved}){const people=staff.filter(x=>x.active&&!x.archived_at),[person,setPerson]=useState(people[0]?.id||''),[date,setDate]=useState(taipeiDate()),[type,setType]=useState('weekday'),[minutes,setMinutes]=useState(60),[reason,setReason]=useState('');return <MutationForm action={()=>rpc('spa_overtime_save',{p_staff:person,p_date:date,p_type:type,p_minutes:Number(minutes),p_reason:reason})} onSaved={saved}><Field label="員工"><select required value={person} onChange={e=>setPerson(e.target.value)}>{people.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><Field label="日期"><input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="加班類型"><select value={type} onChange={e=>setType(e.target.value)}>{Object.entries(overtimeNames).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></Field><Field label="分鐘"><input required type="number" min="1" max="720" value={minutes} onChange={e=>setMinutes(e.target.value)}/></Field><Field label="原因"><textarea required value={reason} onChange={e=>setReason(e.target.value)}/></Field></MutationForm>}
function AdjustmentForm({staff,from,to,saved}){
 const people=staff.filter(x=>['active','departed'].includes(x.employment_status||(x.active?'active':'inactive'))&&!x.archived_at),today=taipeiDate(),initialDate=today>=from&&today<=to?today:from;
 const [person,setPerson]=useState(people[0]?.id||''),[date,setDate]=useState(initialDate),[kind,setKind]=useState('bonus'),[amount,setAmount]=useState(''),[note,setNote]=useState('');
 return <MutationForm action={()=>rpc('spa_payroll_adjustment_save',{p_staff:person,p_period:date,p_kind:kind,p_cents:cents(amount),p_note:note})} onSaved={saved}><Field label="員工"><select required value={person} onChange={e=>setPerson(e.target.value)}>{people.map(x=><option key={x.id} value={x.id}>{x.name}{x.employment_status==='departed'?'（已離職）':''}</option>)}</select></Field><Field label="計入日期"><input required type="date" min={from} max={to} value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="類型"><select value={kind} onChange={e=>setKind(e.target.value)}><option value="bonus">獎金（列入加扣）</option><option value="allowance">津貼（列入加扣）</option><option value="deduction">扣款（列入加扣）</option><option value="designated_bonus">指定客獎金（列入抽成）</option></select></Field><Field label="金額 NT$"><input required type="number" min="0" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></Field><Field label="說明"><textarea required value={note} onChange={e=>setNote(e.target.value)}/></Field><p className="muted">獎金、津貼和扣款顯示在「加班／加扣」；指定客獎金顯示在「抽成」的指定項。儲存後立即重算所選日期範圍。</p></MutationForm>;
}
function PayrollComponentsForm({rule,data,saved,section='tiers'}){
 const metricNames={service_minutes:'服務時數（小時）',service_count:'服務堂數',service_sales_cents:'服務業績（NT$）',product_sales_cents:'商品業績（NT$）'};
 const profiles=(data.compensation_profiles||[]).filter(x=>x.work_category==='technician'&&!x.legacy),[scope,setScope]=useState(()=>profiles[0]?`${profiles[0].job_title_id}|${profiles[0].employment_type_code}`:'');
 const [scopeTitle,scopeEmployment]=scope.split('|');
 const [rates,setRates]=useState(data.rates.filter(x=>x.rule_version_id===rule.id).map(x=>({...x,multiplier_percent:Number(x.multiplier_bps)/100})));
 const displayThreshold=(metric,value)=>['service_sales_cents','product_sales_cents'].includes(metric)?Number(value)/100:metric==='service_minutes'?Number(value)/60:Number(value);
 const [tiers,setTiers]=useState(data.tiers.filter(x=>x.rule_version_id===rule.id).map(x=>({...x,calculation_mode:x.calculation_mode||'progressive',threshold_from_value:displayThreshold(x.metric,x.threshold_from),threshold_to_value:x.threshold_to==null?'':displayThreshold(x.metric,x.threshold_to),rate_percent:Number(x.rate_bps)/100})));
 const changeRate=(index,key,value)=>setRates(rows=>rows.map((row,i)=>i===index?{...row,[key]:value}:row));
 const changeTier=(index,key,value)=>setTiers(rows=>rows.map((row,i)=>i===index?{...row,[key]:value}:row));
 const addRate=()=>setRates(rows=>[...rows,{employment_type_code:'full_time',overtime_type:'weekday',start_minute:0,end_minute:120,multiplier_percent:134}]);
 const addTier=()=>setTiers(rows=>[...rows,{job_title_id:scopeTitle,employment_type_code:scopeEmployment,metric:scopeEmployment==='contractor'?'service_count':'service_minutes',calculation_mode:'progressive',threshold_from_value:0,threshold_to_value:'',rate_percent:0,service_category_id:null}]);
 const payloadRates=rates.map(({employment_type_code,overtime_type,start_minute,end_minute,multiplier_percent})=>({employment_type_code,overtime_type,start_minute:Number(start_minute),end_minute:Number(end_minute),multiplier_bps:Math.round(Number(multiplier_percent)*100)}));
 const payloadTiers=tiers.map(row=>{const scale=['service_sales_cents','product_sales_cents'].includes(row.metric)?100:row.metric==='service_minutes'?60:1;return {job_title_id:row.job_title_id,employment_type_code:row.employment_type_code,metric:row.metric,calculation_mode:row.calculation_mode||'progressive',threshold_from:Math.round(Number(row.threshold_from_value)*scale),threshold_to:row.threshold_to_value===''?null:Math.round(Number(row.threshold_to_value)*scale),rate_bps:Math.round(Number(row.rate_percent)*100),service_category_id:row.service_category_id||null};});
 const visible=tiers.map((row,index)=>({...row,index})).filter(row=>row.job_title_id===scopeTitle&&row.employment_type_code===scopeEmployment),employmentName=code=>data.employment_types?.find(x=>x.code===code)?.name||code;
 const hints={full_time:'預設：前 65 服務小時由底薪涵蓋，第 66 小時起每 10 小時一個累進區間，最高 35%。',part_time:'預設：核准出勤滿 40 小時，前 40 服務小時不抽成，後段按 5%～30% 累進。',contractor:'預設：合作期間累計前 100 堂 30%，第 101 堂起 40%；自帶客另採 50%。'};
 return <MutationForm action={()=>rpc('spa_payroll_components_save_v2',{p_rule:rule.id,p_rates:payloadRates,p_tiers:payloadTiers})} onSaved={saved} submit={section==='rates'?'儲存加班倍率':'儲存抽成表'}>
  <div className="payroll-editor-heading"><div><span className="badge">v{rule.version_no}</span><strong>{rule.name}</strong></div><small>修改只影響此啟用版本；歷史結算保留原快照。</small></div>
  {section==='rates'&&<><p className="payroll-form-hint">按加班類型和聘僱方式設定分鐘區間。134% 代表 1.34 倍。</p><div className="payroll-editor-actions"><strong>加班倍率區間</strong><button type="button" onClick={addRate}>新增倍率</button></div><div className="table-wrap"><table className="payroll-editor-table"><thead><tr><th>聘僱</th><th>加班類型</th><th>分鐘區間</th><th>倍率</th><th></th></tr></thead><tbody>{rates.map((row,index)=><tr key={index}><td><select aria-label="倍率聘僱類型" value={row.employment_type_code} onChange={e=>changeRate(index,'employment_type_code',e.target.value)}>{data.employment_types.map(x=><option key={x.code} value={x.code}>{x.name}</option>)}</select></td><td><select aria-label="倍率加班類型" value={row.overtime_type} onChange={e=>changeRate(index,'overtime_type',e.target.value)}>{Object.entries(overtimeNames).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></td><td><div className="payroll-range-input"><input aria-label="開始分鐘" type="number" min="0" max="719" value={row.start_minute} onChange={e=>changeRate(index,'start_minute',e.target.value)}/><span>–</span><input aria-label="結束分鐘" type="number" min="1" max="720" value={row.end_minute} onChange={e=>changeRate(index,'end_minute',e.target.value)}/></div></td><td><div className="payroll-suffix-input"><input aria-label="加班倍率" type="number" min="0" max="1000" step="0.01" value={row.multiplier_percent} onChange={e=>changeRate(index,'multiplier_percent',e.target.value)}/><span>%</span></div></td><td><button type="button" className="danger" onClick={()=>setRates(rows=>rows.filter((_,i)=>i!==index))}>刪除</button></td></tr>)}</tbody></table></div></>}
  {section==='tiers'&&<><Field label="職稱 × 聘僱類型"><select value={scope} onChange={e=>setScope(e.target.value)}>{profiles.map(x=><option key={`${x.job_title_id}-${x.employment_type_code}`} value={`${x.job_title_id}|${x.employment_type_code}`}>{x.job_title_name} · {x.employment_type_name}</option>)}</select></Field><p className="payroll-form-hint">{hints[scopeEmployment]||'設定此組合的抽成區間。'} 累進表示只計算落在該區間的服務收入。</p><div className="payroll-editor-actions"><strong>抽成級距</strong><button type="button" onClick={addTier}>新增一階</button></div>{!visible.length?<Empty>此組合缺少階梯，請新增連續完整級距或在職稱薪資改用固定比例。</Empty>:<div className="table-wrap"><table className="payroll-editor-table"><thead><tr><th>計算依據</th><th>區間</th><th>比例</th><th>方式</th><th></th></tr></thead><tbody>{visible.map(row=><tr key={row.id||row.index}><td><select value={row.metric} onChange={e=>changeTier(row.index,'metric',e.target.value)}>{Object.entries(metricNames).filter(([id])=>rule.calculation_engine!=='ordered_v2'||id===(scopeEmployment==='contractor'?'service_count':'service_minutes')).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></td><td><div className="payroll-range-input"><input aria-label="階梯起點" type="number" min="0" step="0.01" value={row.threshold_from_value} onChange={e=>changeTier(row.index,'threshold_from_value',e.target.value)}/><span>–</span><input aria-label="階梯終點" type="number" min="0" step="0.01" placeholder="以上" value={row.threshold_to_value} onChange={e=>changeTier(row.index,'threshold_to_value',e.target.value)}/></div></td><td><div className="payroll-suffix-input"><input aria-label="提成百分比" type="number" min="0" max="100" step="0.01" value={row.rate_percent} onChange={e=>changeTier(row.index,'rate_percent',e.target.value)}/><span>%</span></div></td><td><select aria-label="計算方式" value={row.calculation_mode||'progressive'} onChange={e=>changeTier(row.index,'calculation_mode',e.target.value)}><option value="progressive">累進</option>{rule.calculation_engine!=='ordered_v2'&&<option value="flat">整段</option>}</select></td><td><button type="button" className="danger" onClick={()=>setTiers(rows=>rows.filter((_,i)=>i!==row.index))}>刪除</button></td></tr>)}</tbody></table></div>}<p className="muted">服務時數輸入小時、堂數輸入整數、業績輸入 NT$ 元。</p></>}
 </MutationForm>;
}
function RuleForm({current,saved}){const [name,setName]=useState(current?`${current.name}（新版本）`:'技師薪資制度'),[date,setDate]=useState(taipeiDate()),[divisor,setDivisor]=useState(current?.hourly_divisor||240),[include,setInclude]=useState(current?.include_regular_commission??true),[monthly,setMonthly]=useState((current?.monthly_overtime_limit_minutes||2760)/60),[agreed,setAgreed]=useState((current?.agreed_monthly_limit_minutes||3240)/60),[quarter,setQuarter]=useState((current?.quarterly_overtime_limit_minutes||8280)/60);return <MutationForm action={()=>rpc('spa_payroll_rule_create',{p_name:name,p_effective:date,p_divisor:Number(divisor),p_include_commission:include,p_monthly_limit:Number(monthly)*60,p_agreed_limit:Number(agreed)*60,p_quarter_limit:Number(quarter)*60})} onSaved={saved} submit="建立並啟用新版本"><p className="muted">建立後會自動啟用新版本，並把目前版本轉為歷史版本；現有結算快照不會改變。</p><Field label="版本名稱"><input required maxLength="120" value={name} onChange={e=>setName(e.target.value)}/></Field><Field label="生效日（立即啟用，不能預約未來）"><input required type="date" max={taipeiDate()} value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="月薪換算時薪除數"><input type="number" min="1" value={divisor} onChange={e=>setDivisor(e.target.value)}/></Field><Field label="時薪基數包含經常性提成與指定客獎金"><select value={String(include)} onChange={e=>setInclude(e.target.value==='true')}><option value="true">包含</option><option value="false">不包含</option></select></Field><Field label="一般月上限（小時）"><input type="number" min="1" value={monthly} onChange={e=>setMonthly(e.target.value)}/></Field><Field label="勞資會議月上限（小時）"><input type="number" min="1" value={agreed} onChange={e=>setAgreed(e.target.value)}/></Field><Field label="季度上限（小時）"><input type="number" min="1" value={quarter} onChange={e=>setQuarter(e.target.value)}/></Field><p className="muted">預設對應試算表：除數 240、一般月上限 46 小時、同意上限 54 小時、季度上限 138 小時。新版本會複製現行職稱薪酬、倍率與提成級距。</p></MutationForm>}
function PayrollRuleDeleteForm({rule,saved}){const [confirmation,setConfirmation]=useState('');return <MutationForm action={()=>rpc('spa_payroll_rule_delete',{p_rule:rule.id,p_confirmation:confirmation})} onSaved={saved} submit="確認刪除版本"><p><strong>v{rule.version_no} · {rule.name}</strong></p><p className="alert">只可刪除未啟用且沒有薪資結算記錄的版本。此操作會同時刪除該版本的倍率與抽成級距。</p><Field label="輸入 DELETE 確認"><input required autoComplete="off" value={confirmation} onChange={e=>setConfirmation(e.target.value)} placeholder="DELETE"/></Field></MutationForm>}
function ReopenForm({run,saved}){const [reason,setReason]=useState('');return <MutationForm action={()=>rpc('spa_payroll_reopen',{p_run:run.id,p_reason:reason})} onSaved={saved}><p>{run.period_start} ～ {run.period_end}</p><Field label="重開原因"><textarea required value={reason} onChange={e=>setReason(e.target.value)}/></Field></MutationForm>}

export function AccessOS({data,onReload}){
 const [modal,setModal]=useState(null);const saved=async()=>{setModal(null);await onReload();};
 return <><div className="os-page-title"><div><h2>角色與權限</h2><p className="muted">店主使用完整後台。其他角色使用單頁工作台，依權限顯示出勤、班表、預約與自己的薪資。</p></div><button className="primary" onClick={()=>setModal({})}>新增角色</button></div><div className="grid">{data.roles.map(role=><article className="card" key={role.code}><div className="row"><h3>{role.name}</h3>{role.system_role&&<span className="badge">系統角色</span>}</div><p className="muted">{role.code} · {role.active?'啟用':'停用'}</p><div className="os-permission-list">{role.permissions.filter(code=>role.code==='owner'||!code.startsWith('reviews.')).map(code=><span className="badge" key={code}>{data.permissions.find(x=>x.code===code)?.name||code}</span>)}</div>{role.code!=='owner'&&<button onClick={()=>setModal(role)}>編輯角色</button>}</article>)}</div>{modal&&<Modal title={modal.code?'編輯角色':'新增角色'} onClose={()=>setModal(null)}><RoleForm row={modal} saved={saved}/></Modal>}</>;
}
function RoleForm({row,saved}){const [code,setCode]=useState(row.code||''),[name,setName]=useState(row.name||''),[active,setActive]=useState(row.active??true);const permissions=['dashboard.view','appointments.view'];return <MutationForm action={()=>rpc('spa_role_profile_save',{p_code:code,p_name:name,p_permissions:permissions,p_active:active,p_display_order:row.display_order||100})} onSaved={saved}><Field label="角色代碼"><input required disabled={!!row.code} pattern="[a-z][a-z0-9_]{1,31}" value={code} onChange={e=>setCode(e.target.value.toLowerCase())}/></Field><Field label="角色名稱"><input required value={name} onChange={e=>setName(e.target.value)}/></Field><Field label="狀態"><select value={String(active)} onChange={e=>setActive(e.target.value==='true')}><option value="true">啟用</option><option value="false">停用</option></select></Field><fieldset><legend>員工固定權限</legend><div className="os-permission-list"><span className="badge">營運首頁</span><span className="badge">預約與日程</span><span className="badge">自己的薪資與績效</span></div><p className="muted">這些權限由系統強制保護，不能擴充到會員、收支、人事、商品或系統設定。</p></fieldset></MutationForm>}

export function SettingsOS({data,onReload}){
 const [modal,setModal]=useState(null);const saved=async()=>{setModal(null);await onReload();};
 const today=data.business_overrides.find(x=>x.business_date===taipeiDate());
 return <>
  <div className="os-page-title"><div><h2>系統設定</h2><p className="muted">門店、官網、預約、時段容量與庫存設定集中管理。</p></div></div>
  <div className="grid">
   <article className="card"><h3>門店資料與營業時間</h3><p>{data.business.name}</p><p>{data.business.phone}</p><p>{data.business.address}</p><p className="muted">每週營業時間會同步官網和預約空檔；特殊日期優先。</p><div className="actions"><button onClick={()=>setModal({kind:'business'})}>修改資料</button><button className="primary" onClick={()=>setModal({kind:'hours'})}>每週營業時間</button><button onClick={()=>setModal({kind:'override',row:today,date:taipeiDate()})}>今日營業／休假</button></div></article>
   <article className="card"><h3>官網同步</h3><p>預約按鈕：{data.website.booking_cta?'顯示':'隱藏'}</p><p>人員：{data.website.show_staff?'顯示':'隱藏'} · 商品：{data.website.show_products?'顯示':'隱藏'}</p><button onClick={()=>setModal({kind:'website'})}>修改</button></article>
   <article className="card"><h3>預約規則</h3><p>{data.booking.booking_days} 天內 · {data.booking.auto_confirm?'自動確認':'人工確認'}</p><p>建議同時接客 {data.booking.simultaneous_capacity??4} 位 · 取消期限 {data.booking.cancellation_hours} 小時</p><button onClick={()=>setModal({kind:'booking'})}>修改</button></article>
   <article className="card"><h3>零庫存顯示</h3><p>{data.inventory.zero_stock_behavior==='hide'?'自動隱藏':'顯示售罄'}</p><button onClick={()=>setModal({kind:'inventory'})}>修改</button></article>
  </div>
  <section className="card os-hours-overrides"><div className="os-page-title"><div><h2>特殊日期</h2><p className="muted">用於休假、節日或當日延長營業；設定後立即覆蓋每週時間。</p></div><button onClick={()=>setModal({kind:'override',row:null,date:taipeiDate()})}>新增特殊日期</button></div>{!data.business_overrides.length&&<Empty>未來 180 天沒有特殊營業設定。</Empty>}<div className="row">{data.business_overrides.map(row=><button className="os-date-chip" key={row.business_date} onClick={()=>setModal({kind:'override',row,date:row.business_date})}><strong>{row.business_date}</strong><span>{row.is_open?`${minuteLabel(row.opening_minute)}–${minuteLabel(row.closing_minute)}`:'休假'}</span><small>{row.note||'當日設定'}</small></button>)}</div></section>
  <ResetDataPanel onReload={onReload}/>
  {modal&&<Modal title={{business:'門店資料',hours:'每週營業時間',override:'特殊日期營業設定',website:'官網同步',inventory:'庫存顯示',booking:'預約規則'}[modal.kind]||'系統設定'} onClose={()=>setModal(null)}>{modal.kind==='business'&&<JsonSettingForm settingKey="business" value={data.business} fields={[["name","門店名稱"],["phone","電話"],["address","地址"],["timezone","時區"]]} saved={saved}/>} {modal.kind==='hours'&&<BusinessHoursForm value={data.business_hours} saved={saved}/>} {modal.kind==='override'&&<DayOverrideForm date={modal.date} value={modal.row} saved={saved}/>} {modal.kind==='website'&&<WebsiteSettingForm value={data.website} saved={saved}/>} {modal.kind==='inventory'&&<InventorySettingForm value={data.inventory} saved={saved}/>} {modal.kind==='booking'&&<BookingSettingForm value={data.booking} saved={saved}/>}</Modal>}
 </>;
}

const timeChoices=Array.from({length:97},(_,i)=>i*30);
function BusinessHoursForm({value,saved}){
 const [rows,setRows]=useState([0,1,2,3,4,5,6].map(weekday=>value.find(x=>x.weekday===weekday)||{weekday,is_open:true,...DEFAULT_BUSINESS_HOURS}));
 const change=(weekday,key,next)=>setRows(list=>list.map(row=>row.weekday===weekday?{...row,[key]:next,...(key==='opening_minute'&&next>=row.closing_minute?{closing_minute:Math.min(2880,next+60)}:{})}:row));
 return <MutationForm action={()=>rpc('spa_business_hours_save',{p_hours:rows})} onSaved={saved} submit="儲存每週營業時間"><p className="muted">結束時間可跨至翌日。修改後會立即影響官網顯示、新預約和顧客自行改期；既有預約保持不變。</p><div className="os-hours-grid">{rows.map(row=><div className={`os-hours-row ${row.is_open?'':'is-closed'}`} key={row.weekday}><strong>週{'日一二三四五六'[row.weekday]}</strong><label className="auto-refresh"><input type="checkbox" checked={row.is_open} onChange={e=>change(row.weekday,'is_open',e.target.checked)}/>{row.is_open?'營業':'休息'}</label><select aria-label={`週${'日一二三四五六'[row.weekday]}開始`} disabled={!row.is_open} value={row.opening_minute} onChange={e=>change(row.weekday,'opening_minute',Number(e.target.value))}>{timeChoices.slice(0,49).map(n=><option key={n} value={n}>{minuteLabel(n)}</option>)}</select><span>至</span><select aria-label={`週${'日一二三四五六'[row.weekday]}結束`} disabled={!row.is_open} value={row.closing_minute} onChange={e=>change(row.weekday,'closing_minute',Number(e.target.value))}>{timeChoices.filter(n=>n>row.opening_minute).map(n=><option key={n} value={n}>{minuteLabel(n)}</option>)}</select></div>)}</div></MutationForm>;
}
function DayOverrideForm({date,value,saved}){
 const [day,setDay]=useState(value?.business_date||date||taipeiDate()),[isOpen,setOpen]=useState(value?.is_open??true),[opening,setOpening]=useState(value?.opening_minute??DEFAULT_BUSINESS_HOURS.opening_minute),[closing,setClosing]=useState(value?.closing_minute??DEFAULT_BUSINESS_HOURS.closing_minute),[note,setNote]=useState(value?.note||''),[restoreBusy,setRestoreBusy]=useState(false),[restoreError,setRestoreError]=useState('');
 const hasOverride=value?.source==='override'||!!value?.business_date;
 async function restore(){setRestoreBusy(true);setRestoreError('');try{await rpc('spa_business_day_override_delete',{p_date:day});await saved();}catch(e){setRestoreError(errorText(e));setRestoreBusy(false);}}
 return <><MutationForm action={()=>rpc('spa_business_day_override_save',{p_date:day,p_is_open:isOpen,p_open:Number(opening),p_close:Number(closing),p_note:note})} onSaved={saved} submit="套用至官網與預約"><div className="form-grid"><Field label="日期"><input type="date" required disabled={!!value?.business_date} value={day} onChange={e=>setDay(e.target.value)}/></Field><Field label="狀態"><select value={String(isOpen)} onChange={e=>setOpen(e.target.value==='true')}><option value="true">營業</option><option value="false">休假／不開放預約</option></select></Field>{isOpen&&<><Field label="開始"><select value={opening} onChange={e=>{const n=Number(e.target.value);setOpening(n);if(n>=closing)setClosing(Math.min(2880,n+60));}}>{timeChoices.slice(0,49).map(n=><option key={n} value={n}>{minuteLabel(n)}</option>)}</select></Field><Field label="結束（可至翌日）"><select value={closing} onChange={e=>setClosing(Number(e.target.value))}>{timeChoices.filter(n=>n>opening).map(n=><option key={n} value={n}>{minuteLabel(n)}</option>)}</select></Field></>}<Field wide label="說明"><input maxLength="500" placeholder={isOpen?'例如：節日延長營業':'例如：店休'} value={note} onChange={e=>setNote(e.target.value)}/></Field></div><p className="muted">此設定不會取消既有預約；休假後官網不會再產生該日新空檔。</p></MutationForm>{hasOverride&&<div className="os-restore-hours"><button type="button" disabled={restoreBusy} onClick={restore}>恢復每週時間</button>{restoreError&&<p className="alert" role="alert">{restoreError}</p>}</div>}</>;
}

const resetScopes={appointments:['預約、完成數與療程收款','連動清除預約、結帳、評價、預約憑證及相關儲值／套票／現金流水；已扣點數或堂數會回復。'],orders:['POS 商品與服務訂單','連動清除訂單明細、訂單庫存變動與 POS 收款，售出庫存會回補，已核銷優惠券恢復原有效期。'],reviews:['評價與匿名建議','清除所選期間建立的評價和建議；已發放優惠券保留，同一療程重新評價不會重複發券。'],payroll:['薪資、工時與打卡','連動清除薪資結算、工時、加班、薪資調整及對應打卡／定位與補卡申請。加扣依歸屬日清除，請先備份。'],expenses:['門店支出','單獨清除所選期間記錄的費用支出。'],all:['全部營運記錄','組合以上範圍；保留會員檔案及儲值／套票購買記錄、員工帳號、療程商品、庫存主資料與系統設定。']};
function resetRange(mode){const today=taipeiDate();if(mode==='all')return {from:null,to:null};if(mode==='today')return {from:today,to:today};if(mode==='week'){const dow=new Date(`${today}T00:00:00Z`).getUTCDay();const from=dateAfter(-(dow===0?6:dow-1),today);return {from,to:dateAfter(6,from)};}const from=today.slice(0,8)+'01';const month=Number(today.slice(5,7)),year=Number(today.slice(0,4));const last=new Date(Date.UTC(year,month,0)).getUTCDate();return {from,to:`${today.slice(0,8)}${String(last).padStart(2,'0')}`};}
function downloadJson(name,data){return saveDownload(name,JSON.stringify(data,null,2),'application/json');}
function ResetDataPanel({onReload}){
 const [scope,setScope]=useState('appointments'),[period,setPeriod]=useState('today'),[preview,setPreview]=useState(null),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState('');
 const range=resetRange(period),args={p_scope:scope,p_from:range.from,p_to:range.to};
 async function prepare(){setBusy(true);setError('');setDone('');try{setPreview(await rpc('spa_reset_preview',args));setConfirm('');}catch(e){setError(errorText(e));}finally{setBusy(false);}}
 async function execute(save){if(confirm!=='RESET')return;setBusy(true);setError('');try{if(save){const prepared=await rpc('spa_reset_backup_prepare',args);if(!prepared?.backup||!prepared?.fingerprint)throw new Error('BACKUP_PREPARE_FAILED');await downloadJson(`ROU-SPA-backup-${scope}-${range.from||'all'}-${range.to||'all'}.json`,{...prepared.backup,reset_guard:{fingerprint:prepared.fingerprint}});if(!globalThis.confirm?.('備份分享視窗已關閉。請先確認檔案確實已儲存；按「取消」可安全返回且不重設資料。')){setDone('尚未重設；請確認備份保存位置後再操作。');return;}await rpc('spa_reset_business_data_guarded',{...args,p_confirmation:'RESET',p_fingerprint:prepared.fingerprint});}else await rpc('spa_reset_business_data',{...args,p_confirmation:'RESET'});setPreview(null);setConfirm('');setDone('重設完成，營運統計已重新計算。');await onReload();}catch(e){setError((e?.message||'').includes('BACKUP_STALE')?'資料在備份後已有變更，為保護未備份資料，本次重設已取消。請重新檢查範圍並下載備份。':errorText(e));}finally{setBusy(false);}}
 return <section className="card os-danger-zone"><div className="os-page-title"><div><p className="eyebrow">OWNER CONTROL</p><h2>資料重設</h2><p className="muted">先選擇業務範圍與期間。有關聯的資料會作為一個完整鏈條重設，避免留下錯誤餘額或孤立記錄。</p></div></div><div className="form-grid"><Field label="重設內容"><select value={scope} onChange={e=>{setScope(e.target.value);setPreview(null);}}>{Object.entries(resetScopes).map(([id,[label]])=><option value={id} key={id}>{label}</option>)}</select></Field><Field label="日期範圍"><select value={period} onChange={e=>{setPeriod(e.target.value);setPreview(null);}}><option value="today">今天</option><option value="week">這個星期</option><option value="month">這個月</option><option value="all">全部期間</option></select></Field></div><p>{resetScopes[scope][1]}</p><p className="muted">範圍：{range.from?`${range.from} ～ ${range.to}`:'全部期間'}。會員檔案與儲值／套票購買記錄、員工與帳號、療程商品、庫存主資料、門店設定會保留；與被重設預約關聯的扣用會同步回復。</p><button className="danger" disabled={busy} onClick={prepare}>{busy?'檢查中…':'檢查重設範圍'}</button>{done&&<p className="success" role="status">{done}</p>}{error&&<p className="alert" role="alert">{error}</p>}{preview&&<Modal title="確認資料重設" onClose={()=>setPreview(null)}><p className="alert">這是不可復原的刪除操作。請選擇是否先下載 JSON 備份。</p><div className="os-reset-counts">{Object.entries(preview.counts).filter(([,n])=>Number(n)>0).map(([key,n])=><div key={key}><span>{({appointments:'預約',orders:'訂單',reviews:'評價',feedback:'匿名建議',payroll_runs:'薪資結算',time_entries:'工時／加班／調整',attendance:'打卡與定位記錄',attendance_requests:'補卡／更正申請',expenses:'支出'})[key]||key}</span><strong>{n}</strong></div>)}{!Object.values(preview.counts).some(Number)&&<Empty>此範圍沒有可重設記錄。</Empty>}</div><Field label="輸入 RESET 確認"><input autoComplete="off" value={confirm} onChange={e=>setConfirm(e.target.value)} placeholder="RESET"/></Field><div className="actions"><button className="primary" type="button" disabled={busy||confirm!=='RESET'} onClick={()=>execute(true)}>先儲存備份，再重設</button><button className="danger" type="button" disabled={busy||confirm!=='RESET'} onClick={()=>execute(false)}>不儲存，直接重設</button></div>{error&&<p className="alert" role="alert">{error}</p>}</Modal>}</section>;
}

function JsonSettingForm({settingKey,value,fields,saved}){const [f,setF]=useState(value);return <MutationForm action={()=>rpc('spa_business_setting_save',{p_key:settingKey,p_value:f})} onSaved={saved}>{fields.map(([key,label])=><Field key={key} label={label}><input required value={f[key]||''} onChange={e=>setF({...f,[key]:e.target.value})}/></Field>)}</MutationForm>}
function WebsiteSettingForm({value,saved}){const [f,setF]=useState(value);return <MutationForm action={()=>rpc('spa_business_setting_save',{p_key:'website',p_value:f})} onSaved={saved}><Field label="LINE 網址"><input type="url" value={f.line_url||''} onChange={e=>setF({...f,line_url:e.target.value})}/></Field>{[['booking_cta','顯示預約按鈕'],['show_staff','顯示人員'],['show_products','顯示商品']].map(([key,label])=><label className="row" key={key}><input type="checkbox" checked={!!f[key]} onChange={e=>setF({...f,[key]:e.target.checked})}/>{label}</label>)}</MutationForm>}
function InventorySettingForm({value,saved}){const [behavior,setBehavior]=useState(value.zero_stock_behavior||'sold_out');return <MutationForm action={()=>rpc('spa_business_setting_save',{p_key:'inventory',p_value:{...value,zero_stock_behavior:behavior}})} onSaved={saved}><Field label="零庫存商品"><select value={behavior} onChange={e=>setBehavior(e.target.value)}><option value="sold_out">保留並標示售罄</option><option value="hide">自動隱藏</option></select></Field></MutationForm>}
function BookingSettingForm({value,saved}){const [days,setDays]=useState(value.booking_days),[auto,setAuto]=useState(value.auto_confirm),[cancel,setCancel]=useState(value.cancellation_hours),[capacity,setCapacity]=useState(value.simultaneous_capacity??4);return <MutationForm action={()=>rpc('spa_booking_policy_save',{p_open:Number(value.opening_minute),p_close:Number(value.closing_minute),p_days:Number(days),p_auto:auto,p_cancel:Number(cancel),p_max_off:Number(value.max_staff_off_per_day??2),p_capacity:Number(capacity)})} onSaved={saved}><p className="muted">官網固定開放當月與下個月；下列天數只用於管理者在後台建立較遠日期預約。</p><Field label="後台新增預約上限（天）"><input type="number" min="1" max="180" value={days} onChange={e=>setDays(e.target.value)}/></Field><Field label="時段建議接客上限（人）"><input type="number" min="1" max="20" value={capacity} onChange={e=>setCapacity(e.target.value)}/></Field><Field label="預約確認"><select value={String(auto)} onChange={e=>setAuto(e.target.value==='true')}><option value="true">自動確認</option><option value="false">人工確認</option></select></Field><Field label="取消期限（小時）"><input type="number" min="0" max="720" value={cancel} onChange={e=>setCancel(e.target.value)}/></Field><p className="muted">這是提醒門檻，不會阻止顧客送出；超過時預約改為待確認並進入電話協調待辦。技師撞單仍會阻止預約。</p></MutationForm>}

export function PosOS(props){return <PosWorkspace {...props}/>;}
