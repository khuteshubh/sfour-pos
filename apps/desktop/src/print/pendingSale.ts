import type { BillItemInput, PaymentInput } from '../api/endpoints';

const KEY = 'sfour-pending-sales';

export interface PendingSale {
  billId: number;
  billNo: string;
  items: BillItemInput[];
  payments: PaymentInput[];
}

export function readPendingSales(): PendingSale[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PendingSale[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function rememberPendingSale(sale: PendingSale): void {
  const next = readPendingSales().filter((row) => row.billId !== sale.billId);
  next.push(sale);
  localStorage.setItem(KEY, JSON.stringify(next));
}

export function forgetPendingSale(billId: number): void {
  const next = readPendingSales().filter((row) => row.billId !== billId);
  if (next.length === 0) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(next));
}
