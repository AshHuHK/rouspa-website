import { useEffect, useRef, useState } from 'react';
import { Empty, Field } from './OperationsShared.jsx';
import { rpc, errorText, taipeiDate, money } from './lib/spa.js';
import { createRequestId } from './lib/request-id.js';

const methods = { cash: '現金', card: '刷卡', transfer: '轉帳' };
const displayDate = date => date.replaceAll('-', '/');

function PackageCard({ pkg, busy, record, archived }) {
 const today = taipeiDate();
 const latest = pkg.expires < today ? pkg.expires : today;
 const [date, setDate] = useState(latest);
 const [count, setCount] = useState('1');
 const units = Number(count);
 const valid = Number.isInteger(units) && units > 0 && units <= pkg.remaining && date >= pkg.bought && date <= latest;
 let balance = pkg.sessions;
 const events = pkg.entries.map(entry => {
  balance += entry.delta;
  return { ...entry, balance };
 });
 const status = pkg.remaining === 0 ? '已用完' : today > pkg.expires ? '已到期' : '使用中';
 return <article className="package-card">
  <header><div><h3>{pkg.name}</h3><span>{pkg.service_name} · {status}</span></div>
   <strong>剩 {pkg.remaining} / {pkg.sessions} 堂</strong></header>
  <div className="package-purchase">
   <strong>{displayDate(pkg.bought)} 購買 {pkg.sessions} 堂</strong>
   <span>實收 {money(pkg.paid_cents)} · {methods[pkg.method] || '未記載收款方式'}</span>
   <span>有效至 {displayDate(pkg.expires)}</span>
  </div>
  {events.length > 0 && <ol aria-label={pkg.name+'使用紀錄'}>
   {events.map(e => <li key={e.id}>
    <time dateTime={e.date}>{displayDate(e.date)}</time>
    <span>{e.manual ? e.delta < 0 ? '手動使用' : '撤銷退回' : e.delta < 0 ? '結帳扣除' : '退款退回'} {Math.abs(e.delta)} 堂</span>
    <strong>剩 {e.balance} 堂</strong>
    {e.reference && <small>{e.reference}</small>}
    {e.manual && e.delta < 0 && (e.reversed ? <small>已撤銷</small> : !archived &&
     <button type="button" disabled={busy} onClick={()=>record(pkg,e.date,-e.delta,e.id)}>撤銷這筆</button>)}
   </li>)}
  </ol>}
  {pkg.remaining>0 && !archived && <form onSubmit={event=>{event.preventDefault();if(valid)record(pkg,date,units);}}>
   {today>pkg.expires && <p className="muted">僅可補登有效期內已使用的堂數。</p>}
   <div className="form-grid">
    <Field label="使用日期"><input type="date" min={pkg.bought} max={latest} value={date} required disabled={busy} onChange={e=>setDate(e.target.value)}/></Field>
    <Field label="本次使用堂數"><input type="number" inputMode="numeric" min="1" max={pkg.remaining} step="1" required disabled={busy} value={count} onChange={e=>setCount(e.target.value)}/></Field>
   </div>
   <div className="package-actions"><span aria-live="polite">{valid?'登記後剩 '+(pkg.remaining-units)+' 堂':'請核對日期及堂數'}</span>
    <button className="primary" disabled={!valid||busy}>登記使用</button></div>
  </form>}
 </article>;
}

export default function PackageLedger({customer, archived}) {
 const [rows,setRows]=useState(null), [busy,setBusy]=useState(false);
 const [error,setError]=useState(''), [notice,setNotice]=useState('');
 const request=useRef(null), running=useRef(false), seq=useRef(0);
 async function load() {
  if(running.current)return;
  const id=++seq.current;
  setBusy(true);setError('');setNotice('');
  try{
   const next=await rpc('spa_package_ledger',{p_customer:customer});
   if(id===seq.current)setRows(next);
  } catch(e){if(id===seq.current){setRows(null);setError(errorText(e));}}
  finally{if(id===seq.current)setBusy(false);}
 }
 useEffect(()=>{load();return()=>{seq.current++;};},[customer]);
 async function record(pkg,date,count,reverse=null) {
  if(running.current||busy)return;
  const action=reverse?'撤銷手動紀錄，退回':'手動扣除';
  const after=pkg.remaining+(reverse?count:-count);
  if(!window.confirm(pkg.name+' · '+displayDate(date)+'\n確認'+action+' '+count+' 堂，剩 '+after+' 堂？'+(reverse?'':'\n預約結帳已扣堂的服務，請勿重複登記。')))return;
  const args={p_customer:customer,p_package:pkg.id,p_date:date,p_count:count,p_expected_entries:pkg.entries.length,p_reverse:reverse};
  const key=JSON.stringify(args);
  if(request.current?.key!==key) request.current={key,id:createRequestId()};
  running.current=true;setBusy(true);setError('');setNotice('');
  try{
   const next=await rpc('spa_package_record',{...args,p_request:request.current.id});
   setRows(next);request.current=null;
   setNotice(pkg.name+' · 已'+action+' '+count+' 堂，剩 '+next.find(p=>p.id===pkg.id).remaining+' 堂。');
  }catch(e){setError(errorText(e));}
  finally{running.current=false;setBusy(false);}
 }
 return <section className="package-ledger">
  <div className="package-actions"><h3>套票使用紀錄</h3><button type="button" onClick={load} disabled={busy}>重新讀取</button></div>
  {error&&<p className="alert" role="alert">{error}</p>}
  {notice&&<p className="success" role="status">{notice}</p>}
  {!rows&&busy&&<Empty>正在讀取套票…</Empty>}
  {rows?.length===0&&<Empty>尚未購買套票。</Empty>}
  {rows?.length>0&&<p className="muted">預約結帳選用套票會自動扣堂。手動登記只扣堂數，不另收款或計算技師提成。</p>}
  {rows?.map(pkg=><PackageCard key={pkg.id+':'+pkg.entries.length} pkg={pkg} busy={busy} record={record} archived={archived}/>)}
 </section>;
}
