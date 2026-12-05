import { useEffect, useRef, useState } from 'react';
import { Empty, Field } from './OperationsShared.jsx';
import { errorText, money, rpc } from './lib/spa.js';
import { createRequestId } from './lib/request-id.js';
import { preserveSelectedCoupon, reconcilePosCart } from './lib/operations-drafts.js';
import { isProductCategoryAvailable } from './lib/product-categories.js';
import { posEligibleStaff } from './lib/staff-work-roles.js';
import { posDiscounts, posDiscountCents } from './lib/pos-discounts.js';

export default function PosWorkspace({ catalog, customers, onReload }) {
  const [section, setSection] = useState('all'), [category, setCategory] = useState('all'), [query, setQuery] = useState('');
  const [cart, setCart] = useState([]), [customer, setCustomer] = useState(''), [method, setMethod] = useState('cash');
  const [discount, setDiscount] = useState('none'), [note, setNote] = useState(''), [done, setDone] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [coupons, setCoupons] = useState([]);
  const [coupon, setCoupon] = useState(''), [couponLoading, setCouponLoading] = useState(false), [couponError, setCouponError] = useState(false);
  const [memberPhone,setMemberPhone]=useState(''),[member,setMember]=useState(null),[memberLoading,setMemberLoading]=useState(false),[memberError,setMemberError]=useState(''),[memberSearched,setMemberSearched]=useState(false),[lookupAttempt,setLookupAttempt]=useState(0);
  const running = useRef(false), attempt = useRef(null);
  useEffect(()=>{let live=true;setMember(null);setCustomer('');setMemberError('');setMemberSearched(false);
    if(memberPhone.replace(/\D/g,'').length<8){setMemberLoading(false);return;}
    setMemberLoading(true);const timer=setTimeout(()=>rpc('spa_pos_customer_lookup',{p_phone:memberPhone}).then(value=>{if(live){setMember(value);setCustomer(value?.id||'');setMemberSearched(true);}}).catch(value=>{if(live)setMemberError(errorText(value));}).finally(()=>{if(live)setMemberLoading(false);}),300);
    return()=>{live=false;clearTimeout(timer);};
  },[memberPhone,lookupAttempt]);
  useEffect(() => { setCoupon(''); setCoupons([]); setCouponError(false); }, [customer]);
  useEffect(() => {
    if (busy) return;
    let live = true;
    setCouponLoading(!!customer);
    if (customer) rpc('spa_customer_coupons_admin', { p_customer: customer }).then(rows => {
      if (live) { setCoupons(rows); setCoupon(selected => preserveSelectedCoupon(selected, rows)); setCouponError(false); }
    }).catch(value => {
      if (live) { setCouponError(true); setError(errorText(value)); if (value.message?.includes('FORBIDDEN')) { setCoupons([]); setCoupon(''); } }
    }).finally(() => { if (live) setCouponLoading(false); });
    return () => { live = false; };
  }, [customer, catalog, busy]);
  useEffect(() => { if (!busy) setCart(rows => reconcilePosCart(rows, catalog)); }, [catalog, busy]);
  const categories = (catalog.product_categories || []).filter(value => value.active && !value.archived_at);
  useEffect(() => { if (category !== 'all' && !categories.some(value => value.id === category)) setCategory('all'); }, [catalog, category]);
  const products = catalog.products.filter(value => value.status === 'active' && Number(value.inventory) > 0 && isProductCategoryAvailable(value, catalog.product_categories))
    .map(value => ({ ...value, item_type: 'product', key: `product:${value.id}` }));
  const services = catalog.services.filter(value => value.status === 'active' && value.active !== false).map(value => ({ ...value, item_type: 'service', key: `service:${value.id}` }));
  const items = [...(section !== 'services' ? products.filter(value => category === 'all' || value.category_id === category) : []), ...(section !== 'products' ? services : [])]
    .filter(value => `${value.name} ${value.sku || value.code || ''}`.toLowerCase().includes(query.toLowerCase()));
  const eligible = item => posEligibleStaff(item, catalog);
  const change = (key, update) => setCart(rows => rows.map(value => value.key === key ? { ...value, ...update } : value));
  const add = item => setCart(rows => {
    const found = rows.find(value => value.key === item.key), limit = item.item_type === 'product' ? Number(item.inventory) : 99;
    return found ? rows.map(value => value.key === item.key ? { ...value, quantity: Math.min(limit, value.quantity + 1) } : value) :
      [...rows, { ...item, quantity: 1, staff_id: '', designated_client: false, self_sourced_client: false }];
  });
  const cartInvalid = cart.some(item => !eligible(item).some(person => person.id === item.staff_id) || (
    item.item_type === 'product' ? !products.some(value => value.id === item.id) || item.quantity > Number(item.inventory) : !services.some(value => value.id === item.id)
  ));
  const couponDiscount = Number(coupons.find(value => value.id === coupon)?.amount_cents || 0);
  const subtotal = cart.reduce((value, item) => value + Number(item.price_cents) * item.quantity, 0);
  let discountCents = null;
  try { discountCents = posDiscountCents(subtotal, discount); } catch {}
  const total = subtotal - (discountCents ?? 0) - couponDiscount;
  const canCheckout = !busy && !memberLoading && (!memberPhone.trim()||!!member) && !couponLoading && !couponError && cart.length > 0 && !cartInvalid && total >= 0 && discountCents != null && discountCents >= 0;
  async function checkout() {
    if (running.current || !canCheckout) return;
    running.current = true; setBusy(true); setError(''); setDone('');
    try {
      const payload = { p_customer: customer || null, p_items: cart.map(item => ({ item_type: item.item_type, item_id: item.id, quantity: item.quantity,
        staff_id: item.staff_id, designated_client: !!(item.designated_client||item.self_sourced_client), self_sourced_client: false })),
        p_discount_code: discount, p_method: method, p_note: note, p_coupon: coupon || null, p_expected_total: total };
      const fingerprint = JSON.stringify(payload);
      if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, id: createRequestId() };
      const sale = await rpc('spa_pos_checkout_discount', { ...payload, p_request: attempt.current.id });
      attempt.current = null;
      setDone(`${sale.reference} · ${money(sale.total_cents)}`);
      setCart([]); setDiscount('none'); setCoupon(''); setCoupons([]); setNote('');
      await onReload();
    } catch (value) {
      setError(errorText(value));
      if (/PRICE_CHANGED|INSUFFICIENT_INVENTORY|UNAVAILABLE|INVALID_STAFF/.test(value.message || '')) await onReload();
    } finally { running.current = false; setBusy(false); }
  }
  return <>
    <div className="os-page-title"><div><h2>門店 POS</h2><p className="muted">每筆服務指定實際技師，每筆商品指定銷售人員；折後淨額與人員歸屬直接連入薪資。</p></div></div>
    {done && <p className="success" role="status">完成收款：{done}</p>}{error && <p className="alert" role="alert">{error}</p>}
    <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div className="toolbar"><nav>{[['all', '全部'], ['services', '服務'], ['products', '商品']].map(([id, label]) => <button key={id} className={section === id ? 'active' : ''} onClick={() => setSection(id)}>{label}</button>)}</nav>
        <input aria-label="搜尋 POS 項目" placeholder="搜尋服務、商品、代碼或 SKU" value={query} onChange={event => setQuery(event.target.value)}/>
        {section !== 'services' && <select aria-label="商品分類" value={category} onChange={event => setCategory(event.target.value)}><option value="all">全部商品分類</option>{categories.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}</select>}
      </div>
      <div className="split os-pos"><section>{!items.length && <Empty>沒有可銷售項目。</Empty>}<div className="grid">{items.map(item => <button className="card os-product-button" key={item.key} disabled={!eligible(item).length} onClick={() => add(item)}>
        <span className="badge">{item.item_type === 'service' ? '服務' : item.category_name || '商品'}</span><strong>{item.name}</strong><span>{money(item.price_cents)}</span>
        <small>{item.item_type === 'service' ? `${item.duration_minutes} 分鐘 · ${eligible(item).length} 位合資格技師` : `庫存 ${item.inventory} ${item.unit_label || '件'}`}</small>
      </button>)}</div></section>
      <section className="card"><h2>本次銷售</h2>{!cart.length && <Empty>點選服務或商品，再選擇該筆提成人員。</Empty>}
        {cart.map(item => {
          const people = eligible(item), person = people.find(value => value.id === item.staff_id), isService = item.item_type === 'service';
          return <div className="os-cart-row os-cart-item" key={item.key}>
            <span><span className="badge">{isService ? '服務' : '商品'}</span> {item.name}<small>{money(item.price_cents)} × {item.quantity}</small></span>
            <div className="row"><button onClick={() => change(item.key, { quantity: Math.max(1, item.quantity - 1) })}>−</button><button onClick={() => change(item.key, { quantity: Math.min(isService ? 99 : Number(item.inventory), item.quantity + 1) })}>＋</button><button onClick={() => setCart(rows => rows.filter(value => value.key !== item.key))}>移除</button></div>
            <Field label={isService ? '實際服務技師（必選）' : '銷售人員／商品提成（必選）'}><select required value={item.staff_id} onChange={event => change(item.key, { staff_id: event.target.value, self_sourced_client: false })}>
              <option value="">{isService ? '請選實際技師' : '請選銷售人員'}</option>
              {item.staff_id && !person && <option value={item.staff_id} disabled>原人員已失效，請重新選擇</option>}
              {people.map(value => <option key={value.id} value={value.id}>{value.name} · {value.job_title_name || value.title}</option>)}
            </select></Field>
            {isService && <label className="pos-designated-check"><input type="checkbox" checked={!!(item.designated_client||item.self_sourced_client)} onChange={event=>change(item.key,{designated_client:event.target.checked,self_sourced_client:false})}/>指定客</label>}

          </div>;
        })}
        <div className="pos-member-search"><Field label="顧客電話（選填）"><input type="tel" inputMode="tel" autoComplete="off" maxLength={25} value={memberPhone} placeholder="輸入完整電話查找會員" onChange={event=>{setMemberPhone(event.target.value);setCustomer('');setMember(null);}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();setLookupAttempt(n=>n+1);}}}/></Field><div className="actions"><button type="button" disabled={memberLoading||memberPhone.replace(/\D/g,'').length<8} onClick={()=>setLookupAttempt(n=>n+1)}>查找會員</button>{memberPhone&&<button type="button" onClick={()=>{setMemberPhone('');setCustomer('');setMember(null);}}>改為散客</button>}</div>
         {memberLoading&&<p role="status">正在查找會員…</p>}{memberError&&<p role="alert" className="alert">{memberError}</p>}{member&&<p className="pos-member-result" role="status"><strong>{member.name}</strong> · {member.customer_type==='member'?'會員':'一般顧客'} · {member.tier}<br/>儲值餘額 {money(member.balance_cents)}</p>}{!memberLoading&&memberSearched&&!member&&<p role="status">找不到此電話的有效顧客，請確認電話或改為散客。</p>}
        </div>
        <Field label="會員優惠券"><select disabled={!customer || couponLoading} value={coupon} onChange={event => setCoupon(event.target.value)}><option value="">{couponLoading ? '讀取優惠券…' : '不使用'}</option>{coupons.map(value => <option key={value.id} value={value.id}>{value.code} · {money(value.amount_cents)}</option>)}</select></Field>
        <Field label="折扣"><select value={discount} onChange={event=>setDiscount(event.target.value)}>{posDiscounts.map(choice=><option key={choice.code} value={choice.code}>{choice.label}</option>)}</select></Field>
        <Field label="收款方式"><select value={method} onChange={event => setMethod(event.target.value)}><option value="cash">現金</option><option value="card">刷卡</option><option value="transfer">轉帳</option></select></Field>
        <Field label="備註"><textarea maxLength={1000} value={note} onChange={event => setNote(event.target.value)}/></Field>
        <div className="pos-receivable" aria-label="本次收款明細"><p><span>商品／服務小計</span><strong>{money(subtotal)}</strong></p><p><span>{posDiscounts.find(choice=>choice.code===discount)?.label||'折扣'}</span><strong>− {money(discountCents ?? 0)}</strong></p><p><span>優惠券</span><strong>− {money(couponDiscount)}</strong></p><p className="metric"><span>本次應收（即時收款）</span><strong>{money(Math.max(0, total))}</strong></p></div>
        {couponDiscount > 0 && <p className="muted">已扣優惠券 {money(couponDiscount)}，成功收款後才核銷。</p>}
        {cartInvalid && <p className="alert">每筆服務與商品都必須指定有效人員；請核對人員資格、分類、上架狀態及庫存。</p>}
        {(discountCents == null || discountCents < 0) && <p className="alert">請選擇有效的折扣方案。</p>}
        {total < 0 && <p className="alert">總折扣不可超過本次銷售金額。</p>}
        <p className="muted">「本次應收」是這張 POS 訂單現在要完成的收款；按下確認後訂單直接記為已付款，不會建立掛帳或日後應收帳款。</p>
        <button className="primary" disabled={!canCheckout} onClick={checkout}>{busy ? '收款中…' : '確認收款'}</button>
      </section></div>
    </fieldset>
  </>;
}
