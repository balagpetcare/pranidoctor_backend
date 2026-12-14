import { DataGrantLevel } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

export const DATASETS = [
  'MEDICINE_USAGE',
  'SEMEN_USAGE',
  'DOCTOR_REGISTRY',
  'COMPLIANCE',
  'CASE_REVIEW',
  'DISEASE_SURVEILLANCE',
] as const;
export type Dataset = (typeof DATASETS)[number];

const LEVEL_RANK: Record<DataGrantLevel, number> = { AGGREGATE: 1, DEIDENTIFIED: 2, IDENTIFIED: 3 };

export type GrantRow = {
  id: string;
  level: DataGrantLevel;
  validFrom: Date;
  validUntil: Date | null;
  revokedAt: Date | null;
  caseRef: string | null;
};

/** Pure: is this grant live right now, and does it cover `needed`? IDENTIFIED additionally needs a matching case. */
export function grantCovers(g: GrantRow, needed: DataGrantLevel, caseRef: string | null, now: Date = new Date()): boolean {
  if (g.revokedAt) return false;
  if (g.validFrom.getTime() > now.getTime()) return false;
  if (g.validUntil && g.validUntil.getTime() < now.getTime()) return false;
  if (g.validUntil && g.validUntil.getTime() - g.validFrom.getTime() > 90 * 86_400_000) return false;
  if (LEVEL_RANK[g.level] < LEVEL_RANK[needed]) return false;
  if (needed === DataGrantLevel.IDENTIFIED) {
    if (!g.validUntil) return false; // identified access is always time-limited
    if (!g.caseRef || g.caseRef !== caseRef) return false;
  }
  return true;
}

export async function findCoveringGrant(
  organizationId: string,
  dataset: Dataset,
  needed: DataGrantLevel,
  caseRef: string | null = null,
): Promise<GrantRow | null> {
  const rows = await getPrisma().dataAccessGrant.findMany({
    where: { organizationId, dataset, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  return rows.find((r) => grantCovers(r, needed, caseRef)) ?? null;
}
