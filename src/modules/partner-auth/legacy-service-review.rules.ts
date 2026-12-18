import { createHash } from 'node:crypto';

import { z } from 'zod';

import { AnimalType } from '../../generated/prisma/index.js';

export const LEGACY_SOURCES = ['HEALTH_WORKER', 'AI_TECHNICIAN'] as const;
export type LegacySource = typeof LEGACY_SOURCES[number];

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => [key, canonical(v)]),
  );
  return value;
}

export function snapshotHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(value)) ?? 'null').digest('hex');
}

const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
const nullableMoney = money.nullable();
export const healthSnapshotSchema = z.object({ services: z.array(z.object({
  code: z.string().min(1).max(40), name: z.string().min(1).max(60),
  feeBdt: z.number().finite().min(0).max(100000).nullable(), active: z.boolean(),
  description: z.string().max(1000).optional(),
})).max(20) });

export const aiSnapshotSchema = z.object({
  title: z.string().min(1).max(200), animalType: z.nativeEnum(AnimalType),
  breedOrSemenType: z.string().nullable(), description: z.string().nullable(),
  basePrice: money, semenPrice: nullableMoney, aiServiceCharge: nullableMoney,
  visitFee: nullableMoney, emergencyFee: nullableMoney, offerPrice: nullableMoney,
  discountPercent: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).refine(v => Number(v) <= 100).nullable(),
  repeatServicePolicy: z.string().nullable(), followUpIncluded: z.boolean(),
  technicianServiceNote: z.string().nullable(), isAvailable: z.boolean(),
}).refine(v => v.offerPrice === null || v.discountPercent === null, {
  message: 'Offer price and discount percentage cannot be set together.',
});

export type AiSnapshot = z.infer<typeof aiSnapshotSchema>;
export type HealthSnapshot = z.infer<typeof healthSnapshotSchema>;
