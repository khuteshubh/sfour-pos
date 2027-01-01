
const {createRequire}=require('node:module');
const path=require('node:path');
const fs=require('node:fs');
const req=createRequire(path.join(process.cwd(),'package.json'));
const os=require('node:os');
const {execFileSync}=require('node:child_process');
if (!process.env.SFOUR_FRAME_TEST_DIR) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sfour-frames-'));
  const result=require('node:child_process').spawnSync(process.execPath,[__filename],{
    env:{...process.env,SFOUR_FRAME_TEST_DIR:temp},stdio:'inherit'
  });
  if(path.dirname(temp)===os.tmpdir() && path.basename(temp).startsWith('sfour-frames-')) {
    try { fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
    catch(e) { console.warn('Temporary test files retained at '+temp+': '+e.message); }
  }
  process.exit(result.status ?? 1);
}
const temp=process.env.SFOUR_FRAME_TEST_DIR;
const db=path.join(temp,'test.db');
fs.closeSync(fs.openSync(db,'w'));
process.env.DATABASE_URL='file:'+db.split(path.sep).join('/');
process.env.FRAME_PHOTO_DIR=path.join(temp,'photos');
process.env.JWT_SECRET='isolated-test-only-access';
process.env.JWT_REFRESH_SECRET='isolated-test-only-refresh';
process.env.NODE_ENV='test';
execFileSync(process.execPath,[req.resolve('prisma/build/index.js'),'migrate','deploy','--schema','apps/server/prisma/schema.prisma'],{env:process.env,stdio:'pipe'});
const {PrismaClient}=req('@prisma/client');
const bcrypt=req('bcrypt');
const ExcelJS=req('exceljs');
const prisma=new PrismaClient();
const assert=require('node:assert/strict');
let server, token, base;
async function call(method, route, body, expected=200) {
  const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const json=await r.json();
  assert.equal(r.status,expected,method+' '+route+' '+JSON.stringify(json));
  assert.equal(json.success,true,JSON.stringify(json));
  return json.data;
}
(async()=>{
  const counter=await prisma.counter.create({data:{name:'Test counter',pcIdentifier:'test-'+Date.now()}});
  await prisma.user.create({data:{username:'test-owner-'+counter.id,name:'Test Owner',role:'OWNER',passwordHash:await bcrypt.hash('test-password',4)}});
  const app=req('./apps/server/dist/app').default;
  server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  base='http://127.0.0.1:'+server.address().port;
  const login=await call('POST','/api/auth/login',{username:'test-owner-'+counter.id,credential:'test-password',counterId:counter.id});
  token=login.token;
  const frame=await call('POST','/api/frames',{brand:'TestBrand',model:'T1',frameSize:'52-18',colour:'Black',shape:'Round',gender:'Unisex',mrp:1500,price:1200,barcode:'000123'+counter.id,stockQty:3,lowStockAt:4},201);
  assert.equal(frame.stockQty,3);
  const edited=await call('PUT','/api/frames/'+frame.id,{brand:'TestBrand',model:'T2',frameSize:'52-18',colour:'Black',shape:'Round',gender:'Unisex',mrp:1600,price:1250,barcode:frame.barcode,lowStockAt:4});
  assert.equal(edited.model,'T2');
  assert.ok((await call('GET','/api/frames?brand=TestBrand&colour=Black')).some(f=>f.id===frame.id));
  assert.ok((await call('GET','/api/frames/alerts')).some(f=>f.id===frame.id));
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const photo=await call('POST','/api/frames/'+frame.id+'/photo',{data:png});
  assert.ok(fs.existsSync(photo.photoPath));
  const image=await fetch(base+'/api/frames/'+frame.id+'/photo',{headers:{Authorization:'Bearer '+token}});
  assert.equal(image.status,200); assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'),png);
  await call('POST','/api/stock/adjust',{productId:frame.id,adjustment:2,reason:'Test count'});
  const ledger=await call('GET','/api/stock/ledger?productId='+frame.id);
  assert.equal(ledger.length,2); assert.equal(ledger[0].userName,'Test Owner'); assert.equal(ledger[0].balanceAfter,5);
  await call('PATCH','/api/frames/'+frame.id+'/active',{isActive:false});
  assert.ok(!(await call('GET','/api/frames?brand=TestBrand')).some(f=>f.id===frame.id));
  await call('PATCH','/api/frames/'+frame.id+'/active',{isActive:true});
  const csv='brand,model_no,size,cost_price,sale_price,barcode,quantity\nCSVBrand,C1,52-18-140,50,100,000000'+counter.id+',2\n';
  const data=Buffer.from(csv).toString('base64');
  const preview=await call('POST','/api/frames/import',{kind:'csv',data,preview:true});
  assert.equal(preview.rows.length,1); assert.equal(preview.rows[0].errors.length,0);
  const csvResult=await call('POST','/api/frames/import',{kind:'csv',data,preview:false});
  assert.equal(csvResult.created,1);
  const csvFrame=await prisma.product.findUnique({where:{barcode:'000000'+counter.id}});
  assert.equal(csvFrame.stockQty,2); assert.equal(csvFrame.eyeSize,52);
  const workbook=new ExcelJS.Workbook(); const sheet=workbook.addWorksheet('Frames');
  sheet.addRow(['brand','model_no','size','cost_price','sale_price','barcode','quantity']);
  sheet.addRow(['XLSBrand','X1','54-18-140',100,200,'XLS'+counter.id,4]);
  const xlsx=await workbook.xlsx.writeBuffer();
  const xdata=Buffer.from(xlsx).toString('base64');
  const imported=await call('POST','/api/frames/import',{kind:'xlsx',data:xdata,preview:false});
  assert.equal(imported.created,1);
  const duplicate=await call('POST','/api/frames/import',{kind:'xlsx',data:xdata,preview:true});
  assert.ok(duplicate.rows[0].errors.includes('Duplicate barcode'));
  const supplier=await prisma.supplier.create({data:{name:'Test Supplier'}});
  await call('POST','/api/purchases',{supplierId:supplier.id,invoiceNo:'TEST',items:[{productId:frame.id,qty:3,costPrice:500,sellingPrice:1250,gstRate:0}]},201);
  const after=await prisma.product.findUnique({where:{id:frame.id}});
  assert.equal(after.stockQty,8);
  const bulk='brand,model_no,size,cost_price,sale_price,barcode,quantity\n'+Array.from({length:650},(_,i)=>'Bulk,B'+i+',52-18-140,50,100,BULK'+i+',0').join('\n');
  const started=Date.now();
  const bulkResult=await call('POST','/api/frames/import',{kind:'csv',data:Buffer.from(bulk).toString('base64'),preview:false});
  assert.equal(bulkResult.created,650); assert.equal(bulkResult.errors.length,0);
  console.log('650-row import completed in '+(Date.now()-started)+' ms');
  const JsBarcode=req('jsbarcode');
  const barcode={}; JsBarcode(barcode,'000123',{format:'CODE128',displayValue:true});
  assert.ok(barcode.encodings.length > 0);
  console.log('PASS: frame create/edit/filter/alerts/photo/adjust/history/deactivate/reactivate/CSV/XLSX/duplicate/purchase');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(server) await new Promise(r=>server.close(r));await prisma.$disconnect();});
