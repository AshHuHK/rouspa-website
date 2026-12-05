import {useEffect,useState} from 'react';
import {rpc,money,errorText} from './lib/spa.js';
import {Empty} from './OperationsShared.jsx';

function CompletedOrders({row,from,to,ruleId,onDetail}){
 const [packet,setPacket]=useState(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let live=true;setPacket(null);setError('');rpc('spa_payroll_sources',{p_staff:row.staff_id,p_from:from,p_to:to,p_rule:ruleId}).then(value=>{if(live)setPacket(value);}).catch(value=>{if(live)setError(errorText(value));});return()=>{live=false;};},[row.staff_id,from,to,ruleId,attempt]);
 const sources=packet?.sources;
 const orders=sources?[...(sources.services||[]).map(item=>({...item,kind:'預約',quantity:1})),...(sources.pos_services||[]).map(item=>({...item,kind:'POS',settlement_status:'settled'}))].sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.reference).localeCompare(String(b.reference))):[];
 const count=orders.reduce((sum,item)=>sum+Number(item.quantity||1),0);
 return <div className="payroll-person-body">
  <div className="payroll-person-totals">{[['本薪',row.base_cents],['服務抽成',row.service_commission_cents],['指定客',row.designated_bonus_cents],['商品／券',Number(row.product_commission_cents)+Number(row.package_bonus_cents||0)],['加班／加扣',Number(row.overtime_cents)+Number(row.entered_bonus_cents??row.bonus_cents??0)+Number(row.allowance_cents||0)-Number(row.deduction_cents||0)]].map(([label,value])=><div key={label}><span>{label}</span><strong>{money(value)}</strong></div>)}</div>
  {row.commission_warning&&<p className="alert">{row.commission_warning}</p>}{row.overtime_warning&&<p className="alert">{row.overtime_warning}</p>}
  <div className="row"><h3>已完成總接單量：{packet?count:row.completed_count} 堂</h3><button type="button" onClick={()=>onDetail(row)}>核對完整薪資明細</button></div>
  {error?<p role="alert" className="alert">{error} <button onClick={()=>setAttempt(n=>n+1)}>重新載入</button></p>:!packet?<p role="status">正在載入完成訂單…</p>:orders.length?<div className="table-wrap"><table><thead><tr><th>日期／訂單</th><th>服務項目</th><th>堂數</th><th>服務分鐘</th><th>結帳</th></tr></thead><tbody>{orders.map(item=><tr key={`${item.kind}-${item.id}`}><td>{item.date}<small>{item.kind} · {item.reference}</small></td><td>{item.name||item.service_name}</td><td>{item.quantity||1}</td><td>{Number(item.notice_minutes??(Number(item.duration_minutes||0)*Number(item.quantity||1)))}</td><td>{{settled:'已結帳',unsettled:'待結帳',refunded:'已退款'}[item.settlement_status]||'—'}</td></tr>)}</tbody></table></div>:<Empty>本期沒有已完成訂單。</Empty>}
 </div>;
}
export default function PayrollSettlementList({rows,total,from,to,ruleId,onDetail,readOnly=false}){
 const [opened,setOpened]=useState(new Set());
 return <div className="payroll-person-list">{rows.map(row=><article key={row.staff_id} className="card payroll-person">
  <button className="payroll-person-toggle" type="button" disabled={readOnly} aria-expanded={!readOnly&&opened.has(row.staff_id)} aria-controls={`payroll-person-${row.staff_id}`} onClick={()=>setOpened(current=>{const next=new Set(current);next.has(row.staff_id)?next.delete(row.staff_id):next.add(row.staff_id);return next;})}>
   <span><strong>{row.employee}</strong><small>{row.role}{row.departed_on?` · 離職 ${row.departed_on}`:''}</small></span><span><strong>{row.completed_count} 堂</strong><small>完成 · {(Number(row.service_minutes)/60).toFixed(1)} 小時</small></span><span><strong>{money(row.total_cents)}</strong><small>應發</small></span><span aria-hidden="true">{opened.has(row.staff_id)?'−':'＋'}</span>
  </button><div id={`payroll-person-${row.staff_id}`} hidden={readOnly||!opened.has(row.staff_id)}>{!readOnly&&opened.has(row.staff_id)&&<CompletedOrders row={row} from={from} to={to} ruleId={ruleId} onDetail={onDetail}/>}</div>
 </article>)}{!rows.length&&<Empty>本期沒有需要計算的人員。</Empty>}<p className="payroll-list-total">合計 {rows.length} 人 · 應發 <strong>{money(total)}</strong></p></div>;
}
