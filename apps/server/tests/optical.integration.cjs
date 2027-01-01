/** Isolated functional test. Run after building the server. Never points at a client database. */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'../../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sfour-optical-test-'));
const url = p => 'file:' + p.split(path.sep).join('/');
fs.closeSync(fs.openSync(path.join(dir,'test.db'),'wx'));
process.env.DATABASE_URL = url(path.join(dir,'test.db'));
process.env.FRAME_PHOTO_DIR = path.join(dir,'photos');
process.env.SFOUR_INVOICE_DIR = path.join(dir,'invoices');
process.env.JWT_SECRET = 'local-test-access';
process.env.JWT_REFRESH_SECRET = 'local-test-refresh';
function prismaCli(args,input) {
  const r=spawnSync(process.execPath,[path.join(root,'node_modules/prisma/build/index.js'),...args,
    '--schema',path.join(root,'apps/server/prisma/schema.prisma')],{env:process.env,input,encoding:'utf8'});
  if (r.status !== 0) throw new Error(r.stderr || r.stdout || String(r.error));
}
prismaCli(['migrate','deploy']);
const {PrismaClient}=require('@prisma/client');
const db=new PrismaClient();
const bcrypt=require('bcrypt');
const {createOpticalOrder,addOrderPayment,changeStatus,returnOrder}=require('../dist/modules/optical-orders');
let server, token, base;
async function call(method,route,body,status=200) {
  const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
  const result=await r.json();
  assert.equal(r.status,status,method+' '+route+' '+JSON.stringify(result).slice(0,500));
  return result.data;
}
(async()=>{
  try {
    const counter=await db.counter.create({data:{name:'Test',pcIdentifier:'optical-test'}});
    const user=await db.user.create({data:{username:'optical-test',name:'Test',role:'OWNER',passwordHash:await bcrypt.hash('test-password',4)}});
    const app=require('../dist/app').default;
    server=app.listen(0,'127.0.0.1'); await new Promise(r=>server.once('listening',r));
    base='http://127.0.0.1:'+server.address().port;
    token=(await call('POST','/api/auth/login',{username:'optical-test',credential:'test-password',counterId:counter.id})).token;
    const customer=await call('POST','/api/customers',{name:'Test Customer',phone:'9876543210'},201);
    await call('POST','/api/optical/customers/'+customer.id+'/prescriptions',
      {doctor:'Dr Test',prescribedAt:'2027-01-01',rightSph:0.1},400);
    const rx=await call('POST','/api/optical/customers/'+customer.id+'/prescriptions',
      {doctor:'Dr Test',prescribedAt:'2027-01-01',rightSph:-1.25,rightCyl:-0.5,rightAxis:180,leftSph:1,leftPd:31},201);
    const header='barcode,brand,model_no,colour,eye_size,bridge,temple,material,shape,gender,cost_price,mrp,sale_price,quantity,supplier';
    const csv=header+'\n'+Array.from({length:650},(_,i)=>',Brand'+(i%10)+',M'+i+',Black,52-18-140,,,Acetate,Round,Unisex,500,1500,1200,5,Supplier').join('\n');
    const data=Buffer.from(csv).toString('base64');
    const preview=await call('POST','/api/frames/import',{kind:'csv',data,preview:true});
    assert.equal(preview.rows.length,650); assert.ok(preview.rows.every(r=>!r.errors.length));
    assert.equal(await db.product.count(),0);
    const result=await call('POST','/api/frames/import',{kind:'csv',data,preview:false});
    assert.equal(result.created,650); assert.deepEqual(result.errors,[]);
    assert.equal(await db.stockLedger.count({where:{type:'OPENING'}}),650);
    const frames=await db.product.findMany({orderBy:{id:'asc'},take:100});
    assert.equal(frames[0].barcode,'FR000001'); assert.equal(frames[0].frameSize,'52-18-140');
    const bad=Buffer.from(header+'\nDUP,Brand,M,Black,52,18,140,Acetate,Round,U,900,1000,800,1,S\nDUP,Brand,N,Black,52,18,140,A,R,U,500,900,800,1,S').toString('base64');
    const badPreview=await call('POST','/api/frames/import',{kind:'csv',data:bad,preview:true});
    assert.ok(badPreview.rows[0].errors.includes('Sale price is below cost'));
    assert.ok(badPreview.rows[1].errors.includes('Duplicate barcode'));
    const service=await db.product.create({data:{name:'Eye test',itemType:'SERVICE',price:100}});
    const lens=await db.product.create({data:{name:'Lens',itemType:'LENS',price:500,stockQty:150}});
    const orders=[];
    for (let i=0;i<100;i++) {
      orders.push(await createOpticalOrder({customerId:customer.id,prescriptionId:rx.id,counterId:counter.id,
        items:[{productId:frames[i].id,qty:1},{productId:lens.id,qty:1},{productId:service.id,qty:1}],
        discount:100,payments:[{method:'CASH',amount:300},{method:'UPI',amount:200},{method:'CARD',amount:100}]},user.id));
    }
    const first=orders[0];
    assert.equal(first.bill.total,1700); assert.equal(first.balance,1100);
    await changeStatus(first.id,'Sent to lab'); await changeStatus(first.id,'Ready');
    await assert.rejects(changeStatus(first.id,'Delivered'));
    await addOrderPayment(first.id,[{method:'CARD',amount:1100}]);
    await changeStatus(first.id,'Delivered');
    const item=first.bill.items.find(i=>i.productId===frames[0].id);
    const returned=await returnOrder(first.id,'Exchange',user.id,[{billItemId:item.id,qty:1}]);
    assert.equal(returned.returns.length,1);
    assert.equal((await db.product.findUnique({where:{id:frames[0].id}})).stockQty,5);
    assert.equal(await db.stockLedger.count({where:{productId:service.id}}),0);
    const pdf=await fetch(base+'/api/optical/orders/'+first.id+'/invoice.pdf?size=A5',{headers:{Authorization:'Bearer '+token}});
    assert.equal(pdf.status,200); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,4).toString(),'%PDF');
    const xlsx=await fetch(base+'/api/optical/reports.xlsx',{headers:{Authorization:'Bearer '+token}});
    assert.equal(xlsx.status,200); assert.ok((await xlsx.arrayBuffer()).byteLength>1000);
    const snapshot=path.join(dir,'backup.db').split(path.sep).join('/');
    prismaCli(['db','execute','--stdin'],"VACUUM INTO '"+snapshot.replace(/'/g,"''")+"';");
    const restore=path.join(dir,'restored.db'); fs.copyFileSync(snapshot,restore);
    const restored=new PrismaClient({datasources:{db:{url:url(restore)}}});
    try {
      assert.equal(await restored.opticalOrder.count(),100);
      assert.equal(await restored.product.count({where:{isFrame:true}}),650);
      assert.deepEqual(await restored.$queryRawUnsafe('PRAGMA foreign_key_check'),[]);
    } finally { await restored.$disconnect(); }
    console.log('Passed: 650 frame preview/import, 100 sales, payment, delivery, return, PDF, Excel, backup/restore. '+dir);
  } finally {
    if (server) await new Promise(r=>server.close(r));
    await db.$disconnect();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
