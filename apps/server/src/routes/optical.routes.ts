import { opticalReports, opticalReportWorkbook } from '../modules/optical-reports';
import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../middleware/authenticate';
import { prisma } from '../utils/prisma';
import { sendError, sendSuccess } from '../utils/response';
import { parsePrescription } from '../modules/optical-prescription';
import { addOrderPayment, changeStatus, createOpticalOrder, getOrder, orderBalance, returnOrder } from '../modules/optical-orders';
import { invoicePdf } from '../modules/optical-pdf';

export const opticalRouter = Router();
opticalRouter.use(authenticate);
const handle = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, _next: NextFunction) => {
    void fn(req, res).catch(e => sendError(res, e instanceof Error ? e.message : 'Request failed'));
  };
function id(value: unknown) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Invalid ID');
  return n;
}
opticalRouter.get('/customers/:id/prescriptions', handle(async (req, res) =>
  sendSuccess(res, await prisma.prescription.findMany({
    where: { customerId: id(req.params.id) }, orderBy: { prescribedAt: 'desc' }
  }))));
opticalRouter.post('/customers/:id/prescriptions', handle(async (req, res) => {
  const customerId = id(req.params.id);
  const fields = parsePrescription(req.body);
  return sendSuccess(res, await prisma.prescription.create({ data: { ...fields, customerId } }), 'Prescription saved', 201);
}));
opticalRouter.get('/reports', handle(async (_req, res) => sendSuccess(res, await opticalReports())));
opticalRouter.get('/reports.xlsx', handle(async (_req, res) => {
  const bytes = await opticalReportWorkbook();
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="optical-reports.xlsx"');
  return res.send(Buffer.from(bytes));
}));
opticalRouter.get('/orders', handle(async (req, res) => {
  const rows = await prisma.opticalOrder.findMany({
    include: { bill: { include: { customer: true, payments: true } }, returns: true, prescription: true, history: true },
    orderBy: { createdAt: 'desc' }
  });
  const today = new Date(); today.setHours(0,0,0,0);
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
  const view = String(req.query.view ?? '');
  const filtered = rows.filter(r => {
    if (view === 'ready') return r.status === 'Ready' && r.history.some(h => h.status === 'Ready' && h.createdAt >= today && h.createdAt < tomorrow);
    if (view === 'overdue') return !['Delivered','Returned'].includes(r.status) && r.expectedAt && r.expectedAt < today;
    if (view === 'balance') return orderBalance(r).balance > 0;
    return true;
  });
  return sendSuccess(res, filtered.map(r => ({ ...r, ...orderBalance(r) })));
}));
opticalRouter.post('/orders', handle(async (req, res) =>
  sendSuccess(res, await createOpticalOrder(req.body, req.user!.sub), 'Optical order created', 201)));
opticalRouter.get('/orders/:id', handle(async (req, res) => sendSuccess(res, await getOrder(id(req.params.id)))));
opticalRouter.post('/orders/:id/payments', handle(async (req, res) =>
  sendSuccess(res, await addOrderPayment(id(req.params.id), req.body.payments))));
opticalRouter.post('/orders/:id/status', handle(async (req, res) =>
  sendSuccess(res, await changeStatus(id(req.params.id), String(req.body.status ?? '')))));
opticalRouter.post('/orders/:id/return', handle(async (req, res) =>
  sendSuccess(res, await returnOrder(id(req.params.id), String(req.body.reason ?? ''), req.user!.sub, req.body.items))));
opticalRouter.get('/orders/:id/invoice.pdf', handle(async (req, res) => {
  const size = req.query.size === 'A5' ? 'A5' : 'A4';
  const { buffer, filename } = await invoicePdf(id(req.params.id), size);
  res.type('application/pdf').setHeader('Content-Disposition', 'inline; filename="' + filename + '"');
  return res.send(buffer);
}));
