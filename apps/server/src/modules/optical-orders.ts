import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma';
import { recordStockMovement } from '../services/stock.service';

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
type Pay = { method: string; amount: number };
function payments(input: unknown): Pay[] {
  if (!Array.isArray(input)) throw new Error('Payments must be a list');
  return input.map(p => {
    if (!['CASH', 'UPI', 'CARD'].includes(p.method) || !Number.isFinite(Number(p.amount)) || Number(p.amount) <= 0)
      throw new Error('Invalid payment method or amount');
    return { method: p.method, amount: money(Number(p.amount)) };
  });
}
// Derive balances from posted payments and return credits so they stay in sync.
export function orderBalance(order: {
  bill: { total: number; payments: Array<{ method: string; amount: number }> };
  returns?: Array<{ creditAmount: number }>;
}) {
  const paid = money(order.bill.payments.reduce((s, p) => s + (p.method === 'REFUND' ? -p.amount : p.amount), 0));
  const credit = money((order.returns ?? []).reduce((s, r) => s + r.creditAmount, 0));
  return { paid, balance: money(order.bill.total - credit - paid) };
}
const includeOrder = {
  bill: { include: { customer: { select: { id: true, name: true, phone: true } }, payments: true, items: { include: { product: { select: { name: true, itemType: true } } } } } },
  prescription: true, history: { orderBy: { createdAt: 'asc' as const } }, returns: { include: { items: true } },
} satisfies Prisma.OpticalOrderInclude;

export async function getOrder(id: number) {
  const order = await prisma.opticalOrder.findUniqueOrThrow({ where: { id }, include: includeOrder });
  return { ...order, ...orderBalance(order) };
}
export async function createOpticalOrder(body: Record<string, any>, userId: number) {
  const pay = payments(body.payments ?? []);
  if (!Array.isArray(body.items) || !body.items.length) throw new Error('Add at least one item');
  const discount = money(Number(body.discount ?? 0));
  if (!Number.isFinite(discount) || discount < 0) throw new Error('Invalid discount');
  const expectedAt = body.expectedAt ? new Date(body.expectedAt) : null;
  if (expectedAt && !Number.isFinite(expectedAt.getTime())) throw new Error('Invalid delivery date');
  const id = await prisma.$transaction(async tx => {
    const prescription = await tx.prescription.findUnique({ where: { id: Number(body.prescriptionId) } });
    if (!prescription || prescription.customerId !== Number(body.customerId)) throw new Error('Choose a prescription for this customer');
    const items: Array<{ productId: number; qty: number; unitPrice: number; subtotal: number; costAtSale: number | null }> = [];
    for (const line of body.items) {
      const qty = Number(line.qty);
      if (!Number.isInteger(qty) || qty <= 0) throw new Error('Quantity must be a positive whole number');
      const p = await tx.product.findUnique({ where: { id: Number(line.productId) } });
      if (!p?.isActive) throw new Error('Product is unavailable');
      items.push({ productId: p.id, qty, unitPrice: p.price, subtotal: money(qty * p.price), costAtSale: p.costPrice });
    }
    const subtotal = money(items.reduce((s, i) => s + i.subtotal, 0));
    if (discount > subtotal) throw new Error('Discount exceeds subtotal');
    // Apply the shop GST setting to the discounted amount.
    const settings = Object.fromEntries((await tx.setting.findMany()).map(s => [s.key, s.value]));
    const rate = settings.gstEnabled === 'true' ? Number(settings.gstRate ?? 0) : 0;
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error('Invalid GST setting');
    const net = money(subtotal - discount);
    const inclusive = settings.gstType !== 'EXCLUSIVE';
    const gstAmount = money(inclusive ? net * rate / (100 + rate) : net * rate / 100);
    const total = inclusive ? net : money(net + gstAmount);
    const paid = money(pay.reduce((s, p) => s + p.amount, 0));
    if (paid > total) throw new Error('Payments exceed invoice total');
    const counter = await tx.counter.update({ where: { id: Number(body.counterId) },
      data: { lastBillSeq: { increment: 1 }, lastTokenSeq: { increment: 1 } } });
    const bill = await tx.bill.create({ data: {
      billNo: counter.billPrefix + counter.id + '-' + String(counter.lastBillSeq).padStart(4, '0'),
      tokenNo: counter.lastTokenSeq, counterId: counter.id, userId, customerId: prescription.customerId,
      subtotal, discount, total, status: 'ACTIVE', items: { create: items }, payments: { create: pay },
    } });
    // Services are billed without creating stock movements.
    for (const item of items) {
      const p = await tx.product.findUniqueOrThrow({ where: { id: item.productId } });
      if (p.itemType !== 'SERVICE') await recordStockMovement({
        productId: p.id, type: 'SALE', qtyChange: -item.qty, refType: 'Bill', refId: bill.id, userId,
      }, tx);
    }
    if (total > paid) await tx.customer.update({ where: { id: prescription.customerId },
      data: { balance: { increment: money(total - paid) } } });
    const order = await tx.opticalOrder.create({ data: {
      billId: bill.id, prescriptionId: prescription.id, expectedAt, gstAmount,
      history: { create: { status: 'Ordered' } },
    } });
    return order.id;
  });
  return getOrder(id);
}
export async function addOrderPayment(id: number, input: unknown) {
  const pay = payments(input);
  if (!pay.length) throw new Error('Enter a payment');
  await prisma.$transaction(async tx => {
    const order = await tx.opticalOrder.findUniqueOrThrow({ where: { id }, include: includeOrder });
    if (order.status === 'Returned') throw new Error('Order has been returned');
    const { balance } = orderBalance(order);
    const amount = money(pay.reduce((s,p) => s + p.amount, 0));
    if (amount > balance) throw new Error('Payment exceeds outstanding balance');
    await tx.payment.createMany({ data: pay.map(p => ({ ...p, billId: order.billId })) });
    await tx.customer.update({ where: { id: order.prescription.customerId }, data: { balance: { decrement: amount } } });
  });
  return getOrder(id);
}
export async function changeStatus(id: number, status: string) {
  const next: Record<string,string> = { Ordered: 'Sent to lab', 'Sent to lab': 'Ready', Ready: 'Delivered' };
  await prisma.$transaction(async tx => {
    const order = await tx.opticalOrder.findUniqueOrThrow({ where: { id }, include: includeOrder });
    if (order.status === 'Returned' || next[order.status] !== status) throw new Error('Invalid status transition');
    if (status === 'Delivered' && orderBalance(order).balance !== 0) throw new Error('Settle the balance before delivery');
    await tx.opticalOrder.update({ where: { id }, data: { status, history: { create: { status } } } });
  });
  return getOrder(id);
}
// Return selected quantities against the original bill. Omitted items return all remaining units.
export async function returnOrder(id: number, reason: string, userId: number, requested?: unknown) {
  if (!reason.trim()) throw new Error('Return reason is required');
  await prisma.$transaction(async tx => {
    const order = await tx.opticalOrder.findUniqueOrThrow({ where: { id }, include: includeOrder });
    const returned = new Map<number,number>();
    for (const r of order.returns) for (const line of r.items)
      returned.set(line.billItemId, (returned.get(line.billItemId) ?? 0) + line.qty);
    const remaining = order.bill.items.map(i => ({ item:i, qty:i.qty - (returned.get(i.id) ?? 0) }));
    const chosen: Array<{ billItemId:number; qty:number }> = requested === undefined
      ? remaining.filter(r => r.qty > 0).map(r => ({ billItemId:r.item.id, qty:r.qty }))
      : requested as Array<{ billItemId:number; qty:number }>;
    if (!Array.isArray(chosen) || !chosen.length) throw new Error('Choose items to return');
    const seen = new Set<number>();
    let rawCredit = 0;
    for (const line of chosen) {
      const r = remaining.find(x => x.item.id === Number(line.billItemId));
      const qty = Number(line.qty);
      if (!r || seen.has(r.item.id) || !Number.isInteger(qty) || qty <= 0 || qty > r.qty)
        throw new Error('Invalid or already returned quantity');
      seen.add(r.item.id);
      rawCredit += r.item.unitPrice * qty;
    }
    const allReturned = remaining.every(r => {
      const line = chosen.find(c => Number(c.billItemId) === r.item.id);
      return r.qty === Number(line?.qty ?? 0);
    });
    // Allocate the original discounted, tax-inclusive total across returned units.
    // The final return absorbs any rounding remainder.
    const priorCredit = money(order.returns.reduce((s,r) => s + r.creditAmount,0));
    const credit = allReturned ? money(order.bill.total - priorCredit)
      : Math.min(money(order.bill.total - priorCredit),
          money(order.bill.subtotal ? rawCredit * order.bill.total / order.bill.subtotal : 0));
    const { paid, balance } = orderBalance(order);
    const refund = Math.min(paid, Math.max(0, money(credit - balance)));
    const ret = await tx.opticalReturn.create({ data: {
      orderId:id, creditAmount:credit, refundAmount:refund, reason,
      items:{ create:chosen.map(l => ({ billItemId:Number(l.billItemId), qty:Number(l.qty) })) },
    } });
    for (const line of chosen) {
      const item = remaining.find(r => r.item.id === Number(line.billItemId))!.item;
      if (item.product.itemType !== 'SERVICE') await recordStockMovement({
        productId:item.productId, type:'ADJUSTMENT', qtyChange:Number(line.qty),
        refType:'OpticalReturn', refId:ret.id, note:reason, userId,
      }, tx);
    }
    if (refund > 0) await tx.payment.create({ data:{ billId:order.billId, method:'REFUND', amount:refund } });
    const balanceReduction = money(credit - refund);
    if (balanceReduction > 0) await tx.customer.update({ where:{ id:order.prescription.customerId },
      data:{ balance:{ decrement:balanceReduction } } });
    if (allReturned) {
      await tx.bill.update({ where:{ id:order.billId }, data:{ status:'RETURNED' } });
      await tx.opticalOrder.update({ where:{ id }, data:{ status:'Returned', history:{ create:{ status:'Returned' } } } });
    }
  });
  return getOrder(id);
}
