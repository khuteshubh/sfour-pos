import { prisma } from '../../utils/prisma';

export const BUSINESS_TYPES = ['GENERAL', 'DAIRY', 'SUPERMARKET'] as const;
export type BusinessType = typeof BUSINESS_TYPES[number];
export function isBusinessType(value: unknown): value is BusinessType {
  return typeof value === 'string' && (BUSINESS_TYPES as readonly string[]).includes(value);
}

export async function getBusinessFeatures() {
  const profile = await prisma.businessProfile.findUnique({ where: { id: 1 } });
  const businessType = isBusinessType(profile?.businessType) ? profile.businessType : 'GENERAL';
  const flags = await prisma.featureFlag.findMany({ where: { businessType } });
  return { businessType, flags: Object.fromEntries(flags.map(flag => [flag.key, flag.enabled])) };
}
