import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma';
import { recordStockMovement } from './stock.service';
import { writeAuditLog } from './audit.service';
import { renderReceiptDraft, type RenderedReceipt } from './receipt.service';

// Billing and cancellation leave service items outside the stock ledger.
async function recordBillStockMovement(
  movement: Parameters<typeof recordStockMovement>[0],
  tx: Prisma.TransactionClient
) {
  const product = await tx.product.findUnique({ where: { id: movement.productId } });
  if (!product) throw new Error('Product not found');
  if (product.itemType !== 'SERVICE') await recordStockMovement(movement, tx);
}

export interface BillItemInput {
  productId: number;
  qty: number;           // litres / kg / pcs
  unitPrice: number;
  note?: string;
}

export interface PaymentInput {
  method: 'CASH' | 'UPI' | 'CREDIT';
  amount: number;
}

export interface CreateBillParams {
  counterId: number;
  userId: number;
  shiftId?: number;
  customerId?: number;
  items: BillItemInput[];
  payments: PaymentInput[];
  discount?: number;
  note?: string;
}

export interface BillResult {
  id: number;
  billNo: string;
  tokenNo: number;
  total: number;
  change: number;
}

export interface OpenBillResult extends BillResult {
  receipt: RenderedReceipt | null;
  receiptError?: string;
  printerName: string;
}

export interface ReservedBill extends BillResult {
  counterName: string;
  cashierName: string;
  createdAt: Date;
}

function billTotals(items: BillItemInput[], payments: PaymentInput[], discount: number) {
  const subtotal = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
  const total = Math.max(0, subtotal - discount);
  const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
  const change = Math.max(0, totalPaid - total);
  const creditAmount = payments
    .filter((p) => p.method === 'CREDIT')
    .reduce((s, p) => s + p.amount, 0);
  return { subtotal, total, change, creditAmount };
}

/**
 * Takes the next bill number and stores a pending shell. Items, stock, and
 * payments are written later by finalizeBill, after the slip has been sent.
 */
export async function reserveBill(params: CreateBillParams): Promise<ReservedBill> {
  const {
    counterId,
    userId,
    shiftId,
    customerId,
    items,
    payments,
    discount = 0,
    note,
  } = params;

  const { subtotal, total, change, creditAmount } = billTotals(items, payments, discount);
  if (creditAmount > 0 && !customerId) {
    throw new Error('Select a customer for a credit sale');
  }
  if (items.length === 0) throw new Error('Cart is empty');

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  if (!user) throw new Error('Cashier not found');

  const reserved = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const counter = await tx.counter.update({
      where: { id: counterId },
      data: {
        lastBillSeq: { increment: 1 },
        lastTokenSeq: { increment: 1 },
      },
    });
    const billNo = `${counter.billPrefix}${counter.id}-${String(counter.lastBillSeq).padStart(4, '0')}`;
    const tokenNo = counter.lastTokenSeq;
    const bill = await tx.bill.create({
      data: {
        billNo,
        tokenNo,
        counterId,
        userId,
        shiftId,
        customerId,
        subtotal,
        discount,
        total,
        status: 'PENDING',
        note,
      },
    });
    return { bill, tokenNo, counterName: counter.name };
  });

  return {
    id: reserved.bill.id,
    billNo: reserved.bill.billNo,
    tokenNo: reserved.tokenNo,
    total,
    change,
    counterName: reserved.counterName,
    cashierName: user.name,
    createdAt: reserved.bill.createdAt,
  };
}

/**
 * Reserves a bill number and builds the slip on the server.
 * The counter builds its own slip and uses reserveBill instead.
 */
export async function openBill(params: CreateBillParams & { profileId?: number }): Promise<OpenBillResult> {
  const { items, payments, discount = 0, customerId, profileId } = params;
  const { subtotal, total } = billTotals(items, payments, discount);
  const reserved = await reserveBill(params);

  const productIds = [...new Set(items.map((item) => item.productId))];
  const [products, customer, printer] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true, printName: true, unit: true },
    }),
    customerId
      ? prisma.customer.findUnique({ where: { id: customerId }, select: { name: true, phone: true } })
      : Promise.resolve(null),
    prisma.setting.findUnique({ where: { key: 'printerName' } }),
  ]);
  const byId = new Map(products.map((product) => [product.id, product]));

  let receipt: RenderedReceipt | null = null;
  let receiptError: string | undefined;
  if (profileId) {
    try {
      receipt = await renderReceiptDraft({
        billNo: reserved.billNo,
        tokenNo: reserved.tokenNo,
        createdAt: reserved.createdAt,
        counterName: reserved.counterName,
        cashierName: reserved.cashierName,
        customer,
        items: items.map((item) => {
          const product = byId.get(item.productId);
          return {
            name: product?.printName ?? product?.name ?? 'Item',
            unit: product?.unit ?? '',
            qty: item.qty,
            unitPrice: item.unitPrice,
            subtotal: item.qty * item.unitPrice,
          };
        }),
        subtotal,
        discount,
        total,
        payments: payments.map((payment) => ({ method: payment.method, amount: payment.amount })),
      }, profileId);
    } catch (err) {
      receiptError = err instanceof Error ? err.message : 'The slip could not be prepared.';
    }
  }

  return {
    id: reserved.id,
    billNo: reserved.billNo,
    tokenNo: reserved.tokenNo,
    total: reserved.total,
    change: reserved.change,
    receipt,
    receiptError,
    printerName: printer?.value ?? '',
  };
}

/**
 * Writes items, stock, payments, and the shift total for a bill number
 * that was already printed. A second call for the same bill does nothing.
 */
export async function finalizeBill(
  billId: number,
  params: { items: BillItemInput[]; payments: PaymentInput[]; userId: number }
): Promise<BillResult> {
  const { items, payments, userId } = params;

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const bill = await tx.bill.findUnique({
      where: { id: billId },
      include: { payments: true },
    });
    if (!bill) throw new Error('Bill not found');
    if (bill.status === 'ACTIVE') {
      const totalPaid = bill.payments.reduce((sum, payment) => sum + payment.amount, 0);
      return {
        bill,
        tokenNo: bill.tokenNo ?? 0,
        change: Math.max(0, totalPaid - bill.total),
        alreadySaved: true,
      };
    }
    if (bill.status !== 'PENDING') {
      throw new Error(`Cannot save bill with status ${bill.status}`);
    }

    const { subtotal, total, creditAmount, change } = billTotals(items, payments, bill.discount);
    if (Math.abs(subtotal - bill.subtotal) > 0.05 || Math.abs(total - bill.total) > 0.05) {
      throw new Error('Bill items do not match the printed slip');
    }
    if (creditAmount > 0 && !bill.customerId) {
      throw new Error('Select a customer for a credit sale');
    }

    for (const item of items) {
      const subtotalItem = item.qty * item.unitPrice;
      await tx.billItem.create({
        data: {
          billId: bill.id,
          productId: item.productId,
          qty: item.qty,
          unitPrice: item.unitPrice,
          subtotal: subtotalItem,
        },
      });
      await recordBillStockMovement(
        {
          productId: item.productId,
          type: 'SALE',
          qtyChange: -item.qty,
          refType: 'Bill',
          refId: bill.id,
          note: `Bill ${bill.billNo}`,
          userId,
        },
        tx
      );
    }

    for (const payment of payments) {
      await tx.payment.create({
        data: { billId: bill.id, method: payment.method, amount: payment.amount },
      });
    }

    if (bill.customerId && creditAmount > 0) {
      await tx.customer.update({
        where: { id: bill.customerId },
        data: { balance: { increment: creditAmount } },
      });
    }

    if (bill.shiftId) {
      await tx.shift.update({
        where: { id: bill.shiftId },
        data: { totalSales: { increment: bill.total } },
      });
    }

    await tx.bill.update({ where: { id: bill.id }, data: { status: 'ACTIVE' } });
    return { bill, tokenNo: bill.tokenNo ?? 0, change, alreadySaved: false };
  });

  if (!result.alreadySaved) {
    await writeAuditLog({
      userId,
      action: 'CREATE_BILL',
      entity: 'Bill',
      entityId: result.bill.id,
      meta: { billNo: result.bill.billNo, total: result.bill.total, itemCount: items.length },
    });
  }

  return {
    id: result.bill.id,
    billNo: result.bill.billNo,
    tokenNo: result.tokenNo,
    total: result.bill.total,
    change: result.change,
  };
}

/** Saves a bill completely. The counter prints first, then calls finalizeBill. */
export async function createBill(params: CreateBillParams): Promise<BillResult> {
  const reserved = await reserveBill(params);
  return finalizeBill(reserved.id, {
    items: params.items,
    payments: params.payments,
    userId: params.userId,
  });
}

/**
 * Returns a full bill with all data needed to render a receipt.
 */
export async function getBillForPrint(billId: number) {
  return prisma.bill.findUnique({
    where: { id: billId },
    include: {
      items: {
        include: {
          product: { select: { name: true, printName: true, unit: true } },
        },
      },
      payments: true,
      customer: { select: { name: true, phone: true } },
      counter: { select: { name: true, billPrefix: true } },
      user: { select: { name: true } },
    },
  });
}

/**
 * Holds a bill (parks it without finalizing). Creates the bill with HELD status.
 * Items are NOT deducted from stock until the bill is resumed and finalised.
 */
export async function holdBill(params: Omit<CreateBillParams, 'payments'>) {
  const { counterId, userId, shiftId, customerId, items, discount = 0, note } = params;
  const subtotal = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
  const total = Math.max(0, subtotal - discount);

  const counter = await prisma.counter.update({
    where: { id: counterId },
    data: { lastBillSeq: { increment: 1 } },
  });

  const billNo = `${counter.billPrefix}${counter.id}-${String(counter.lastBillSeq).padStart(4, '0')}-HELD`;

  const bill = await prisma.bill.create({
    data: {
      billNo,
      counterId,
      userId,
      shiftId,
      customerId,
      subtotal,
      discount,
      total,
      status: 'HELD',
      note,
      items: {
        create: items.map((i) => ({
          productId: i.productId,
          qty: i.qty,
          unitPrice: i.unitPrice,
          subtotal: i.qty * i.unitPrice,
        })),
      },
    },
    include: { items: { include: { product: true } } },
  });

  return bill;
}

/**
 * Cancels an ACTIVE bill: reverses stock (SALE→re-add), creates Cancellation row.
 */
export async function cancelBill(
  billId: number,
  reason: string,
  userId: number
) {
  const bill = await prisma.bill.findUnique({
    where: { id: billId },
    include: { items: true },
  });

  if (!bill) throw new Error('Bill not found');
  if (bill.status !== 'ACTIVE') throw new Error(`Cannot cancel bill with status ${bill.status}`);

  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // Reverse stock deductions
    for (const item of bill.items) {
      await recordBillStockMovement(
        {
          productId: item.productId,
          type: 'ADJUSTMENT',
          qtyChange: item.qty, // add back
          refType: 'Bill',
          refId: bill.id,
          note: `Cancel bill ${bill.billNo}`,
          userId,
        },
        tx
      );
    }

    await tx.bill.update({ where: { id: billId }, data: { status: 'CANCELLED' } });
    await tx.cancellation.create({ data: { billId, cancelledBy: userId, reason } });

    // Reverse shift totalSales
    if (bill.shiftId) {
      await tx.shift.update({
        where: { id: bill.shiftId },
        data: { totalSales: { decrement: bill.total } },
      });
    }
  });

  await writeAuditLog({ userId, action: 'CANCEL_BILL', entity: 'Bill', entityId: billId, meta: { reason } });
}
