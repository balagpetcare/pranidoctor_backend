import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { DEFAULT_UNION_LIMITS, MAX_UNION_LIMIT, type FieldRole, type UnionLimits } from './partner-area.rules.js';

type Db = ReturnType<typeof getPrisma> | Prisma.TransactionClient;

export const COVERAGE_SETTING_KEY = 'PARTNER_COVERAGE_SETTINGS';

/** Merges stored JSON over the defaults; an invalid field falls back rather than locking every partner out. */
export function parseUnionLimits(json: unknown): UnionLimits {
  const stored = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const limit = (role: FieldRole): number => {
    const value = stored[role];
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_UNION_LIMIT
      ? value
      : DEFAULT_UNION_LIMITS[role];
  };
  return { AI_TECHNICIAN: limit('AI_TECHNICIAN'), HEALTH_WORKER: limit('HEALTH_WORKER') };
}

export async function getUnionLimits(db: Db = getPrisma()): Promise<UnionLimits> {
  const row = await db.setting.findUnique({ where: { key: COVERAGE_SETTING_KEY }, select: { valueJson: true } });
  return parseUnionLimits(row?.valueJson);
}

/** Existing coverage above a lowered limit stays as it is; the limit applies the next time it is changed. */
export async function saveUnionLimits(input: UnionLimits, actor: { id: string; role: string }): Promise<UnionLimits> {
  const clean = parseUnionLimits(input);
  return getPrisma().$transaction(async (tx) => {
    const before = await getUnionLimits(tx);
    await tx.setting.upsert({
      where: { key: COVERAGE_SETTING_KEY },
      create: { key: COVERAGE_SETTING_KEY, valueJson: { ...clean } },
      update: { valueJson: { ...clean } },
    });
    await tx.adminAuditEvent.create({
      data: {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'COVERAGE_LIMITS_SET',
        targetType: 'setting',
        targetId: COVERAGE_SETTING_KEY,
        beforeJson: { ...before },
        afterJson: { ...clean },
      },
    });
    return clean;
  });
}
