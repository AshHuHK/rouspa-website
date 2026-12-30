import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { errorText, money, publicRpc, taipeiDate } from './lib/spa.js';
import { STORE, publicName, publicTitle, therapistLabel, slotLabel } from './lib/public-copy.js';
import { useBookingClock } from './lib/useBookingClock.js';
import { resolveRebookingIntent } from './lib/rebooking.js';
import { resolveQuizBookingIntent } from './lib/head-care-quiz.js';
import { useLiveRefresh } from './lib/useLiveRefresh.js';
import { createRequestId } from './lib/request-id.js';
import { PUBLIC_BOOKING_RELEASE } from './lib/public-rpc.js';
import BookingCallNotice from './BookingCallNotice.jsx';
import { bookingBoundaries, canStartOnline, onlineSlot, phoneSlot, bookingDayLabel, bookingDayHours, bookingDayClock } from './lib/public-booking-presentation.js';

const copy={zh:{steps:['選擇服務','預約方式','日期時段','確認預約'],service:'請選擇服務項目',method:'您想怎麼找時間？',staff:'指定技師',staffSub:'先選技師，再看她本月與下月的班表。',time:'挑時間',timeSub:'先挑日期與時間，由店家安排技師。',any:'不指定技師，由店家安排',next:'下一步',back:'上一步',chooseStaff:'選擇指定技師',chooseDate:'只開放本月與下個月',chooseSlot:'選擇可預約時段',open:'可約',full:'已滿',off:'休',people:'位可約',loading:'正在計算正式班表與空檔…',summary:'預約摘要',name:'您的姓名',phone:'您的手機號碼',note:'備註（選填）',confirm:'確認預約',submitting:'預約中…',success:'預約已送出',capacityNotice:'此時段預約人數超過門店建議接客數，預約已保留為待確認；門店將致電與您協調安排。',again:'重新預約',manage:'查看、取消或改期（請保存此私人連結）',member:'首次預約會以姓名與手機號碼自動建立會員資料，無需 Email 或另外註冊。',assigned:'實際安排技師',designated:'指定技師',automatic:'店家自動安排'},en:{steps:['Service','Booking method','Date & time','Confirm'],service:'Choose a service',method:'How would you like to book?',staff:'Choose a therapist',staffSub:'Select a therapist, then view their roster for this and next month.',time:'Choose a time',timeSub:'Select a date and time and we will assign a therapist.',any:'No preference',next:'Next',back:'Back',chooseStaff:'Select your therapist',chooseDate:'Available for this and next month',chooseSlot:'Choose an available time',open:'Open',full:'Full',off:'Off',people:'available',loading:'Checking the live roster and availability…',summary:'Booking summary',name:'Full name',phone:'Phone number',note:'Notes (optional)',confirm:'Confirm booking',submitting:'Submitting…',success:'Booking received',capacityNotice:'This time is above the store’s recommended simultaneous guest count. Your booking is reserved as pending, and the store will call you to coordinate.',again:'Book again',manage:'Manage booking — save this private link',member:'Your first booking creates a member profile with your name and phone. No email or separate registration is needed.',assigned:'Assigned therapist',designated:'Requested therapist',automatic:'Assigned by store'}};

const treatmentPlans = [
 {name:'森呼吸',en:'Forest breath',mark:'清'},
 {name:'墨玉烏',en:'Jade botanical care',mark:'養'},
 {name:'薑暖陽',en:'Ginger warmth',mark:'通'},
];
const needsPlan = service => [90,120].includes(Number(service?.duration_minutes));
const planLabel = (plan,lang) => lang==='en' ? plan.en : plan.name;

function monthKey(value,step=0){const [y,m]=value.slice(0,7).split('-').map(Number),d=new Date(Date.UTC(y,m-1+step,1));return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`;}
function monthCells(month){const [y,m]=month.split('-').map(Number),first=new Date(Date.UTC(y,m-1,1)),pad=(first.getUTCDay()+6)%7,last=new Date(Date.UTC(y,m,0)).getUTCDate(),cells=Array(pad).fill(null);for(let d=1;d<=last;d++)cells.push(`${month}-${String(d).padStart(2,'0')}`);while(cells.length%7)cells.push(null);return cells;}
function monthLabel(month,lang){const [year,value]=month.split('-');return lang==='zh'?`${year} 年 ${Number(value)} 月`:new Intl.DateTimeFormat('en',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${month}-01T00:00:00Z`));}
function periodOf(label){const clean=label.replace('翌日 ','');const hour=Number(clean.slice(0,2));return label.startsWith('翌日')||hour>=17?'evening':hour<12?'morning':'afternoon';}
const periodNames={zh:{morning:'上午',afternoon:'下午',evening:'晚間'},en:{morning:'Morning',afternoon:'Afternoon',evening:'Evening'}};

export default function PublicBookingExperience({catalog:originalCatalog,catalogError,onCatalogRetry,lang='zh',rebookingIntent,onRebookingApplied}){
 const [rebookingCatalog,setRebookingCatalog]=useState(null),[rebookingBusy,setRebookingBusy]=useState(false),[rebookingRetry,setRebookingRetry]=useState(0),[rebookingNotice,setRebookingNotice]=useState('');
 const catalog=rebookingCatalog||originalCatalog;
 const [availabilityVersion,setAvailabilityVersion]=useState(0),[availabilityNotice,setAvailabilityNotice]=useState('');
 const [submissionError,setSubmissionError]=useState(''),[unknownOutcome,setUnknownOutcome]=useState(false);
 const [callRequired,setCallRequired]=useState(false);
 const pendingSubmission=useRef(null);
 const draftService=useRef(null),draft=useRef(null),experienceRef=useRef(null),previousScreen=useRef(null),contactId=useId();
 useEffect(()=>{if(originalCatalog)setRebookingCatalog(null);},[originalCatalog]);
 const c=copy[lang],services=(catalog?.services||[]).filter(row=>row.active!==false&&!['draft','archived'].includes(row.status)&&row.online_booking_enabled!==false),[step,setStep]=useState(0),[serviceId,setServiceId]=useState(''),[method,setMethod]=useState(''),[staffId,setStaffId]=useState(''),[calendars,setCalendars]=useState([]),[calendarBusy,setCalendarBusy]=useState(false),[date,setDate]=useState(''),[slots,setSlots]=useState([]),[slotBusy,setSlotBusy]=useState(false),[start,setStart]=useState(''),[name,setName]=useState(''),[phone,setPhone]=useState(''),[note,setNote]=useState(''),[error,setError]=useState(''),[submitting,setSubmitting]=useState(false),[receipt,setReceipt]=useState(null);
 const now=useBookingClock(bookingBoundaries(slots,calendars)),request=useRef(null),today=taipeiDate(new Date(now)),currentMonth=monthKey(today),months=[currentMonth,monthKey(today,1)],availabilityStaff=method==='staff'?staffId:null,service=services.find(row=>row.id===serviceId),qualified=(catalog?.staff||[]).filter(st=>st.active!==false&&(!st.employment_status||st.employment_status==='active')&&!st.archived_at&&st.is_bookable!==false&&(catalog?.skills||[]).some(sk=>sk.staff_id===st.id&&sk.service_id===serviceId&&sk.enabled!==false));
 const [plan,setPlan]=useState('');
 const planRequired=needsPlan(service);
 const selectedPlan=planRequired?treatmentPlans.find(item=>item.name===plan):null;
 const planReady=!planRequired||!!selectedPlan;
 const steps=planRequired?[0,'plan',1,2,3]:[0,1,2,3];
 const stepIndex=steps.indexOf(step);
 const chosenStaff=(catalog?.staff||[]).find(row=>row.id===staffId);
 const selectedDay=calendars.flatMap(calendar=>calendar.days).find(day=>day.date===date);
 const selectedHours=bookingDayHours(selectedDay,lang);
 const phoneSlots=slots.filter(row=>phoneSlot(row,now));
 const hasOnline=slots.some(row=>onlineSlot(row,now));
 // Align only when the customer changes screens, never on an availability refresh.
 useLayoutEffect(()=>{
  if(rebookingBusy||rebookingIntent)return;
  const screen=receipt?'success':unknownOutcome?'recovery':step;
  if(previousScreen.current===null){previousScreen.current=screen;return;}
  if(previousScreen.current===screen)return;
  previousScreen.current=screen;
  const heading=experienceRef.current?.querySelector('section > h3, .booking-success > h3, :scope > h3');
  if(!heading)return;
  const nav=document.querySelector('.public-nav'),offset=(nav?.getBoundingClientRect().height||0)+16;
  window.scrollTo({top:Math.max(0,heading.getBoundingClientRect().top+window.scrollY-offset),left:0,behavior:'instant'});
  heading.focus({preventScroll:true});
 },[step,receipt,unknownOutcome,rebookingBusy,rebookingIntent]);
 draft.current={start,now};
 const availabilityActive=(step===2||step===3)&&planReady&&!receipt&&!submitting&&!unknownOutcome&&!rebookingBusy;
 useLiveRefresh(()=>setAvailabilityVersion(value=>value+1),{audience:'public',scopes:['catalog','hours','availability'],enabled:!!catalog&&!receipt,paused:submitting||unknownOutcome||rebookingBusy,protectEditing:false});
 useEffect(()=>{
  if(!catalog||submitting||unknownOutcome||receipt)return;
  if(!serviceId){draftService.current=null;return;}
  if(!service||service.active===false||['draft','archived'].includes(service.status)||service.online_booking_enabled===false){
   setStep(0);setServiceId('');setPlan('');setStart('');setAvailabilityNotice(lang==='zh'?'所選療程已停止線上預約，請選擇其他服務。您填寫的聯絡資料已保留。':'This treatment is no longer available online. Choose another service; your contact details are saved.');return;
  }
  const previous=draftService.current;
  if(previous?.id===service.id&&(previous.price_cents!==service.price_cents||previous.duration_minutes!==service.duration_minutes))setAvailabilityNotice(lang==='zh'?'療程價格或時間已更新，請確認目前顯示的內容。':'The treatment price or duration has changed. Please check the updated details.');
  draftService.current={id:service.id,price_cents:service.price_cents,duration_minutes:service.duration_minutes};
  if(previous?.id===service.id&&previous.duration_minutes!==service.duration_minutes){
   setStep(0);setPlan('');resetAvailability();return;
  }
  if(method==='staff'&&staffId&&!qualified.some(row=>row.id===staffId)){
   setStep(current=>current===0||current==='plan'?current:1);setStaffId('');setStart('');setAvailabilityNotice(lang==='zh'?'原技師目前無法提供此療程，請重新選擇技師。聯絡資料已保留。':'This therapist can no longer provide the treatment. Choose another therapist; your contact details are saved.');
  }
 },[catalog,serviceId,method,staffId,submitting,unknownOutcome,receipt]);
 useEffect(()=>{
  if(!rebookingIntent)return;
  let live=true;setRebookingBusy(true);setCallRequired(false);setError('');setSubmissionError('');
  publicRpc('spa_catalog').then(current=>{
   if(!live)return;
   const next=rebookingIntent.source==='quiz'?resolveQuizBookingIntent(rebookingIntent,current):resolveRebookingIntent(rebookingIntent,current);
   setRebookingCatalog(current);setServiceId(next.serviceId);setStaffId(next.staffId);setMethod(next.method);
   setPlan(next.plan||'');
   setStep(needsPlan(current.services?.find(row=>row.id===next.serviceId))?'plan':next.step);
   setCalendars([]);setDate('');setStart('');setSlots([]);
   setName('');setPhone('');setNote('');setReceipt(null);request.current=null;pendingSubmission.current=null;setUnknownOutcome(false);
   setRebookingNotice(next.reason);setAvailabilityNotice('');setRebookingBusy(false);onRebookingApplied?.(rebookingIntent.id);
  }).catch(e=>{if(live)setError(errorText(e,lang));}).finally(()=>{if(live)setRebookingBusy(false);});
  return()=>{live=false;};
 },[rebookingIntent?.id,rebookingRetry]);
 // Only explicit new search choices clear the date. Server updates keep it.
 function resetAvailability(){setCallRequired(false);setCalendars([]);setDate('');setStart('');setSlots([]);setSubmissionError('');}
 useEffect(()=>{
  if(!availabilityActive||!serviceId||!service||!method||(method==='staff'&&!availabilityStaff))return;
  let live=true;setCalendarBusy(true);setError('');
  Promise.all(months.map(month=>publicRpc('spa_booking_calendar',{p_service:serviceId,p_month:`${month}-01`,p_staff:availabilityStaff})))
   .then(rows=>{if(live)setCalendars(rows);})
   .catch(e=>{if(live){setCalendars([]);setError(errorText(e,lang));}})
   .finally(()=>{if(live)setCalendarBusy(false);});
  return()=>{live=false;};
 },[availabilityActive,serviceId,method,availabilityStaff,today,catalog,availabilityVersion,now]);
 useEffect(()=>{
  if(!availabilityActive||!date||!serviceId||!service)return;
  let live=true;setSlotBusy(true);setError('');
  publicRpc('spa_public_slots',{p_service:serviceId,p_date:date,p_staff:availabilityStaff}).then(rows=>{
   if(!live)return;
   setSlots(rows);
   const selected=draft.current.start;
   if(selected&&!rows.some(row=>row.starts_at===selected&&onlineSlot(row,draft.current.now))){
    if(rows.some(row=>row.starts_at===selected&&phoneSlot(row,draft.current.now))){requireCall();return;}
    setStart('');setAvailabilityNotice(lang==='zh'?'所選時段已無法預約，請選擇其他時間。日期和聯絡資料已保留。':'The selected time is no longer available. Choose another time; your date and contact details are saved.');setStep(2);
   }
  }).catch(e=>{if(live){setSlots([]);setStart('');setStep(2);setError(errorText(e,lang));}}).finally(()=>{if(live)setSlotBusy(false);});
  return()=>{live=false;};
 },[availabilityActive,date,serviceId,method,availabilityStaff,today,catalog,availabilityVersion]);
 function requireCall(){
  setStart('');setStep(2);setCallRequired(true);setSubmissionError('');setAvailabilityNotice('');
 }
 useEffect(()=>{
  if(!start||submitting||unknownOutcome||receipt)return;
  if(!canStartOnline(start,now))requireCall();
 },[now,start,submitting,unknownOutcome,receipt]);
 const grouped=useMemo(()=>Object.fromEntries(['morning','afternoon','evening'].map(period=>[period,slots.filter(row=>onlineSlot(row,now)&&periodOf(row.time_label)===period)])),[slots,now]);
 const canLeaveMethod=service&&planReady&&method&&!(method==='staff'&&!staffId),canLeaveTime=service&&planReady&&(method!=='staff'||qualified.some(row=>row.id===staffId))&&calendars.some(calendar=>calendar.days.some(day=>day.date===date&&day.status==='open'))&&!calendarBusy&&!slotBusy&&date&&start&&slots.some(row=>row.starts_at===start&&onlineSlot(row,now));
 function reset(){setCallRequired(false);setStep(0);setServiceId('');setPlan('');setMethod('');setStaffId('');setCalendars([]);setDate('');setStart('');setSlots([]);setName('');setPhone('');setNote('');setError('');setSubmissionError('');setReceipt(null);setRebookingNotice('');setAvailabilityNotice('');draftService.current=null;request.current=null;pendingSubmission.current=null;setUnknownOutcome(false);}
 async function submit(){
  const retry=unknownOutcome?pendingSubmission.current:null;
  if(submitting||(!retry&&(!canLeaveTime||catalogError||!name.trim()||!phone.trim())))return;
  setSubmitting(true);setError('');setSubmissionError('');
  try{
   const assigned=method==='staff'?staffId:null;
   const payload=retry?retry.payload:{p_service:serviceId,p_date:date,p_start:start,p_staff:assigned,p_name:name.trim(),p_phone:phone.trim(),p_plan:selectedPlan?.name??null,p_note:note},fingerprint=JSON.stringify(payload);
   if(!retry&&request.current?.fingerprint!==fingerprint)request.current={fingerprint,id:createRequestId()};
   const id=retry?.id||request.current.id;
   pendingSubmission.current={id,payload};
   const result=await publicRpc('spa_create_booking_with_plan',{p_request:id,...payload});
   if(!result||typeof result.reference!=='string'||!result.reference.trim()||typeof result.manage_token!=='string'||!result.manage_token.trim())throw new Error('PUBLIC_SERVICE_UNAVAILABLE');
   pendingSubmission.current=null;setUnknownOutcome(false);setReceipt(result);
  }catch(e){
   if(e.message?.includes('BOOKING_CALL_REQUIRED')){
    pendingSubmission.current=null;setUnknownOutcome(false);requireCall();setAvailabilityVersion(value=>value+1);return;
   }
   setSubmissionError(errorText(e,lang));
   const knownFailure=/(^|[^A-Z_])(INVALID_INPUT|CUSTOMER_NAME_MISMATCH|CUSTOMER_UNAVAILABLE|CUSTOMER_IDENTITY_INVALID|REQUEST_CONFLICT|INVALID_SERVICE|INVALID_DATE|RATE_LIMIT|SLOT_TAKEN|PAYROLL_LOCKED)(?=$|[^A-Z_])/.test(e.message||'');
   if(knownFailure){pendingSubmission.current=null;setUnknownOutcome(false);}else if(pendingSubmission.current){setUnknownOutcome(true);}
   if(e.message?.includes('SLOT_TAKEN')||e.message?.includes('INVALID_DATE')){setStep(2);setStart('');setAvailabilityVersion(value=>value+1);}
  }finally{setSubmitting(false);}
 }
 if(rebookingIntent||rebookingBusy)return <div className="booking-experience"><p className="booking-loading" role="status">{lang==='zh'?'正在核對目前療程、技師與價格…':'Checking current services, therapists and prices…'}</p>{error&&<><p className="booking-error" role="alert">{error}</p><div className="booking-actions"><button className="outline-btn" onClick={()=>{onRebookingApplied?.(rebookingIntent?.id);setRebookingBusy(false);reset();}}>{lang==='zh'?'重新選擇服務':'Choose a service'}</button><button className="gold-btn" disabled={rebookingBusy} onClick={()=>setRebookingRetry(value=>value+1)}>{lang==='zh'?'重新載入':'Try again'}</button></div></>}</div>;
 if(receipt)return <div ref={experienceRef} className="booking-experience booking-success"><div className="booking-check">✓</div><h3 tabIndex={-1}>{c.success}</h3><p><strong>{receipt.reference}</strong></p>{receipt.treatment_plan&&<p>{lang==='zh'?'療程方案':'Treatment'} · {receipt.treatment_plan}</p>}{receipt.capacity_attention_required&&<p className="booking-capacity-notice" role="status">{c.capacityNotice}</p>}<div className="booking-receipt"><span>{c.assigned}</span><strong>{receipt.staff_name}</strong><small>{receipt.booking_preference==='designated'?c.designated:c.automatic}</small></div><a href={`#manage/${receipt.manage_token}`}>{c.manage}</a><button className="outline-btn" onClick={reset}>{c.again}</button></div>;
 if(unknownOutcome)return <div ref={experienceRef} className="booking-experience" data-booking-pending={submitting||unknownOutcome}><h3 tabIndex={-1}>{lang==='zh'?'核對剛才預約結果':'Check your previous booking'}</h3><div className="booking-empty" role="status"><p>{lang==='zh'?'剛才送出的預約可能已成立。再次確認會核對同一筆預約，不會改選另一個時段。':'Your previous booking may have been saved. Retry checks the same booking and does not choose another time.'}</p><p>{pendingSubmission.current?.payload.p_date} · {pendingSubmission.current?.payload.p_name}{plan&&' · '+plan}</p><p>{lang==='zh'?'如需改選服務或日期，請先查詢剛才的預約，避免重複預約。':'Check the previous booking before choosing another service or date to avoid duplicate bookings.'}</p></div>{submissionError&&<p className="booking-error" role="alert">{submissionError}</p>}<div className="booking-actions"><button className="gold-btn" disabled={submitting} onClick={submit}>{submitting?c.submitting:lang==='zh'?'再次確認剛才預約':'Retry the same booking'}</button><a className="booking-recovery-link" href="#lookup">{lang==='zh'?'查詢預約':'Find bookings'}</a></div><div className="booking-actions"><button className="outline-btn" disabled={submitting} onClick={reset}>{lang==='zh'?'重新選擇服務與日期':'Choose a new service and date'}</button></div></div>;
 return <div ref={experienceRef} className="booking-experience" data-booking-pending={submitting||unknownOutcome}>
  {(submitting||submissionError)&&<p className="lookup-help" role="status">{submitting?(lang==='zh'?'正在送出預約，請稍候。':'Submitting your booking. Please wait.')+' ':''}{lang==='zh'?'預約服務檢查碼：':'Booking service check: '}{PUBLIC_BOOKING_RELEASE}</p>}
  {(catalogError||submissionError||error)&&<><p className="booking-error" role="alert">{catalogError||submissionError||error}</p><button className="outline-btn" disabled={calendarBusy||slotBusy||submitting} onClick={()=>{if(catalogError)onCatalogRetry?.();setAvailabilityVersion(value=>value+1);}}>{catalogError?(lang==='zh'?'重新載入服務':'Reload services'):(lang==='zh'?'重新載入時段':'Reload availability')}</button></>}
  {availabilityNotice&&<p className="lookup-help" role="status">{availabilityNotice}</p>}
  {rebookingNotice&&(rebookingNotice!=='quiz-ready'||step==='plan')&&<p className="lookup-help" role="status">{rebookingNotice==='quiz-ready'?(lang==='zh'?'已為您預選測驗推薦的方案，您可以改選其他方案。':'Your quiz recommendation is selected. You can choose another treatment.'):rebookingNotice==='quiz-unavailable'?(lang==='zh'?'測驗對應療程目前已停止線上預約，請重新選擇服務或聯絡門店。':'The recommended treatment is no longer available online. Choose another service or contact the store.'):rebookingNotice==='service-unavailable'?(lang==='zh'?'原療程目前無法線上預約，請選擇其他服務。':'The previous treatment is unavailable online. Please choose another service.'):rebookingNotice==='therapist-unavailable'?(lang==='zh'?'已選好原療程；原技師目前無法提供此療程，請重新選擇預約方式。':'Your previous treatment is selected. Please choose a booking method because the previous therapist is unavailable for it.'):(lang==='zh'?'已選好原療程與實際服務技師。請重新選擇日期與時間，費用以目前顯示的價格為準。':'Your previous treatment and actual therapist are selected. Choose a new date and time; current displayed prices apply.')}</p>}
  <ol className="booking-flow-progress" style={{gridTemplateColumns:`repeat(${steps.length},minmax(0,1fr))`}}>
   {steps.map((id,i)=><li key={id} aria-current={id===step?'step':undefined} className={id===step?'active':i<stepIndex?'done':''}>
    <i>{i<stepIndex?'✓':i+1}</i><span>{id==='plan'?(lang==='zh'?'選擇方案':'Treatment'):c.steps[id]}</span>
   </li>)}
  </ol>
  {step===0&&<section><h3 tabIndex={-1}>{c.service}</h3>{!catalog&&!catalogError&&<p className="booking-loading" role="status">{lang==='zh'?'正在載入預約服務…':'Loading booking services…'}</p>}{catalog&&!services.length&&<div className="booking-empty" role="status"><p>{lang==='zh'?'目前沒有開放線上預約的療程，請透過 LINE 聯絡門店。':'No treatments are currently available online. Please contact the store on LINE.'}</p><a href={STORE.LINE_URL} target="_blank" rel="noopener noreferrer">{lang==='zh'?'LINE 療程諮詢 ↗':'Contact us on LINE ↗'}</a></div>}<div className="booking-service-grid">{services.slice().sort((a,b)=>a.duration_minutes-b.duration_minutes).map(row=><button key={row.id} className={serviceId===row.id?'selected':''} aria-pressed={serviceId===row.id} onClick={()=>{if(row.id!==serviceId){setPlan('');setRebookingNotice('');}setServiceId(row.id);resetAvailability();}}><strong>{publicName(row,lang)}</strong><span>{row.duration_minutes}{lang==='zh'?' 分鐘':' min'} <span className="booking-option-price">{money(row.price_cents)}</span></span></button>)}</div><div className="booking-actions"><button className="gold-btn" disabled={!service} onClick={()=>setStep(planRequired?'plan':1)}>{c.next}</button></div></section>}
  {step==='plan'&&service&&<section>
   <h3 tabIndex={-1}>{publicName(service,lang)} · {lang==='zh'?'請選擇方案':'Choose a treatment'}</h3>
   <div className="booking-service-grid booking-plan-grid">
    {treatmentPlans.map(item=><button key={item.name} type="button"
     className={plan===item.name?'selected':''} aria-pressed={plan===item.name}
     onClick={()=>{setPlan(item.name);setRebookingNotice('');setSubmissionError('');}}>
     <span aria-hidden="true">{item.mark}</span>
     <strong>{planLabel(item,lang)}</strong>
    </button>)}
   </div>
   <div className="booking-actions">
    <button className="outline-btn" onClick={()=>setStep(0)}>{c.back}</button>
    <button className="gold-btn" disabled={!selectedPlan} onClick={()=>setStep(1)}>{c.next}</button>
   </div>
  </section>}
  {step===1&&<section><h3 tabIndex={-1}>{c.method}</h3><div className="booking-method-grid"><button className={method==='staff'?'selected':''} aria-pressed={method==='staff'} onClick={()=>{setMethod('staff');setStaffId('');resetAvailability();}}><b>◎</b><strong>{c.staff}</strong><span>{c.staffSub}</span></button><button className={method==='any'?'selected':''} aria-pressed={method==='any'} onClick={()=>{setMethod('any');setStaffId('');resetAvailability();}}><b>◷</b><strong>{c.time}</strong><span>{c.timeSub}</span></button></div>{method==='staff'&&<><h4>{c.chooseStaff}</h4>{!qualified.length&&<p className="booking-empty" role="status">{lang==='zh'?'目前沒有可提供此療程的指定技師，請返回選擇其他服務，或聯絡門店。':'No qualified therapists are currently available for this treatment. Choose another service or contact the store.'}</p>}<div className="booking-staff-grid">{qualified.map(row=><button key={row.id} className={staffId===row.id?'selected':''} aria-pressed={staffId===row.id} onClick={()=>{setStaffId(row.id);resetAvailability();}}><i>{row.name.slice(0,1)}</i><span><strong>{publicName(row,lang)}</strong><small>{publicTitle(row,lang)}</small></span></button>)}</div></>}<div className="booking-actions"><button className="outline-btn" onClick={()=>setStep(planRequired?'plan':0)}>{c.back}</button><button className="gold-btn" disabled={!canLeaveMethod} onClick={()=>setStep(2)}>{c.next}</button></div></section>}
  {step===2&&<section><h3 tabIndex={-1}>{c.chooseDate}</h3>
  {(!date||callRequired||!phoneSlots.length)&&<BookingCallNotice lang={lang} expired={callRequired}/>}
  {calendarBusy&&!calendars.length?<p className="booking-loading" role="status">{c.loading}</p>:<div className="booking-two-months" aria-busy={calendarBusy}>{calendars.map(calendar=><article key={calendar.month}><h4>{monthLabel(calendar.month,lang)}</h4><div className="booking-calendar-week">{(lang==='zh'?['一','二','三','四','五','六','日']:['M','T','W','T','F','S','S']).map((x,i)=><span key={`${x}-${i}`}>{x}</span>)}</div><div className="booking-calendar-grid">{monthCells(calendar.month).map((day,i)=>{if(!day)return <span className="blank" key={`blank-${i}`}/>;const row=calendar.days.find(item=>item.date===day),enabled=row?.status==='open'||row?.status==='phone';return <button key={day} disabled={!enabled} className={`${row?.status||'off'} ${date===day?'selected':''}`} aria-pressed={date===day} aria-label={bookingDayLabel(day,row,{lang,method})} onClick={()=>{setCallRequired(false);if(date!==day)setSlots([]);setDate(day);setStart('');}}><strong>{Number(day.slice(-2))}</strong>{row?.status==='open'&&method==='staff'?<small className="booking-day-hours" aria-hidden="true"><span>{bookingDayClock(row.start_minute,lang)}</span><span>{bookingDayClock(row.end_minute,lang)}</span></small>:<small aria-hidden="true">{row?.status==='open'?`${row.available_staff} ${c.people}`:row?.status==='phone'?(lang==='zh'?'請致電':'Call'):row?.status==='full'?c.full:row?.status==='past'?'':c.off}</small>}</button>;})}</div></article>)}</div>}
  {date&&<><div className="booking-selected-day"><strong>{date}{method==='staff'?` · ${therapistLabel(chosenStaff,lang)}`:''}</strong><p>{selectedDay?.status==='phone'?(lang==='zh'?'此日僅提供電話洽詢。':'Please call to enquire about this date.'):method==='staff'?(selectedHours?`${lang==='zh'?'當日接單時段（依開始時間）':'Shift hours by start time'}：${selectedHours}`:calendarBusy?(lang==='zh'?'正在核對當日班表…':'Checking the selected shift…'):(lang==='zh'?'目前無可約班表，請重新選擇日期。':'No shift is currently available. Choose another date.')):(lang==='zh'?'請選擇下方目前可約的時段。':'Choose an available time below.')}</p></div><h4>{hasOnline?c.chooseSlot:(lang==='zh'?'預約時段':'Appointment times')} · {date}</h4>
  {!slotBusy&&!callRequired&&phoneSlots.length>0&&<BookingCallNotice lang={lang} slots={phoneSlots}/>}
  {slotBusy?<p className="booking-loading" role="status">{c.loading}</p>:!error&&!hasOnline&&!phoneSlots.length?<p className="booking-empty" role="status">{lang==='zh'?'這一天目前已無可預約時段，請改選其他日期或預約方式。':'No times are currently available on this date. Choose another date or booking method.'}</p>:<div className="booking-slot-groups">{Object.entries(grouped).map(([period,rows])=>rows.length?<div key={period}><h5>{periodNames[lang][period]}</h5><div>{rows.map(row=><button key={row.starts_at} className={start===row.starts_at?'selected':''} aria-pressed={start===row.starts_at} onClick={()=>{setCallRequired(false);setStart(row.starts_at);}}><strong>{slotLabel(row.time_label,lang)}</strong>{method!=='staff'&&<small>{row.available_staff_count} {c.people}</small>}</button>)}</div></div>:null)}</div>}</>}
  <div className="booking-actions"><button className="outline-btn" onClick={()=>setStep(1)}>{c.back}</button><button className="gold-btn" disabled={!canLeaveTime} onClick={()=>setStep(3)}>{c.next}</button></div></section>}
  {step===3&&<section><h3 tabIndex={-1}>{c.summary}</h3><dl className="booking-summary"><dt>{lang==='zh'?'服務':'Service'}</dt><dd>{publicName(service,lang)}</dd>{selectedPlan&&<><dt>{lang==='zh'?'療程方案':'Treatment'}</dt><dd>{planLabel(selectedPlan,lang)}</dd></>}<dt>{lang==='zh'?'預約方式':'Method'}</dt><dd>{method==='staff'?therapistLabel(chosenStaff,lang):c.any}</dd><dt>{lang==='zh'?'日期／時間':'Date / time'}</dt><dd>{date} · {slotLabel(slots.find(row=>row.starts_at===start)?.time_label,lang)}</dd><dt>{lang==='zh'?'費用':'Price'}</dt><dd>{money(service?.price_cents)}</dd></dl><div className="booking-contact-form"><div className="booking-contact-field"><label htmlFor={`${contactId}-name`}>{c.name}</label><input id={`${contactId}-name`} autoComplete="name" name="booking-name" maxLength="80" value={name} onChange={e=>setName(e.target.value)} placeholder={c.name}/></div><div className="booking-contact-field"><label htmlFor={`${contactId}-phone`}>{c.phone}</label><input id={`${contactId}-phone`} autoComplete="tel" name="booking-phone" type="tel" inputMode="tel" maxLength="25" value={phone} onChange={e=>setPhone(e.target.value)} placeholder={c.phone}/></div><p>{c.member}</p><div className="booking-contact-field"><label htmlFor={`${contactId}-note`}>{c.note}</label><textarea id={`${contactId}-note`} name="booking-note" maxLength="1000" rows="3" value={note} onChange={e=>setNote(e.target.value)} placeholder={c.note}/></div></div><div className="booking-actions"><button className="outline-btn" onClick={()=>setStep(2)}>{c.back}</button><button className="gold-btn" disabled={!name.trim()||!phone.trim()||submitting||!canLeaveTime||!!catalogError} onClick={submit}>{submitting?c.submitting:c.confirm}</button></div></section>}
 </div>;
}
