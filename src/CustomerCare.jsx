import { useEffect, useState } from 'react';
import { dateTime, errorText, rpc } from './lib/spa.js';
import { Empty, MutationForm } from './OperationsShared.jsx';

export function CustomerCareSearch({ query, customer }) {
  const [matches,setMatches]=useState(null);
  const [selected,setSelected]=useState(customer);
  const [error,setError]=useState('');
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    if(customer)return;
    let live=true;
    setError('');
    rpc('spa_care_search',{p_query:query}).then(rows=>{
      if(!live)return;
      setMatches(rows);
      if(rows.length===1)setSelected(rows[0].id);
    }).catch(e=>{if(live)setError(errorText(e));});
    return ()=>{live=false;};
  },[customer,query,attempt]);
  if(error)return <p role="alert" className="alert">{error} <button onClick={()=>retry(n=>n+1)}>重新搜尋</button></p>;
  if(selected)return <>
    {matches?.length>1&&<button onClick={()=>setSelected(null)}>← 返回同名清單</button>}
    <CustomerCare key={selected} customer={selected}/>
  </>;
  if(!matches)return <Empty>正在查詢顧客…</Empty>;
  if(!matches.length)return <Empty>查無可查看的顧客。請確認完整姓名或本人的預約編號。</Empty>;
  return <section className="care-matches">
    <p>找到 {matches.length} 位同名顧客，請核對日期或改用預約編號。</p>
    {matches.map(row=><button key={row.id} onClick={()=>setSelected(row.id)}>
      <strong>{row.name}</strong>
      <span>{row.my_visit?'我的預約 · '+dateTime(row.my_visit):'尚無本人預約'}</span>
      <span>{row.last_visit?`最近服務 · ${dateTime(row.last_visit)} · ${row.therapist||'未記錄'} · ${row.service}`:'尚無服務紀錄'}</span>
    </button>)}
  </section>;
}

function Service({item}) {
  return <div className="care-service">
    <strong>{item.therapist||'技師未記錄'} · {item.service}</strong>
    <span>{item.starts_at?dateTime(item.starts_at):'日期未記錄'} · {item.minutes?item.minutes+' 分鐘':'時長未記錄'}{item.quantity>1&&` × ${item.quantity}`}{item.source==='pos'&&' · 門店 POS'}</span>
    {item.note&&<p>預約備註　{item.note}</p>}
  </div>;
}

function CareEditor({customer,original,preference,onSaved,cancel}){
  const [body,setBody]=useState(original?.body||'');
  const [conflict,setConflict]=useState(false);
  const [saving,setSaving]=useState(false);
  const [latest,setLatest]=useState(null);
  const [readError,setReadError]=useState('');
  const title=preference?'服務偏好與習慣':original?'編輯我的備註':'新增服務備註';
  const reload=async()=>{
    setReadError('');
    try{
      const next=await rpc('spa_customer_care',{p_customer:customer});
      const current=next.notes.find(n=>n.id===original?.id||(preference&&n.id===customer));
      if(!current?.editable)throw new Error('CARE_UNAVAILABLE');
      setLatest(current);
      setConflict(false);
    }catch(e){setReadError(errorText(e));}
  };
  const save=async request=>{
    setSaving(true);
    try{
      const result=await rpc('spa_care_save',{
        p_customer:customer,p_id:preference?customer:original?.id||request,
        p_body:body.trim(),p_revision:latest?.revision??original?.revision??0
      });
      onSaved(result);
    }catch(e){
      if(e.message?.includes('CARE_CONFLICT'))setConflict(true);
      throw e;
    }finally{setSaving(false);}
  };
  return <MutationForm action={save} onSaved={()=>{}} submit={preference?'儲存偏好':'儲存備註'}
    disabled={conflict||(!preference&&!body.trim())||body.trim()===(latest?.body??original?.body??'')}>
    {latest&&<p className="alert">最新內容　{latest.body||'已清空'}。請核對並整合後再儲存。</p>}
    <label>{title}
      <textarea autoFocus disabled={saving} rows={4} maxLength={1000} value={body}
        placeholder={preference?'例如喜歡輕柔力道、偏低水溫':'記錄本次服務與下次需留意的細節'}
        onChange={event=>setBody(event.target.value)}/>
    </label>
    <small>店主與可查看此客人的技師皆可閱讀。請勿記錄電話或其他聯絡資料。{body.length} / 1000</small>
    <div className="actions">
      <button type="button" disabled={saving} onClick={cancel}>取消編輯</button>
      {conflict&&<button type="button" onClick={reload}>讀取最新版並保留草稿</button>}
    </div>
    {readError&&<p role="alert" className="alert">{readError}</p>}
  </MutationForm>;
}

export default function CustomerCare({customer}){
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [edit,setEdit]=useState(null);
  const [notice,setNotice]=useState('');
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    let live=true;
    setError('');setData(null);setEdit(null);setNotice('');
    rpc('spa_customer_care',{p_customer:customer}).then(next=>{if(live)setData(next);})
      .catch(e=>{if(live)setError(errorText(e));});
    return ()=>{live=false;};
  },[customer,attempt]);
  if(error)return <p role="alert" className="alert">{error} <button onClick={()=>retry(n=>n+1)}>重新載入</button></p>;
  if(!data)return <Empty>正在讀取服務紀錄…</Empty>;
  const preference=data.notes.find(n=>n.id===customer),notes=data.notes.filter(n=>n.id!==customer);
  const start=(kind,row)=>{setEdit({kind,row});setNotice('');};
  const editor=edit&&<CareEditor customer={customer} original={edit.row} preference={edit.kind==='preference'}
    cancel={()=>setEdit(null)} onSaved={result=>{setData(result);setEdit(null);setNotice('已儲存');}}/>;
  return <section className="customer-care">
    <div className="row"><h3>{data.name}</h3><span className="badge">{data.type==='member'?'會員':'消費客人'}</span>
      {!edit&&<button onClick={()=>retry(n=>n+1)}>更新紀錄</button>}
      {notice&&<span role="status">{notice}</span>}
    </div>
    <div className="care-latest">
      <strong>最近一次服務</strong>
      {data.history.length?<Service item={data.history[0]}/>:<p>尚無完成的療程。</p>}
    </div>
    <div className="row"><h3>服務偏好與習慣</h3>
      {!edit&&<button onClick={()=>start('preference',preference)}>編輯偏好</button>}
    </div>
    {edit?.kind==='preference'?editor:<>
      <p>{preference?.body||'尚未記錄服務偏好。'}</p>
      {preference&&<small>{preference.author} · {dateTime(preference.updated_at)} 更新</small>}
    </>}
    <div className="row"><h3>技師備註</h3>
      {!edit&&<button className="primary" onClick={()=>start('note')}>新增備註</button>}
    </div>
    {edit?.kind==='note'&&!edit.row&&editor}
    {!notes.length&&!edit&&<p>尚無備註。</p>}
    {notes.map(note=><article key={note.id}>
      <div className="row"><strong>{note.author}</strong><small>{dateTime(note.updated_at)}</small>
        {!edit&&note.editable&&<button onClick={()=>start('note',note)}>編輯備註</button>}
      </div>
      {edit?.row?.id===note.id?editor:<p>{note.body}</p>}
    </article>)}
    {data.history.length>1&&<details>
      <summary>更早的服務紀錄（{data.history.length-1}）</summary>
      {data.history.slice(1).map((row,index)=><Service key={index} item={row}/>)}
    </details>}
  </section>;
}
