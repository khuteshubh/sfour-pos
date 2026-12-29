import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import { authenticate, requireRole } from '../middleware/authenticate';
import { prisma } from '../utils/prisma';
import { sendError, sendSuccess } from '../utils/response';
import { recordStockMovement } from '../services/stock.service';

export const frameRouter = Router();
frameRouter.use(authenticate);
const photoDir = process.env.FRAME_PHOTO_DIR || 'C:\\DairyData\\photos';
const handle = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };
const clean = (v: unknown) => typeof v === 'string' ? v.trim() : '';
function amount(v: unknown, fallback: number): number {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error('Prices and quantities must be non-negative numbers');
  return n;
}
function frameData(b: Record<string, unknown>) {
  const brand = clean(b.brand), model = clean(b.model), frameSize = clean(b.frameSize);
  if (!brand || !model || !frameSize) throw new Error('Brand, model and size are required');
  const mrp = amount(b.mrp, 0);
  return {
    name: [brand, model, clean(b.colour), frameSize].filter(Boolean).join(' '),
    printName: [brand, model, frameSize].join(' '),
    brand, model, frameSize, colour: clean(b.colour) || null,
    shape: clean(b.shape) || null, gender: clean(b.gender) || null,
    mrp, price: amount(b.price, mrp), lowStockAt: amount(b.lowStockAt, 10),
    category: 'FRAMES', unit: 'pcs', isFrame: true, isBarcoded: true,
  };
}
async function audit(tx: Prisma.TransactionClient, userId: number, action: string, id: number, meta: object) {
  await tx.auditLog.create({ data: { userId, action, entity: 'Product', entityId: id, meta: JSON.stringify(meta) } });
}
async function createFrame(b: Record<string, unknown>, userId: number) {
  const data = frameData(b);
  const barcode = clean(b.barcode) || 'SF' + randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase();
  if (!/^[ -~]+$/.test(barcode) || barcode.length > 80) throw new Error('Barcode must be printable ASCII, up to 80 characters');
  const qty = amount(b.stockQty, 0);
  return prisma.$transaction(async tx => {
    const p = await tx.product.create({ data: { ...data, barcode } });
    if (qty) await recordStockMovement({ productId: p.id, type: 'ADJUSTMENT', qtyChange: qty, refType: 'Manual', note: 'Opening frame stock', userId }, tx);
    await audit(tx, userId, 'CREATE_FRAME', p.id, { barcode, openingStock: qty });
    return tx.product.findUniqueOrThrow({ where: { id: p.id } });
  });
}
frameRouter.get('/alerts', handle(async (_req, res) => {
  const rows = await prisma.product.findMany({ where: { isFrame: true, isActive: true },
    select: { id: true, name: true, stockQty: true, lowStockAt: true }, orderBy: { name: 'asc' } });
  return sendSuccess(res, rows.filter(p => p.stockQty <= p.lowStockAt));
}));
frameRouter.get('/', handle(async (req, res) => {
  const q = clean(req.query.q), brand = clean(req.query.brand), colour = clean(req.query.colour);
  const shape = clean(req.query.shape), gender = clean(req.query.gender);
  const min = req.query.minPrice === undefined ? undefined : amount(req.query.minPrice, 0);
  const max = req.query.maxPrice === undefined ? undefined : amount(req.query.maxPrice, 0);
  let rows = await prisma.product.findMany({ where: {
    isFrame: true, ...(req.query.archived !== 'true' && { isActive: true }),
    ...(brand && { brand }), ...(colour && { colour }), ...(shape && { shape }), ...(gender && { gender }),
    ...((min !== undefined || max !== undefined) && { price: { gte: min, lte: max } }),
    ...(q && { OR: [{ name: { contains: q } }, { barcode: { contains: q } }, { model: { contains: q } }] }),
  }, orderBy: { name: 'asc' } });
  if (req.query.lowStock === 'true') rows = rows.filter(p => p.stockQty <= p.lowStockAt);
  return sendSuccess(res, rows);
}));
frameRouter.post('/', requireRole('OWNER'), handle(async (req, res) => {
  try { return sendSuccess(res, await createFrame(req.body, req.user!.sub), 'Frame created', 201); }
  catch (e) { return sendError(res, e instanceof Error ? e.message : 'Could not create frame'); }
}));
frameRouter.put('/:id', requireRole('OWNER'), handle(async (req, res) => {
  const id = Number(req.params.id);
  const old = await prisma.product.findFirst({ where: { id, isFrame: true } });
  if (!old) return sendError(res, 'Frame not found', 404);
  try {
    const data = frameData(req.body);
    const barcode = clean(req.body.barcode) || old.barcode;
    if (barcode && (!/^[ -~]+$/.test(barcode) || barcode.length > 80)) return sendError(res, 'Invalid barcode');
    const row = await prisma.$transaction(async tx => {
      const p = await tx.product.update({ where: { id }, data: { ...data, barcode } });
      await audit(tx, req.user!.sub, 'UPDATE_FRAME', id, data);
      return p;
    });
    return sendSuccess(res, row, 'Frame updated');
  } catch (e) { return sendError(res, e instanceof Error ? e.message : 'Update failed'); }
}));
frameRouter.patch('/:id/active', requireRole('OWNER'), handle(async (req, res) => {
  const id = Number(req.params.id);
  if (typeof req.body.isActive !== 'boolean') return sendError(res, 'isActive must be boolean');
  const old = await prisma.product.findFirst({ where: { id, isFrame: true } });
  if (!old) return sendError(res, 'Frame not found', 404);
  const row = await prisma.$transaction(async tx => {
    const p = await tx.product.update({ where: { id }, data: { isActive: req.body.isActive } });
    await audit(tx, req.user!.sub, 'FRAME_STATUS', id, { isActive: p.isActive });
    return p;
  });
  return sendSuccess(res, row);
}));
frameRouter.post('/:id/photo', requireRole('OWNER'), handle(async (req, res) => {
  const id = Number(req.params.id);
  const p = await prisma.product.findFirst({ where: { id, isFrame: true } });
  if (!p) return sendError(res, 'Frame not found', 404);
  const raw = clean(req.body.data);
  if (!raw || raw.length > 10 * 1024 * 1024) return sendError(res, 'Photo must be at most 7.5 MB');
  const buf = Buffer.from(raw, 'base64');
  const ext = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff ? 'jpg'
    : buf.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'png' : '';
  if (!ext) return sendError(res, 'Choose a JPEG or PNG photo');
  await fs.mkdir(photoDir, { recursive: true });
  const path = join(photoDir, randomUUID() + '.' + ext);
  await fs.writeFile(path, buf, { flag: 'wx' });
  const row = await prisma.$transaction(async tx => {
    const updated = await tx.product.update({ where: { id }, data: { photoPath: path } });
    await audit(tx, req.user!.sub, 'FRAME_PHOTO', id, { photoPath: path });
    return updated;
  });
  return sendSuccess(res, row);
}));
frameRouter.get('/:id/photo', handle(async (req, res) => {
  const p = await prisma.product.findFirst({ where: { id: Number(req.params.id), isFrame: true } });
  if (!p?.photoPath) return sendError(res, 'Photo not found', 404);
  try {
    const buf = await fs.readFile(p.photoPath);
    res.type(p.photoPath.endsWith('.png') ? 'png' : 'jpeg');
    return res.send(buf);
  } catch { return sendError(res, 'Photo file unavailable', 404); }
}));
frameRouter.post('/import', requireRole('OWNER'), handle(async (req, res) => {
  const kind = clean(req.body.kind), data = clean(req.body.data);
  if (!['csv', 'xlsx'].includes(kind) || !data || data.length > 15 * 1024 * 1024)
    return sendError(res, 'Provide a CSV or XLSX file up to 11 MB');
  const book = new ExcelJS.Workbook();
  try {
    const bytes = Buffer.from(data, 'base64');
    if (kind === 'csv') await book.csv.read(Readable.from([bytes]), { map: value => value });
    else await book.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  } catch { return sendError(res, 'Could not read the spreadsheet'); }
  const sheet = book.worksheets[0];
  if (!sheet || sheet.rowCount < 2) return sendError(res, 'The first sheet must contain a header and data');
  if (sheet.rowCount > 5001) return sendError(res, 'Maximum 5,000 data rows per import');
  const headers = (sheet.getRow(1).values as unknown[]).slice(1).map(v => String(v ?? '').trim().toLowerCase().replace(/[ _-]/g, ''));
  if (!['brand','model','size','mrp'].every(h => headers.includes(h)))
    return sendError(res, 'Required headers: brand, model, size, mrp');
  let created = 0;
  const errors: string[] = [];
  for (let i = 2; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    if (!row.hasValues) continue;
    const values: Record<string, unknown> = {};
    headers.forEach((h, index) => { values[h] = row.getCell(index + 1).text; });
    try {
      if (values.mrp === '') throw new Error('MRP is required');
      await createFrame({
        ...values, frameSize: values.size, stockQty: values.stockqty, lowStockAt: values.lowstockat,
      }, req.user!.sub);
      created++;
    } catch (e) {
      const message = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
        ? 'Barcode already exists' : e instanceof Error ? e.message : 'Import failed';
      errors.push('Row ' + i + ': ' + message);
    }
  }
  return sendSuccess(res, { created, errors });
}));
