import ExcelJS from 'exceljs';
import { prisma } from '../utils/prisma';
import { orderBalance } from './optical-orders';
const round = (n:number) => Math.round(n*100)/100;

export async function opticalReports() {
  const orders = await prisma.opticalOrder.findMany({ include: {
    returns: { include: { items: true } }, bill: { include: { payments: true, customer: { select: { name:true } },
      items: { include: { product: { select: { id:true, name:true, brand:true, isFrame:true } } } } } }
  } });
  const frames = await prisma.product.findMany({ where: { isFrame:true }, select:{id:true,name:true,brand:true,stockQty:true} });
  const daily = new Map<string,{period:string; invoices:number; sales:number}>();
  const monthly = new Map<string,{period:string; invoices:number; sales:number}>();
  const brands = new Map<string,{brand:string; units:number; revenue:number}>();
  const frameSales = new Map<number,number>();
  const pending: Array<{invoice:string; customer:string; balance:number}> = [];
  let knownCost = 0, knownRevenue = 0, unknownLines = 0;
  for (const order of orders) {
    const b = order.bill;
    const balance = orderBalance(order).balance;
    if (balance > 0) pending.push({invoice:b.billNo,customer:b.customer?.name ?? '',balance});
    if (order.status === 'Returned') continue;
    const returnedCredit = order.returns.reduce((s,r)=>s+r.creditAmount,0);
    const returnedQty = new Map<number,number>();
    for (const ret of order.returns) for (const line of ret.items)
      returnedQty.set(line.billItemId,(returnedQty.get(line.billItemId) ?? 0)+line.qty);
    const day = b.createdAt.toISOString().slice(0,10);
    for (const [map,key] of [[daily,day],[monthly,day.slice(0,7)]] as const) {
      const row = map.get(key) ?? {period:key,invoices:0,sales:0};
      row.invoices++; row.sales=round(row.sales+b.total-returnedCredit); map.set(key,row);
    }
    for (const item of b.items) {
      const qty = item.qty - (returnedQty.get(item.id) ?? 0);
      if (qty <= 0) continue;
      const net = b.subtotal ? item.unitPrice * qty * (b.subtotal-b.discount)/b.subtotal : 0;
      // Unknown costs are tracked separately instead of being treated as zero.
      if (item.costAtSale == null) unknownLines++;
      else { knownCost += item.costAtSale*qty; knownRevenue += net; }
      if (!item.product.isFrame) continue;
      const brand = item.product.brand ?? 'Unspecified';
      const row = brands.get(brand) ?? {brand,units:0,revenue:0};
      row.units += qty; row.revenue=round(row.revenue+net); brands.set(brand,row);
      frameSales.set(item.productId,(frameSales.get(item.productId) ?? 0)+qty);
    }
  }
  const frameMovement = frames.map(f=>({ ...f, unitsSold:frameSales.get(f.id) ?? 0 })).sort((a,b)=>b.unitsSold-a.unitsSold);
  return {
    daily:[...daily.values()].sort((a,b)=>a.period.localeCompare(b.period)),
    monthly:[...monthly.values()].sort((a,b)=>a.period.localeCompare(b.period)),
    stock:frames, fastSlowFrames:frameMovement, brandSales:[...brands.values()].sort((a,b)=>b.revenue-a.revenue),
    pendingBalances:pending,
    profit:{knownRevenue:round(knownRevenue),knownCost:round(knownCost),grossProfit:round(knownRevenue-knownCost),unknownCostLines:unknownLines},
  };
}

export async function opticalReportWorkbook() {
  const reports = await opticalReports();
  const book = new ExcelJS.Workbook();
  for (const [name,value] of Object.entries(reports)) {
    const rows: Record<string,unknown>[] = Array.isArray(value) ? value : [value];
    const sheet = book.addWorksheet(name.slice(0,31));
    const keys = [...new Set(rows.flatMap(r=>Object.keys(r)))];
    sheet.addRow(keys);
    for (const row of rows) sheet.addRow(keys.map(k=>row[k] ?? null));
    sheet.getRow(1).font = {bold:true};
    sheet.columns.forEach(c=>{c.width=20;});
  }
  return book.xlsx.writeBuffer();
}
