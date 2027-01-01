import { Router, Request, Response } from 'express';
import { body } from 'express-validator';
import { validate } from '../middleware/validate';
import { prisma } from '../utils/prisma';
import { sendSuccess, sendError } from '../utils/response';
import bcrypt from 'bcrypt';

export const setupRouter = Router();

/**
 * POST /api/setup/init
 * Public, one-time-only endpoint. Creates the first owner account and
 * seeds default settings. Fails if any user already exists (prevents
 * accidental re-setup or abuse).
 */
setupRouter.post(
  '/init',
  [
    body('username').trim().notEmpty().withMessage('Username is required'),
    body('password').isLength({ min: 4 }).withMessage('Password must be at least 4 characters'),
    body('shopName').trim().notEmpty().withMessage('Shop name is required'),
    body('businessType').optional().isIn(['GENERAL', 'DAIRY', 'SUPERMARKET']),
    body('shopPhone').optional().trim(),
    body('shopAddress').optional().trim(),
    body('shopGstin').optional().trim(),
  ],
  validate,
  async (req: Request, res: Response) => {
    // Guard: only allowed when no users exist yet
    const existingUsers = await prisma.user.count();
    if (existingUsers > 0) {
      return sendError(
        res,
        'Setup already completed. Use Settings to manage your account.',
        409
      );
    }

    const {
      username, password, shopName,
      businessType = 'GENERAL',
      shopPhone = '',
      shopAddress = '',
      shopGstin = '',
    } = req.body as {
      username: string;
      password: string;
      shopName: string;
      businessType?: string;
      shopPhone?: string;
      shopAddress?: string;
      shopGstin?: string;
    };

    // Create owner account
    const passwordHash = await bcrypt.hash(password, 12);
    const owner = await prisma.user.create({
      data: {
        username: username.trim(),
        name: 'Shop Owner',
        role: 'OWNER',
        passwordHash,
        isActive: true,
      },
    });

    // Seed default settings with the shop details the client provided
    const settingDefaults: { key: string; value: string }[] = [
      { key: 'shopName',       value: shopName },
      { key: 'shopPhone',      value: shopPhone },
      { key: 'shopAddress',    value: shopAddress },
      { key: 'shopGstin',      value: shopGstin },
      { key: 'businessType',   value: businessType },
      { key: 'currencySymbol', value: '₹' },
      { key: 'paperSize',      value: '80mm' },
      { key: 'footerNote',     value: 'Thank you, visit again!' },
      { key: 'printerName',    value: '' },
      { key: 'gstEnabled',     value: 'false' },
      { key: 'gstRate',        value: '5' },
      { key: 'gstType',        value: 'INCLUSIVE' },
    ];

    for (const s of settingDefaults) {
      await prisma.setting.upsert({
        where: { key: s.key },
        update: {},               // don't overwrite if already set
        create: s,
      });
    }

    await prisma.businessProfile.upsert({ where: { id: 1 }, update: { businessType }, create: { id: 1, businessType } });

    return sendSuccess(res, {
      userId: owner.id,
      username: owner.username,
    }, 'Setup complete. You can now log in.');
  }
);

/**
 * GET /api/setup/status
 * Public. Returns whether initial setup has been done.
 * Used by the wizard to decide whether to show Step 5 (create account).
 */
setupRouter.get('/status', async (_req: Request, res: Response) => {
  const userCount = await prisma.user.count();
  return sendSuccess(res, {
    setupDone: userCount > 0,
    requiresInit: userCount === 0,
  });
});

