import type { PrintProfile, ReceiptLine, RenderedReceipt, ShopSettings } from '../api/endpoints';

export interface SlipItem {
  name: string;
  unit: string;
  qty: number;
  unitPrice: number;
  subtotal: number;
  mrp?: number | null;
  hsnCode?: string | null;
}

export interface SlipDraft {
  billNo: string;
  tokenNo: number | null;
  createdAt: string | Date;
  counterName: string;
  cashierName: string;
  customer: { name: string; phone: string | null } | null;
  items: SlipItem[];
  subtotal: number;
  discount: number;
  total: number;
  payments: Array<{ method: string; amount: number }>;
}

function padCenter(text: string, width: number): string {
  const gap = Math.max(0, Math.floor((width - text.length) / 2));
  return ' '.repeat(gap) + text;
}

function divider(width: number, char = '-'): string {
  return char.repeat(width);
}

/** Same slip layout the server uses for reprint, built from the cart already on screen. */
export function formatReceipt(
  draft: SlipDraft,
  settings: ShopSettings,
  profile: PrintProfile,
): RenderedReceipt {
  const W = profile.charsPerLine;
  const sym = settings.currencySymbol || '₹';
  const lines: ReceiptLine[] = [];

  lines.push({ type: 'HEADER', text: padCenter(settings.shopName || 'My Dairy Shop', W), bold: true, center: true });
  if (settings.shopAddress) lines.push({ type: 'HEADER', text: padCenter(settings.shopAddress, W), center: true });
  if (settings.shopPhone) lines.push({ type: 'HEADER', text: padCenter(`Ph: ${settings.shopPhone}`, W), center: true });
  if (profile.showGstin && settings.shopGstin) {
    lines.push({ type: 'HEADER', text: padCenter(`GSTIN: ${settings.shopGstin}`, W), center: true });
  }
  if (profile.headerText) {
    for (const line of profile.headerText.split('\n')) {
      lines.push({ type: 'HEADER', text: padCenter(line, W), center: true });
    }
  }

  lines.push({ type: 'DIVIDER', text: divider(W) });

  const dateStr = new Date(draft.createdAt).toLocaleString('en-IN', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
  lines.push({ type: 'HEADER', left: `Bill: ${draft.billNo}`, right: `Token: ${draft.tokenNo ?? '—'}` });
  lines.push({ type: 'HEADER', text: dateStr, center: true });
  if (draft.customer) lines.push({ type: 'HEADER', left: `Customer: ${draft.customer.name}`, right: draft.customer.phone ?? '' });
  lines.push({ type: 'HEADER', left: `Counter: ${draft.counterName}`, right: `Cashier: ${draft.cashierName}` });

  lines.push({ type: 'DIVIDER', text: divider(W) });
  lines.push({ type: 'ITEM', left: 'Item', right: 'Qty  Rate  Amount', bold: true });
  lines.push({ type: 'DIVIDER', text: divider(W, '-') });

  const isSuper = settings.businessType === 'SUPERMARKET';
  for (const item of draft.items) {
    const qtyStr = `${item.qty}${item.unit}`;
    const rateStr = `${item.unitPrice}`;
    const amtStr = `${sym}${item.subtotal.toFixed(2)}`;
    const nameW = W - qtyStr.length - rateStr.length - amtStr.length - 3;
    const name = item.name.length > nameW ? item.name.slice(0, Math.max(1, nameW - 1)) + '…' : item.name;
    lines.push({ type: 'ITEM', left: name, right: `${qtyStr} ${rateStr} ${amtStr}` });
    if (isSuper) {
      if (item.mrp && Number(item.mrp) > 0) {
        lines.push({ type: 'ITEM', text: `  MRP: ${sym}${Number(item.mrp).toFixed(2)}` });
      }
      if (item.hsnCode) lines.push({ type: 'ITEM', text: `  HSN: ${item.hsnCode}` });
    }
  }

  lines.push({ type: 'DIVIDER', text: divider(W) });
  lines.push({ type: 'SUBTOTAL', left: 'Subtotal', right: `${sym}${draft.subtotal.toFixed(2)}` });
  if (draft.discount > 0) {
    lines.push({ type: 'DISCOUNT', left: 'Discount', right: `-${sym}${draft.discount.toFixed(2)}` });
  }
  lines.push({ type: 'TOTAL', left: 'TOTAL', right: `${sym}${draft.total.toFixed(2)}`, bold: true, double: true });
  lines.push({ type: 'DIVIDER', text: divider(W) });

  for (const pay of draft.payments) {
    lines.push({ type: 'PAYMENT', left: pay.method, right: `${sym}${pay.amount.toFixed(2)}` });
  }
  const totalPaid = draft.payments.reduce((sum, pay) => sum + pay.amount, 0);
  const change = Math.max(0, totalPaid - draft.total);
  if (change > 0) lines.push({ type: 'CHANGE', left: 'Change', right: `${sym}${change.toFixed(2)}` });

  lines.push({ type: 'DIVIDER', text: divider(W) });
  lines.push({ type: 'FOOTER', text: padCenter(settings.footerNote || 'Thank you, visit again!', W), center: true });
  if (profile.footerText) {
    for (const line of profile.footerText.split('\n')) {
      lines.push({ type: 'FOOTER', text: padCenter(line, W), center: true });
    }
  }
  lines.push({ type: 'BLANK', text: '' });

  const tokenLines: ReceiptLine[] = [];
  if (profile.showTokenSlip && draft.tokenNo) {
    tokenLines.push({ type: 'TOKEN', text: `TOKEN ${draft.tokenNo}`, bold: true, center: true });
    tokenLines.push({ type: 'TOKEN', left: draft.billNo, right: `${sym}${draft.total.toFixed(2)}` });
  }

  return { lines, tokenLines, profile, billNo: draft.billNo, tokenNo: draft.tokenNo };
}
