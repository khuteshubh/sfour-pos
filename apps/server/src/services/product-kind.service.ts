import type { Product } from '@prisma/client';

export const ITEM_TYPES = ['PRODUCT', 'LENS', 'SERVICE'] as const;
type ItemType = typeof ITEM_TYPES[number];

export function productKindFields(body: Record<string, unknown>, existing?: Product) {
  const itemType = (body.itemType ?? existing?.itemType ?? 'PRODUCT') as ItemType;
  if (!ITEM_TYPES.includes(itemType)) throw new Error('Invalid item type');
  if (existing && (existing.itemType === 'SERVICE') !== (itemType === 'SERVICE')) {
    const stock = Number(existing.stockQty);
    if (stock !== 0) throw new Error('An item with stock cannot change to or from a service');
  }
  const lensValue = (key: 'lensType' | 'lensIndex' | 'lensCoating') =>
    String(body[key] ?? existing?.[key] ?? '').trim().toUpperCase();
  if (itemType === 'LENS') {
    const lensType = lensValue('lensType');
    const lensIndex = lensValue('lensIndex');
    const lensCoating = lensValue('lensCoating');
    if (!lensType || !lensIndex || !lensCoating || !Number.isFinite(Number(lensIndex)) || Number(lensIndex) <= 0)
      throw new Error('Lens type, positive index and coating are required');
    return { itemType, lensType, lensIndex: String(Number(lensIndex)), lensCoating };
  }
  return { itemType, lensType: null, lensIndex: null, lensCoating: null,
    ...(itemType === 'SERVICE' ? { stockQty: 0, lowStockAt: 0 } : {}) };
}
