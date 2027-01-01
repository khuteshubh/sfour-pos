import { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { api, unwrap } from '../api/client';

interface Frame {
  id: number; name: string; brand: string | null; model: string | null;
  frameSize: string | null; colour: string | null; shape: string | null;
  gender: string | null; mrp: number | null; price: number; barcode: string | null;
  costPrice?: number|null; material?: string|null; supplierName?: string|null;
  stockQty: number; lowStockAt: number; photoPath: string | null; isActive: boolean;
}
type Draft = { brand: string; model: string; frameSize: string; colour: string; shape: string;
  gender: string; mrp: string; price: string; costPrice:string; material:string; supplierName:string; barcode: string; stockQty: string; lowStockAt: string };
const blank: Draft = { brand:'', model:'', frameSize:'', colour:'', shape:'', gender:'',
  mrp:'', price:'', costPrice:'', material:'', supplierName:'', barcode:'', stockQty:'0', lowStockAt:'10' };
type LabelSettings = { width: number; height: number; mode: 'label' | 'a4'; printer: string; copies: number; start: number; gap: number; left: number; top: number };
const defaultLabel: LabelSettings = { width: 50, height: 30, mode:'label', printer:'', copies:1, start:1, gap:2, left:5, top:5 };
function readLabel(): LabelSettings {
  try { return { ...defaultLabel, ...JSON.parse(localStorage.getItem('frameLabelSettings') || '{}') }; }
  catch { return defaultLabel; }
}
function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}
function errorText(e: unknown) { return e instanceof Error ? e.message : 'Operation failed'; }
function Photo({ frame }: { frame: Frame }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!frame.photoPath) { setSrc(''); return; }
    let disposed = false, url = '';
    void api.get('/api/frames/' + frame.id + '/photo', { responseType:'blob' }).then(r => {
      if (!disposed) { url = URL.createObjectURL(r.data); setSrc(url); }
    }).catch(() => setSrc(''));
    return () => { disposed = true; if (url) URL.revokeObjectURL(url); };
  }, [frame.id, frame.photoPath]);
  return src ? <img src={src} alt={frame.name} style={{width:48,height:42,objectFit:'contain'}} /> : <span className="muted">—</span>;
}
function escapeHtml(s: unknown) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] || c));
}
function labelHtml(frames: Frame[], cfg: LabelSettings) {
  const w = Number(cfg.width), h = Number(cfg.height), gap = Number(cfg.gap);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 20 || h < 15 || w > 210 || h > 297 ||
    !Number.isFinite(gap) || gap < 0 || gap > 20 || !Number.isInteger(cfg.copies) || cfg.copies < 1 || cfg.copies > 100)
    throw new Error('Enter valid label dimensions and copies (1–100)');
  const left = Number(cfg.left), top = Number(cfg.top);
  if (!Number.isFinite(left) || !Number.isFinite(top) || left < 0 || top < 0 || left > 50 || top > 50)
    throw new Error('A4 margins must be between 0 and 50 mm');
  const cols = Math.floor((210 - left + gap) / (w + gap)), rows = Math.floor((297 - top + gap) / (h + gap));
  if (cfg.mode === 'a4' && (!cols || !rows || !Number.isInteger(cfg.start) || cfg.start < 1 || cfg.start > cols * rows))
    throw new Error('Invalid A4 starting position');
  const labels: string[] = [];
  for (const f of frames) {
    if (!f.barcode) throw new Error('Missing barcode for ' + f.name);
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    JsBarcode(svg, f.barcode, { format:'CODE128', displayValue:true, fontSize:10, height:28, margin:2, width:1.5 });
    const label = '<div class="label"><div>' + escapeHtml(f.brand) + ' ' + escapeHtml(f.model) +
      ' · ' + escapeHtml(f.frameSize) + '</div><div>MRP ' + escapeHtml(f.mrp ?? f.price) +
      '</div>' + svg.outerHTML + '</div>';
    for (let i=0; i<cfg.copies; i++) labels.push(label);
  }
  const page = cfg.mode === 'a4' ? 'A4' : w + 'mm ' + h + 'mm';
  const pages: string[] = [];
  if (cfg.mode === 'a4') {
    const capacity = cols * rows;
    const slots = Array(cfg.start - 1).fill('<div class="label"></div>').concat(labels);
    for (let i=0; i<slots.length; i+=capacity) pages.push('<section class="sheet">' + slots.slice(i,i+capacity).join('') + '</section>');
  } else pages.push(...labels.map(l => '<section class="single">' + l + '</section>'));
  return '<!doctype html><html><head><meta charset="utf-8"><style>@page{size:' + page +
    ';margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;font:10pt Arial,sans-serif}.sheet{display:grid;grid-template-columns:repeat(' +
    Math.max(1,cols) + ',' + w + 'mm);padding-left:' + left + 'mm;padding-top:' + top + 'mm;grid-auto-rows:' + h + 'mm;gap:' + gap + 'mm;break-after:page}.single{break-after:page}.sheet:last-child,.single:last-child{break-after:auto}.label{width:' +
    w + 'mm;height:' + h + 'mm;display:flex;flex-direction:column;justify-content:center;align-items:center;overflow:hidden;text-align:center;padding:1mm;font-size:9pt;line-height:1.1}.label svg{max-width:100%;max-height:65%;height:auto}</style></head><body>' + pages.join('') + '</body></html>';
}
export default function Frames() {
  const [frames,setFrames] = useState<Frame[]>([]);
  const [lowCount,setLowCount] = useState(0);
  const [filters,setFilters] = useState({ q:'', brand:'', colour:'', shape:'', gender:'', minPrice:'', maxPrice:'', archived:false, lowStock:false });
  const [draft,setDraft] = useState<Draft | null>(null);
  const [editing,setEditing] = useState<number | null>(null);
  const [photo,setPhoto] = useState<File | null>(null);
  const [message,setMessage] = useState(''); const [error,setError] = useState('');
  const [importPreview,setImportPreview] = useState<{kind:string; data:string; rows:Array<{row:number;values:Record<string,unknown>;errors:string[]}>}|null>(null);
  const [busy,setBusy] = useState(false); const [page,setPage] = useState(0);
  const [selected,setSelected] = useState<number[]>([]);
  const [label,setLabel] = useState<LabelSettings>(readLabel);
  const [showLabels,setShowLabels] = useState(false);
  const [adjust,setAdjust] = useState<Frame | null>(null);
  const [delta,setDelta] = useState(''); const [reason,setReason] = useState('');
  const [history,setHistory] = useState<Array<{ type:string; qtyChange:number; balanceAfter:number; note:string|null; createdAt:string; userName?:string }>|null>(null);
  const [historyName,setHistoryName] = useState('');
  const request = useRef(0);
  async function load() {
    const seq = ++request.current;
    void unwrap<Array<{id:number}>>(api.get('/api/frames/alerts')).then(r => setLowCount(r.length)).catch(() => {});
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([,v]) => v !== '' && v !== false).map(([k,v]) => [k,String(v)]));
      const rows = await unwrap<Frame[]>(api.get('/api/frames',{params}));
      if (seq === request.current) { setFrames(rows); setPage(0); }
    } catch(e) { if (seq === request.current) setError(errorText(e)); }
  }
  useEffect(() => { setSelected([]); }, [filters]);
  useEffect(() => { const t = window.setTimeout(() => void load(), 250); return () => window.clearTimeout(t); }, [filters]);
  function edit(f?: Frame) {
    setError(''); setMessage(''); setPhoto(null); setEditing(f?.id ?? null);
    setDraft(f ? { brand:f.brand ?? '', model:f.model ?? '', frameSize:f.frameSize ?? '', colour:f.colour ?? '',
      shape:f.shape ?? '', gender:f.gender ?? '', mrp:String(f.mrp ?? ''), price:String(f.price),
      costPrice:String(f.costPrice ?? ''), material:f.material ?? '', supplierName:f.supplierName ?? '',
      barcode:f.barcode ?? '', stockQty:String(f.stockQty), lowStockAt:String(f.lowStockAt) } : { ...blank });
  }
  async function save() {
    if (!draft) return;
    setBusy(true); setError('');
    try {
      const body = { ...draft, costPrice:draft.costPrice === '' ? null : Number(draft.costPrice), mrp:Number(draft.mrp), price:draft.price === '' ? Number(draft.mrp) : Number(draft.price),
        stockQty:Number(draft.stockQty), lowStockAt:Number(draft.lowStockAt) };
      const f = await unwrap<Frame>(editing ? api.put('/api/frames/' + editing,body) : api.post('/api/frames',body));
      setEditing(f.id);
      if (photo) {
        await unwrap(api.post('/api/frames/' + f.id + '/photo',{data:await readFile(photo)}));
        setPhoto(null);
      }
      setDraft(null); setMessage('Frame saved'); await load();
    } catch(e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function toggle(f: Frame) {
    if (f.isActive && !window.confirm('Deactivate this frame?')) return;
    try { await unwrap(api.patch('/api/frames/' + f.id + '/active',{isActive:!f.isActive})); await load(); setMessage('Frame status updated'); }
    catch(e) { setError(errorText(e)); }
  }
  async function importFile(file?: File) {
    if (!file) return;
    const kind = file.name.split('.').pop()?.toLowerCase();
    if ((kind !== 'csv' && kind !== 'xlsx') || file.size > 11*1024*1024) { setError('Choose a CSV or XLSX up to 11 MB'); return; }
    setBusy(true); setError(''); setMessage(''); setImportPreview(null);
    try {
      const data = await readFile(file);
      const result = await unwrap<{rows:Array<{row:number;values:Record<string,unknown>;errors:string[]}>}>(api.post('/api/frames/import',{kind,data,preview:true},{timeout:300000}));
      setImportPreview({kind,data,rows:result.rows});
    } catch(e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function confirmImport() {
    if (!importPreview) return;
    setBusy(true); setError('');
    try {
      const result = await unwrap<{created:number;errors:string[]}>(api.post('/api/frames/import',{
        kind:importPreview.kind,data:importPreview.data,preview:false
      },{timeout:300000}));
      setMessage('Imported ' + result.created + ' frames. ' + result.errors.join(' | '));
      setImportPreview(null); await load();
    } catch(e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function attachPhotos(files:FileList|null) {
    if (!files) return;
    setBusy(true); setError(''); let attached=0; const errors:string[]=[];
    try {
      for (const file of Array.from(files)) {
        try {
          await unwrap(api.post('/api/frames/photos/attach',{filename:file.name,data:await readFile(file)}));
          attached++;
        } catch(e) { errors.push(file.name + ': ' + errorText(e)); }
      }
      setMessage('Attached ' + attached + ' photos. ' + errors.join(' | ')); await load();
    } finally { setBusy(false); }
  }
  async function downloadTemplate() {
    const csv = 'barcode,brand,model_no,colour,eye_size,bridge,temple,material,shape,gender,cost_price,mrp,sale_price,quantity,supplier\r\n,Example,MODEL-01,Black,52,18,140,Acetate,Rectangle,Unisex,800,1499,1299,5,Example Supplier\r\n';
    const result = await window.desktop.saveFile('frame-import-template.csv', new TextEncoder().encode(csv).buffer as ArrayBuffer);
    if (result.error) setError(result.error);
  }
  async function submitAdjust() {
    if (!adjust) return;
    try {
      await unwrap(api.post('/api/stock/adjust',{productId:adjust.id, adjustment:Number(delta),reason}));
      setAdjust(null); setMessage('Stock adjusted'); await load();
    } catch(e) { setError(errorText(e)); }
  }
  async function showHistory(f: Frame) {
    try {
      const rows: NonNullable<typeof history> = [];
      for (;;) {
        const batch = await unwrap<NonNullable<typeof history>>(api.get('/api/stock/ledger',{params:{productId:f.id,offset:rows.length}}));
        rows.push(...batch);
        if (batch.length < 300) break;
      }
      setHistory(rows); setHistoryName(f.name);
    } catch(e) { setError(errorText(e)); }
  }
  async function printLabels() {
    try {
      const chosen = frames.filter(f => selected.includes(f.id));
      if (!chosen.length) throw new Error('Select frames to print');
      const html = labelHtml(chosen,label);
      localStorage.setItem('frameLabelSettings',JSON.stringify(label));
      const result = await window.desktop.printLabels(html,label.printer,label.mode === 'a4',label.width,label.height);
      if (!result.success) throw new Error(result.error || 'Print cancelled');
      setShowLabels(false); setMessage('Labels sent to printer');
    } catch(e) { setError(errorText(e)); }
  }
  const visible = frames.slice(page*50,(page+1)*50);
  return <div className="list-screen">
    {importPreview && <section className="card">
      <h3>Import preview · {importPreview.rows.length} rows</h3>
      <div style={{maxHeight:300,overflow:'auto'}}><table><thead><tr><th>Row</th><th>Brand</th><th>Model</th><th>Size</th><th>Sale</th><th>Validation</th></tr></thead>
      <tbody>{importPreview.rows.map(r=><tr key={r.row}><td>{r.row}</td><td>{String(r.values.brand ?? '')}</td>
        <td>{String(r.values.model ?? '')}</td><td>{String(r.values.frameSize ?? '')}</td><td>{String(r.values.price ?? '')}</td>
        <td>{r.errors.join('; ') || 'Ready'}</td></tr>)}</tbody></table></div>
      <button disabled={busy || importPreview.rows.some(r=>r.errors.length>0)} onClick={()=>void confirmImport()}>Confirm import</button>
      <button onClick={()=>setImportPreview(null)}>Cancel</button>
    </section>}
    <label className="btn btn-sm btn-secondary">Attach photos by barcode or model
      <input type="file" accept="image/png,image/jpeg" multiple hidden onChange={e=>{void attachPhotos(e.target.files);e.target.value='';}}/>
    </label>
    <div className="page-head"><h2>Frames</h2><div className="toolbar">
      <button className="btn" onClick={() => edit()}>Add frame</button>
      <label className="btn btn-secondary">Import CSV / Excel<input hidden type="file" accept=".csv,.xlsx" disabled={busy}
        onChange={e => { void importFile(e.target.files?.[0]); e.target.value=''; }} /></label>
      <button className="btn btn-secondary" onClick={()=>void downloadTemplate()}>Import template</button>
      <button className="btn btn-secondary" onClick={() => setShowLabels(true)}>Print labels ({selected.length})</button>
    </div></div>
    {lowCount > 0 && <div className="error" style={{marginBottom:12}}>{lowCount} active frames are at or below their low-stock threshold.{' '}
      <button onClick={()=>setFilters({...filters,lowStock:true,archived:false})}>View low stock</button></div>}
    {error && <div className="error">{error}</div>}{message && <p>{message}</p>}
    <div className="toolbar" style={{flexWrap:'wrap',marginBottom:12}}>
      {(['q','brand','colour','shape','gender','minPrice','maxPrice'] as const).map(k =>
        <input key={k} className="input-sm" placeholder={k === 'q' ? 'Search name or barcode' : k} value={filters[k]}
          type={k.includes('Price') ? 'number' : 'text'} min="0" onChange={e => setFilters({...filters,[k]:e.target.value})} />)}
      <label><input type="checkbox" checked={filters.archived} onChange={e => setFilters({...filters,archived:e.target.checked})}/> Include inactive</label>
      <label><input type="checkbox" checked={filters.lowStock} onChange={e => setFilters({...filters,lowStock:e.target.checked})}/> Low stock only</label>
    </div>
    <div className="toolbar"><button onClick={()=>setSelected(frames.map(f=>f.id))}>Select all filtered frames</button>
      <button onClick={()=>setSelected([])}>Clear selection</button></div>
    <div className="list-scroll"><table><thead><tr><th><input type="checkbox" aria-label="Select page"
      checked={visible.length > 0 && visible.every(f => selected.includes(f.id))}
      onChange={e => setSelected(e.target.checked ? [...new Set([...selected,...visible.map(f=>f.id)])] : selected.filter(id=>!visible.some(f=>f.id===id)))} /></th>
      <th>Photo</th><th>Brand / model</th><th>Size</th><th>Colour</th><th>Shape</th><th>Gender</th><th>MRP</th><th>Stock</th><th>Actions</th></tr></thead>
      <tbody>{visible.map(f => <tr key={f.id}>
        <td><input type="checkbox" aria-label={'Select ' + f.name} checked={selected.includes(f.id)}
          onChange={e => setSelected(e.target.checked ? [...selected,f.id] : selected.filter(id=>id!==f.id))}/></td>
        <td><Photo frame={f}/></td><td>{f.brand} {f.model} {!f.isActive && '(inactive)'}</td><td>{f.frameSize}</td>
        <td>{f.colour}</td><td>{f.shape}</td><td>{f.gender}</td><td>{f.mrp}</td>
        <td>{f.stockQty <= f.lowStockAt ? <span className="pill pill-out">{f.stockQty} · Low</span> : f.stockQty}</td>
        <td><button onClick={()=>edit(f)}>Edit</button> <button onClick={()=>void toggle(f)}>{f.isActive?'Deactivate':'Activate'}</button>
          {' '}<button onClick={()=>{setAdjust(f);setDelta('');setReason('');}}>Adjust</button>
          {' '}<button onClick={()=>void showHistory(f)}>History</button></td>
      </tr>)}</tbody></table></div>
    <div className="toolbar"><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
      <span>{frames.length ? page+1 : 0} / {Math.ceil(frames.length/50)} · {frames.length} frames</span>
      <button disabled={(page+1)*50 >= frames.length} onClick={()=>setPage(page+1)}>Next</button></div>
    {draft && <div className="modal-overlay"><div className="modal" style={{maxHeight:'90vh',overflow:'auto'}}>
      <h3>{editing ? 'Edit frame' : 'Add frame'}</h3>
      {(['brand','model','frameSize','colour','material','supplierName','shape','gender','costPrice','mrp','price','barcode','lowStockAt',...(!editing ? ['stockQty' as const] : [])] as const).map(k =>
        <label key={k} style={{display:'block',marginBottom:8}}>{k === 'frameSize' ? 'Size' : k}
          <input className="input" type={['costPrice','mrp','price','lowStockAt','stockQty'].includes(k) ? 'number' : 'text'} min="0"
            value={draft[k]} onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>)}
      <label>Photo (JPEG or PNG, max 7.5 MB)<input type="file" accept="image/png,image/jpeg"
        onChange={e=>{const f=e.target.files?.[0]; if(f && f.size>7.5*1024*1024){setError('Photo too large');setPhoto(null);} else setPhoto(f ?? null);}}/></label>
      <div className="toolbar"><button className="btn" disabled={busy || !draft.brand || !draft.model || !draft.frameSize || draft.mrp === ''} onClick={()=>void save()}>Save</button>
        <button onClick={()=>setDraft(null)}>Cancel</button></div>
    </div></div>}
    {adjust && <div className="modal-overlay"><div className="modal"><h3>Adjust {adjust.name}</h3>
      <p>Current stock: {adjust.stockQty}</p><label>Change (+ / −)<input type="number" value={delta} onChange={e=>setDelta(e.target.value)}/></label>
      <label>Reason<input value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button disabled={!Number(delta) || !reason.trim()} onClick={()=>void submitAdjust()}>Save adjustment</button>
      <button onClick={()=>setAdjust(null)}>Cancel</button></div></div>}
    {history && <div className="modal-overlay"><div className="modal" style={{maxHeight:'85vh',overflow:'auto'}}>
      <h3>Stock history · {historyName}</h3><table><thead><tr><th>Time</th><th>User</th><th>Type</th><th>Change</th><th>Balance</th><th>Note</th></tr></thead>
      <tbody>{history.map((r,i)=><tr key={i}><td>{new Date(r.createdAt).toLocaleString()}</td><td>{r.userName ?? '—'}</td>
        <td>{r.type}</td><td>{r.qtyChange}</td><td>{r.balanceAfter}</td><td>{r.note}</td></tr>)}</tbody></table>
      <button onClick={()=>setHistory(null)}>Close</button></div></div>}
    {showLabels && <div className="modal-overlay"><div className="modal"><h3>Label printing</h3>
      <label>Paper<select value={label.mode} onChange={e=>setLabel({...label,mode:e.target.value as 'label'|'a4'})}>
        <option value="label">Label printer</option><option value="a4">A4 sticker sheet</option></select></label>
      {(['width','height','copies','gap','start','left','top'] as const).map(k=><label key={k}>{k}{['width','height','gap','left','top'].includes(k)?' (mm)':''}
        <input type="number" value={label[k]} onChange={e=>setLabel({...label,[k]:Number(e.target.value)})}/></label>)}
      <label>Windows printer name (blank for print dialog)<input value={label.printer} onChange={e=>setLabel({...label,printer:e.target.value})}/></label>
      <p>Selected frames visible in current filters: {frames.filter(f=>selected.includes(f.id)).length}</p>
      <button onClick={()=>void printLabels()}>Print</button><button onClick={()=>setShowLabels(false)}>Cancel</button>
    </div></div>}
  </div>;
}
