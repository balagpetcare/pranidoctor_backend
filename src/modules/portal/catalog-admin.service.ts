import { z } from 'zod';

import { getPrisma } from '../../shared/database/prisma.js';

import { normalizeTerm } from '../telemed/service-care/prescription-terms.js';
import type { AdminActor, SvcFail, SvcOk } from './organization.service.js';
import { recordAdminAudit } from './portal-audit.js';

const fail = (status: number, code: string, message: string): SvcFail => ({ ok: false, status, code, message });

export const diseaseSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_]+$/, 'code: A-Z, 0-9, _'),
  nameBn: z.string().trim().min(1).max(200),
  nameEn: z.string().trim().min(1).max(200),
  speciesGroups: z.array(z.string().trim().toLowerCase().min(1).max(24)).max(12).default([]),
  isNotifiable: z.boolean().default(false),
  category: z.string().trim().min(1).max(24).default('OTHER'),
  isActive: z.boolean().default(true),
});

export async function upsertDisease(actor: AdminActor, input: unknown, request?: Request): Promise<SvcOk<{ id: string }> | SvcFail> {
  const p = diseaseSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid input');
  const d = p.data;
  const row = await getPrisma().diseaseCatalog.upsert({
    where: { code: d.code },
    create: { ...d, verifiedAt: new Date(), verifiedById: actor.id },
    update: { ...d, verifiedAt: new Date(), verifiedById: actor.id },
  });
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: 'DISEASE_UPSERT', targetType: 'DiseaseCatalog', targetId: row.id, after: { code: d.code, isNotifiable: d.isNotifiable }, ...(request ? { request } : {}) });
  return { ok: true, value: { id: row.id } };
}

export const resolveSchema = z.object({
  status: z.enum(['MAPPED', 'ADDED_TO_CATALOG', 'REJECTED']),
  /** CatalogMedicine.id (MEDICINE) or DiseaseCatalog.code (DISEASE); required for MAPPED and ADDED_TO_CATALOG. */
  mappedToId: z.string().trim().min(1).max(64).optional(),
  note: z.string().trim().max(300).optional(),
});

export async function resolveUnmatched(actor: AdminActor, id: string, input: unknown, request?: Request): Promise<SvcOk<{ id: string }> | SvcFail> {
  const p = resolveSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'Invalid input');
  const d = p.data;
  if (d.status !== 'REJECTED' && !d.mappedToId) return fail(422, 'TARGET_REQUIRED', 'mappedToId required');
  const prisma = getPrisma();
  const term = await prisma.unmatchedTerm.findUnique({ where: { id } });
  if (!term) return fail(404, 'NOT_FOUND', 'Term not found');
  if (d.mappedToId) {
    const exists =
      term.kind === 'MEDICINE'
        ? await prisma.catalogMedicine.count({ where: { id: d.mappedToId } })
        : await prisma.diseaseCatalog.count({ where: { code: d.mappedToId } });
    if (!exists) return fail(422, 'TARGET_NOT_FOUND', 'Target not found in catalogue');
  }
  await prisma.unmatchedTerm.update({
    where: { id },
    data: { status: d.status, mappedToId: d.mappedToId ?? null, note: d.note ?? null, reviewedById: actor.id, reviewedAt: new Date() },
  });
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: `UNMATCHED_${d.status}`, targetType: 'UnmatchedTerm', targetId: id, after: { kind: term.kind, text: normalizeTerm(term.sampleText), mappedToId: d.mappedToId ?? null }, ...(request ? { request } : {}) });
  return { ok: true, value: { id } };
}
