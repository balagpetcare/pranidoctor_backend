import { z } from 'zod';
import { getPrisma } from '../../shared/database/prisma.js';
import type { PortalActor } from './portal-auth.service.js';
import { findCoveringGrant } from './grants.service.js';
import { recordPortalAccess } from './portal-audit.js';
import { MIN_CELL, applyMinCell, type Cell } from './aggregate-privacy.js';

type Fail = { ok: false; status: number; code: string; message: string }; const fail = (status: number, code: string, message: string): Fail => ({ ok: false, status, code, message });
const schema = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), certainty: z.enum(['CONFIRMED', 'TENTATIVE', 'ALL']).default('CONFIRMED') });
export async function diseaseSurveillance(actor: PortalActor, request: Request, raw: Record<string, string | undefined>) {
  if (actor.organization.type !== 'GOVT_AUTHORITY') return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const q = schema.safeParse(raw); if (!q.success || q.data.from > q.data.to) return fail(422, 'INVALID_INPUT', 'তারিখের পরিসর সঠিক নয়।');
  const grant = await findCoveringGrant(actor.organization.id, 'DISEASE_SURVEILLANCE', 'AGGREGATE'); if (!grant) { await recordPortalAccess({ userId: actor.userId, organizationId: actor.organization.id, kind: 'DENIED', dataset: 'DISEASE_SURVEILLANCE', request }); return fail(403, 'NO_GRANT', 'এই ডেটা দেখার অনুমোদন নেই।'); }
  const rows = await getPrisma().aggDiseaseDx.findMany({ where: { weekStart: { gte: q.data.from, lte: q.data.to }, ...(q.data.certainty === 'ALL' ? {} : { certainty: q.data.certainty }) }, orderBy: [{weekStart:'asc'},{upazilaKey:'asc'},{speciesGroup:'asc'},{diseaseCode:'asc'}], take:5000 });
  const cells: Cell<string>[] = rows.map((r) => ({ key: `${r.weekStart}|${r.upazilaKey}|${r.speciesGroup}|${r.diseaseCode}|${r.certainty}`, count: r.caseCount }));
  const safe = applyMinCell(cells);
  const value = { minCell: MIN_CELL, certainty: q.data.certainty, rows: safe.map((s, i) => ({ weekStart:rows[i]!.weekStart,upazilaKey:rows[i]!.upazilaKey,speciesGroup:rows[i]!.speciesGroup,diseaseCode:rows[i]!.diseaseCode,certainty:rows[i]!.certainty,caseCount: s.count, suppressed: s.suppressed })), notifiableAlerts: [] as string[] };
  await recordPortalAccess({ userId: actor.userId, organizationId: actor.organization.id, kind: 'VIEW', dataset: 'DISEASE_SURVEILLANCE', filters: q.data, rowCount: value.rows.length, grantId: grant.id, request });
  return { ok: true as const, value };
}
