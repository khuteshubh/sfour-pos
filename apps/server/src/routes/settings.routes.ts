import { getBusinessFeatures } from '../modules/business/business.service';
import { Router, Request, Response } from 'express';
import { body } from 'express-validator';
import { validate } from '../middleware/validate';
import { authenticate, requireRole } from '../middleware/authenticate';
import { getAllSettings, updateSettings, SETTING_KEYS } from '../services/settings.service';
import { sendSuccess } from '../utils/response';
import { writeAuditLog } from '../services/audit.service';

export const settingsRouter = Router();

settingsRouter.use(authenticate);

settingsRouter.get('/features', async (_req: Request, res: Response) => { await getBusinessFeatures().then(features => sendSuccess(res, features)); });

// ── GET /api/settings ── any logged-in user can read shop/printer config
settingsRouter.get('/', async (_req: Request, res: Response) => {
  const settings = await getAllSettings();
  return sendSuccess(res, settings);
});

// ── PUT /api/settings ── Owner only ───────────────────────────────
settingsRouter.put(
  '/',
  requireRole('OWNER'),
  [
    body('invoiceLogoPath').optional().isString(),
    body('invoiceTerms').optional().isString(),
    body('invoiceWarranty').optional().isString(),
    body('businessType').optional().isIn(['GENERAL', 'DAIRY', 'SUPERMARKET']),
    body('shopName').optional().trim(),
    body('shopAddress').optional().trim(),
    body('shopPhone').optional().trim(),
    body('shopGstin').optional().trim(),
    body('printerName').optional().trim(),
    body('paperSize').optional().trim().isIn(['58mm', '80mm', 'A4']),
    body('currencySymbol').optional().trim(),
    body('footerNote').optional().trim(),
  ],
  validate,
  async (req: Request, res: Response) => {
    const updates: Record<string, string> = {};
    for (const key of SETTING_KEYS) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    const settings = await updateSettings(updates);

    await writeAuditLog({
      userId: req.user!.sub,
      action: 'UPDATE_SETTINGS',
      entity: 'Setting',
      meta: updates,
      ipAddress: req.ip,
    });

    return sendSuccess(res, settings, 'Settings updated');
  }
);

