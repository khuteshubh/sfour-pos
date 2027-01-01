import PDFDocument from 'pdfkit';
import { promises as fs } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { prisma } from '../utils/prisma';
import { getOrder } from './optical-orders';

export async function invoicePdf(id: number, size: 'A4' | 'A5') {
  const order = await getOrder(id);
  const settings = Object.fromEntries((await prisma.setting.findMany()).map(s => [s.key, s.value ?? '']));
  const pdf = new PDFDocument({ size, margin: size === 'A5' ? 24 : 40 });
  const chunks: Buffer[] = [];
  const complete = new Promise<Buffer>((resolveBuffer, reject) => {
    pdf.on('data', chunk => chunks.push(Buffer.from(chunk)));
    pdf.on('end', () => resolveBuffer(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const logo = settings.invoiceLogoPath;
  if (logo) {
    try { pdf.image(logo, { fit: [90, 45] }); } catch { /* use shop name below */ }
  }
  const amount = (n: number) => 'INR ' + n.toFixed(2);
  pdf.fontSize(17).text(settings.shopName || 'SFOUR');
  pdf.fontSize(9).text(settings.shopAddress || '').text(settings.shopPhone || '');
  if (settings.gstEnabled === 'true' && settings.shopGstin) pdf.text('GSTIN: ' + settings.shopGstin);
  pdf.moveDown().fontSize(13).text('Optical invoice ' + order.bill.billNo);
  pdf.fontSize(9).text('Date: ' + order.bill.createdAt.toLocaleDateString('en-IN'));
  pdf.text('Customer: ' + (order.bill.customer?.name ?? '') + '  ' + (order.bill.customer?.phone ?? ''));
  // Print the prescription linked to this order, preserving the original selection.
  const rx = order.prescription;
  pdf.moveDown().fontSize(11).text('Prescription');
  pdf.fontSize(9).text('Doctor: ' + rx.doctor + '   Date: ' + rx.prescribedAt.toLocaleDateString('en-IN'));
  for (const eye of ['right', 'left'] as const) {
    const fields = ['Sph', 'Cyl', 'Axis', 'Add', 'Pd'] as const;
    pdf.text((eye === 'right' ? 'R' : 'L') + '  ' + fields.map(f => f.toUpperCase() + ': ' + (rx[(eye + f) as keyof typeof rx] ?? '—')).join('   '));
  }
  pdf.moveDown().fontSize(11).text('Items');
  pdf.fontSize(9);
  for (const item of order.bill.items)
    pdf.text(item.product.name + '  × ' + item.qty + '  @ ' + amount(item.unitPrice) + '   ' + amount(item.subtotal));
  pdf.moveDown().text('Subtotal: ' + amount(order.bill.subtotal));
  pdf.text('Discount: ' + amount(order.bill.discount));
  if (settings.gstEnabled === 'true') pdf.text('GST: ' + amount(order.gstAmount));
  pdf.fontSize(12).text('Total: ' + amount(order.bill.total));
  if (order.returns.length) pdf.text('Returned credit: ' + amount(order.returns.reduce((s,r)=>s+r.creditAmount,0)));
  pdf.fontSize(9).text('Paid: ' + amount(order.paid) + '   Balance: ' + amount(order.balance));
  for (const p of order.bill.payments) pdf.text(p.method + ': ' + amount(p.amount));
  if (settings.invoiceTerms) pdf.moveDown().text('Terms: ' + settings.invoiceTerms);
  if (settings.invoiceWarranty) pdf.moveDown().text('Warranty: ' + settings.invoiceWarranty);
  pdf.end();
  const buffer = await complete;
  const dbPath = (process.env.DATABASE_URL ?? 'file:./dairy.db').replace(/^file:/, '');
  const folder = process.env.SFOUR_INVOICE_DIR || resolve(dirname(resolve(dbPath)), 'optical-invoices');
  await fs.mkdir(folder, { recursive: true });
  const filename = 'optical-' + id + '-' + size + '.pdf';
  await fs.writeFile(join(folder, filename), buffer);
  return { buffer, filename };
}
