import { useEffect, useState } from 'react';
import './optical.css';
import { api, unwrap } from '../api/client';
import { createCustomer, listCustomers, listProducts, getSettings, type Customer, type Product } from '../api/endpoints';

type Rx = { id:number; doctor:string; prescribedAt:string; notes:string|null } & Record<string, string|number|null>;
type Order = { id:number; status:string; expectedAt:string|null; paid:number; balance:number; gstAmount:number;
  prescription:Rx; bill:{ billNo:string; total:number; customer:Customer|null;
    items?:Array<{id:number;qty:number;product:{name:string}}> };
  returns?:Array<{items:Array<{billItemId:number;qty:number}>}>;
  history:Array<{status:string;createdAt:string}> };
const eyes = ['right','left'] as const;
const fields = ['Sph','Cyl','Axis','Add','Pd'] as const;
const today = () => new Date().toISOString().slice(0,10);
const money = (v:number) => '₹' + v.toFixed(2);
const message = (e:unknown) => e instanceof Error ? e.message : 'Request failed';
const rxLabel = (r:Rx) => r.doctor + ' · ' + r.prescribedAt.slice(0,10);
function whatsapp(phone:string|null|undefined, text:string) {
  const digits = (phone ?? '').replace(/\D/g,'');
  return digits ? 'https://wa.me/' + (digits.length === 10 ? '91' + digits : digits) + '?text=' + encodeURIComponent(text) : '';
}
export default function Optical() {
  const [tab,setTab] = useState<'sale'|'orders'|'reports'|'settings'>('sale');
  const [error,setError] = useState(''); const [notice,setNotice] = useState('');
  const [search,setSearch] = useState(''); const [customers,setCustomers] = useState<Customer[]>([]);
  const [customer,setCustomer] = useState<Customer|null>(null);
  const [newName,setNewName] = useState(''); const [newPhone,setNewPhone] = useState('');
  const [rxs,setRxs] = useState<Rx[]>([]); const [rxId,setRxId] = useState(0);
  const [rxForm,setRxForm] = useState<Record<string,string>>({doctor:'',prescribedAt:today()});
  const [showRx,setShowRx] = useState(false);
  const [products,setProducts] = useState<Product[]>([]); const [productId,setProductId] = useState(0);
  const [qty,setQty] = useState(1); const [lines,setLines] = useState<Array<{productId:number;qty:number}>>([]);
  const [discount,setDiscount] = useState(0); const [expected,setExpected] = useState('');
  const [pays,setPays] = useState<Record<string,number>>({CASH:0,UPI:0,CARD:0});
  const [orders,setOrders] = useState<Order[]>([]); const [view,setView] = useState('');
  const [selected,setSelected] = useState<Order|null>(null);
  const [size,setSize] = useState<'A4'|'A5'>('A4'); const [pdf,setPdf] = useState('');
  const [extra,setExtra] = useState<Record<string,number>>({CASH:0,UPI:0,CARD:0});
  const [returnQty,setReturnQty] = useState<Record<number,number>>({});
  const [reason,setReason] = useState(''); const [report,setReport] = useState<Record<string, unknown> | null>(null);
  const [config,setConfig] = useState({invoiceLogoPath:'',invoiceTerms:'',invoiceWarranty:''});
  const [gst,setGst] = useState({enabled:false,rate:0,inclusive:true});
  const [busy,setBusy] = useState(false);
  async function run(fn:()=>Promise<void>) {
    setError(''); setNotice(''); setBusy(true);
    try { await fn(); } catch(e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function loadOrders(v=view) {
    setOrders(await unwrap<Order[]>(api.get('/api/optical/orders',{params:{view:v}})));
  }
  useEffect(() => {
    void run(async () => {
      const [p,s] = await Promise.all([listProducts(),getSettings()]);
      setProducts(p); setGst({enabled:s.gstEnabled === 'true',rate:Number(s.gstRate || 0),inclusive:s.gstType !== 'EXCLUSIVE'});
      const cfg = s as unknown as Record<string,string>;
      setConfig({invoiceLogoPath:cfg.invoiceLogoPath || '',invoiceTerms:cfg.invoiceTerms || '',invoiceWarranty:cfg.invoiceWarranty || ''});
    });
  }, []);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf); }, [pdf]);
  async function chooseCustomer(c:Customer) {
    setCustomer(c); setRxId(0); setShowRx(false);
    setRxs(await unwrap<Rx[]>(api.get('/api/optical/customers/' + c.id + '/prescriptions')));
  }
  async function saveRx() {
    if (!customer) return;
    const r = await unwrap<Rx>(api.post('/api/optical/customers/' + customer.id + '/prescriptions',rxForm));
    setRxs([r,...rxs]); setRxId(r.id); setShowRx(false);
    setRxForm({doctor:'',prescribedAt:today()}); setNotice('Prescription saved');
  }
  const subtotal = lines.reduce((s,l) => s + (products.find(p => p.id === l.productId)?.price ?? 0)*l.qty,0);
  const net = Math.max(0,subtotal-discount);
  const total = net + (gst.enabled && !gst.inclusive ? net*gst.rate/100 : 0);
  const paid = Object.values(pays).reduce((s,n)=>s+n,0);
  const paymentList = (p:Record<string,number>) => Object.entries(p).filter(([,n])=>n>0).map(([method,amount])=>({method,amount}));
  async function createOrder() {
    const cfg = await window.desktop.getConfig();
    if (!customer || !rxId || !lines.length || !cfg.counterId) throw new Error('Choose customer, prescription, items and a configured counter');
    const order = await unwrap<Order>(api.post('/api/optical/orders',{
      customerId:customer.id,prescriptionId:rxId,counterId:cfg.counterId,items:lines,discount,
      expectedAt:expected || undefined,payments:paymentList(pays)
    }));
    setLines([]); setDiscount(0); setPays({CASH:0,UPI:0,CARD:0}); setExpected('');
    setSelected(order); setTab('orders'); await loadOrders(); setNotice('Order created');
  }
  // Preview the server-generated PDF before saving or printing it.
  async function preview(o:Order) {
    const r = await api.get('/api/optical/orders/' + o.id + '/invoice.pdf',{params:{size},responseType:'blob'});
    setPdf(URL.createObjectURL(r.data as Blob));
  }
  async function refreshOrder(id:number) {
    setSelected(await unwrap<Order>(api.get('/api/optical/orders/' + id))); await loadOrders();
  }
  function openTab(t:typeof tab) {
    setTab(t); setSelected(null); setPdf('');
    if (t === 'orders') void run(()=>loadOrders());
    if (t === 'reports') void run(async()=>setReport(await unwrap(api.get('/api/optical/reports'))));
  }
  return <div className="list-screen optical-desk">
    <div className="page-head"><h2>Optical desk</h2></div>
    <div className="toolbar">{(['sale','orders','reports','settings'] as const).map(t =>
      <button key={t} className={'btn btn-sm ' + (tab === t ? '' : 'btn-secondary')} onClick={()=>openTab(t)}>{t}</button>)}</div>
    {error && <div className="error">{error}</div>}{notice && <div className="success-note">{notice}</div>}
    {tab === 'sale' && <div>
      <h3>1. Customer and prescription</h3>
      <form className="toolbar" onSubmit={e=>{e.preventDefault();void run(async()=>setCustomers(await listCustomers(search)));}}>
        <input placeholder="Mobile number or name" value={search} onChange={e=>setSearch(e.target.value)} />
        <button disabled={busy}>Search</button>
      </form>
      {customers.map(c=><button key={c.id} className="btn btn-sm btn-secondary" onClick={()=>void run(()=>chooseCustomer(c))}>{c.name} · {c.phone}</button>)}
      <form className="toolbar" onSubmit={e=>{e.preventDefault();void run(async()=>{
        const c=await createCustomer({name:newName,phone:newPhone || undefined}); await chooseCustomer(c);setNewName('');setNewPhone('');
      });}}>
        <input required placeholder="New customer name" value={newName} onChange={e=>setNewName(e.target.value)} />
        <input placeholder="Mobile" value={newPhone} onChange={e=>setNewPhone(e.target.value)} />
        <button disabled={busy}>Create customer</button>
      </form>
      {customer && <><p>Customer · {customer.name} {customer.phone}</p>
        <select value={rxId} onChange={e=>setRxId(Number(e.target.value))}>
          <option value={0}>Choose saved prescription</option>{rxs.map(r=><option key={r.id} value={r.id}>{rxLabel(r)}</option>)}
        </select>
        <button className="btn btn-sm" onClick={()=>setShowRx(!showRx)}>New prescription</button>
        {showRx && <form onSubmit={e=>{e.preventDefault();void run(saveRx);}}>
          <div className="row-2"><label>Doctor<input required value={rxForm.doctor} onChange={e=>setRxForm({...rxForm,doctor:e.target.value})}/></label>
          <label>Date<input required type="date" value={rxForm.prescribedAt} onChange={e=>setRxForm({...rxForm,prescribedAt:e.target.value})}/></label></div>
          <table><thead><tr><th>Eye</th>{fields.map(f=><th key={f}>{f.toUpperCase()}</th>)}</tr></thead>
            <tbody>{eyes.map(eye=><tr key={eye}><td>{eye === 'right' ? 'R' : 'L'}</td>{fields.map(f=>{
              const k=eye+f; return <td key={f}><input type="number" step={f === 'Axis' ? 1 : f === 'Pd' ? 'any' : 0.25}
                min={f === 'Axis' || f === 'Pd' ? 0 : undefined} max={f === 'Axis' ? 180 : f === 'Pd' ? 100 : undefined}
                style={{width:75}} value={rxForm[k] ?? ''} onChange={e=>setRxForm({...rxForm,[k]:e.target.value})}/></td>;
            })}</tr>)}</tbody></table>
          <label>Notes<input value={rxForm.notes ?? ''} onChange={e=>setRxForm({...rxForm,notes:e.target.value})}/></label>
          <button disabled={busy}>Save prescription</button>
        </form>}
        {rxs.length > 0 && <details><summary>Prescription history</summary>{rxs.map(r=><p key={r.id}>{rxLabel(r)} · R {String(r.rightSph ?? '—')} / L {String(r.leftSph ?? '—')}</p>)}</details>}
      </>}
      <h3>2. Frames, lenses and services</h3>
      <div className="toolbar"><select value={productId} onChange={e=>setProductId(Number(e.target.value))}>
        <option value={0}>Choose item</option>{products.map(p=><option key={p.id} value={p.id}>{p.name} · {money(p.price)}</option>)}
      </select><input type="number" min={1} step={1} value={qty} onChange={e=>setQty(Number(e.target.value))} style={{width:75}}/>
      <button onClick={()=>{if(productId && Number.isInteger(qty) && qty>0){setLines([...lines,{productId,qty}]);setProductId(0);setQty(1);}}}>Add</button></div>
      {lines.map((l,i)=><p key={i}>{products.find(p=>p.id===l.productId)?.name} × {l.qty}
        <button className="link-btn" onClick={()=>setLines(lines.filter((_,j)=>j!==i))}>Remove</button></p>)}
      <h3>3. Discount and advance</h3>
      <div className="row-2"><label>Discount<input type="number" min={0} value={discount} onChange={e=>setDiscount(Number(e.target.value))}/></label>
      <label>Expected delivery<input type="date" value={expected} onChange={e=>setExpected(e.target.value)}/></label></div>
      <div className="row-2">{Object.keys(pays).map(m=><label key={m}>{m}<input type="number" min={0} step=".01" value={pays[m]} onChange={e=>setPays({...pays,[m]:Number(e.target.value)})}/></label>)}</div>
      <p>Estimated total {money(total)} · Advance {money(paid)} · Balance {money(total-paid)}</p>
      <button disabled={busy} onClick={()=>void run(createOrder)}>Create optical order</button>
    </div>}
    {tab === 'orders' && <div>
      <div className="toolbar">{[['','All'],['ready','Ready today'],['overdue','Overdue'],['balance','Pending balances']].map(([v,label])=>
        <button key={v} className="btn btn-sm btn-secondary" onClick={()=>{setView(v);void run(()=>loadOrders(v));}}>{label}</button>)}</div>
      {selected && <section className="card">
        <h3>{selected.bill.billNo} · {selected.status}</h3>
        <p>{selected.bill.customer?.name} · {rxLabel(selected.prescription)} · Balance {money(selected.balance)}</p>
        <p>{selected.history.map(h=>h.status).join(' → ')}</p>
        {({Ordered:'Sent to lab','Sent to lab':'Ready',Ready:'Delivered'} as Record<string,string>)[selected.status] &&
          <button disabled={busy} onClick={()=>void run(async()=>{
            const next=({Ordered:'Sent to lab','Sent to lab':'Ready',Ready:'Delivered'} as Record<string,string>)[selected.status];
            await unwrap(api.post('/api/optical/orders/' + selected.id + '/status',{status:next}));await refreshOrder(selected.id);
          })}>Mark {({Ordered:'Sent to lab','Sent to lab':'Ready',Ready:'Delivered'} as Record<string,string>)[selected.status]}</button>}
        {selected.status === 'Ready' && whatsapp(selected.bill.customer?.phone,'Your glasses are ready for collection.') &&
          <a href={whatsapp(selected.bill.customer?.phone,'Your glasses are ready for collection.')} target="_blank" rel="noreferrer">Ready message</a>}
        {selected.balance > 0 && selected.status !== 'Returned' && <div>
          {Object.keys(extra).map(m=><label key={m}>{m}<input type="number" min={0} step=".01" value={extra[m]} onChange={e=>setExtra({...extra,[m]:Number(e.target.value)})}/></label>)}
          <button onClick={()=>void run(async()=>{await unwrap(api.post('/api/optical/orders/' + selected.id + '/payments',{payments:paymentList(extra)}));
            setExtra({CASH:0,UPI:0,CARD:0});await refreshOrder(selected.id);})}>Record payment</button>

        </div>}
        <div className="toolbar"><select value={size} onChange={e=>setSize(e.target.value as 'A4'|'A5')}><option>A4</option><option>A5</option></select>
          <button onClick={()=>void run(()=>preview(selected))}>Preview invoice PDF</button>
          <button onClick={()=>void run(async()=>{
            const r=await api.get('/api/optical/orders/' + selected.id + '/invoice.pdf',{params:{size},responseType:'arraybuffer'});
            await window.desktop.saveFile(selected.bill.billNo.replace(/[^a-zA-Z0-9_-]/g,'-') + '.pdf',r.data as ArrayBuffer);
          })}>Save PDF</button>
          {whatsapp(selected.bill.customer?.phone,'Invoice ' + selected.bill.billNo + ' is ready.') &&
            <a target="_blank" rel="noreferrer" href={whatsapp(selected.bill.customer?.phone,'Invoice ' + selected.bill.billNo + ' is ready.')}>WhatsApp message</a>}
        </div>
        {pdf && <div className="optical-pdf-overlay"><section>
          <div className="toolbar"><strong>Invoice PDF preview</strong><button onClick={()=>setPdf('')}>Close preview</button></div>
          <iframe title="Invoice PDF preview" src={pdf}/>
        </section></div>}
        {selected.status !== 'Returned' && <details><summary>Return items / exchange</summary>
          {(selected.bill.items ?? []).map(i=>{
            const already=(selected.returns ?? []).flatMap(r=>r.items).filter(r=>r.billItemId===i.id).reduce((s,r)=>s+r.qty,0);
            return <label key={i.id}>{i.product.name} · {i.qty-already} remaining
              <input type="number" min={0} max={i.qty-already} step={1} value={returnQty[i.id] ?? 0}
                onChange={e=>setReturnQty({...returnQty,[i.id]:Number(e.target.value)})}/></label>;
          })}
          <input placeholder="Return reason" value={reason} onChange={e=>setReason(e.target.value)}/>
          <button onClick={()=>{if(window.confirm('Return the selected items and refund any paid amount due?')) void run(async()=>{
            const items=Object.entries(returnQty).filter(([,qty])=>qty>0).map(([id,qty])=>({billItemId:Number(id),qty}));
            await unwrap(api.post('/api/optical/orders/' + selected.id + '/return',{reason,items}));
            setReason('');setReturnQty({});setPdf('');await refreshOrder(selected.id);
          });}}>Record return</button>
          <p>For an exchange, record the replacement as a new optical sale.</p>
        </details>}
      </section>}
          <table><thead><tr><th>Invoice</th><th>Customer</th><th>Status</th><th>Expected</th><th>Balance</th><th></th></tr></thead>
      <tbody>{orders.map(o=><tr key={o.id}><td>{o.bill.billNo}</td><td>{o.bill.customer?.name}</td><td>{o.status}</td>
        <td>{o.expectedAt?.slice(0,10) ?? '—'}</td><td>{money(o.balance)}</td><td><button onClick={()=>void run(async()=>{setPdf('');setReturnQty({});await refreshOrder(o.id);})}>Open</button></td></tr>)}</tbody></table>
    </div>}
    {tab === 'reports' && <section><h3>Optical reports</h3>
      <button onClick={()=>void run(async()=>{const r=await api.get('/api/optical/reports.xlsx',{responseType:'arraybuffer'});
        await window.desktop.saveFile('optical-reports.xlsx',r.data as ArrayBuffer);})}>Export Excel</button>
      {report && Object.entries(report).map(([k,v])=><details key={k} open><summary>{k}</summary><pre>{JSON.stringify(v,null,2)}</pre></details>)}
    </section>}
    {tab === 'settings' && <form onSubmit={e=>{e.preventDefault();void run(async()=>{await unwrap(api.put('/api/settings',config));setNotice('Invoice settings saved');});}}>
      <h3>Invoice settings</h3>{(Object.keys(config) as Array<keyof typeof config>).map(k=><label key={k}>{k}
        <input value={config[k]} onChange={e=>setConfig({...config,[k]:e.target.value})}/></label>)}<button>Save settings</button>
    </form>}
  </div>;
}
