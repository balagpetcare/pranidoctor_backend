/** Admin CRUD for co-administration rules. Only PUBLISHED rows influence visit grouping. */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import type { CoAdminState } from './coadmin.rules.js';

export interface CoAdminInput {
  diseaseCodeA: string;
  diseaseCodeB: string;
  groupCode?: string | null;
  state: CoAdminState;
  conditionsBn?: string | null;
  sourceNote?: string | null;
}

export async function adminListCoAdmin() {
  return getPrisma().vaccineCoAdminRule.findMany({
    orderBy: { createdAt: 'desc' },
    include: { diseaseA: { select: { code: true, nameBn: true } }, diseaseB: { select: { code: true, nameBn: true } } },
  });
}

export async function adminCreateCoAdmin(i: CoAdminInput): Promise<FlowResult<{ id: string }>> {
  if (i.diseaseCodeA === i.diseaseCodeB) return fail(400, 'PAIR_INVALID', 'দুটি আলাদা রোগ দিন।');
  if (i.state === 'ALLOWED_WITH_CONDITIONS' && !i.conditionsBn?.trim()) return fail(400, 'CONDITIONS_REQUIRED', 'শর্তসাপেক্ষ অনুমতিতে শর্ত লিখুন।');
  const prisma = getPrisma();
  const [a, b] = await Promise.all([prisma.vaccineDisease.findUnique({ where: { code: i.diseaseCodeA } }), prisma.vaccineDisease.findUnique({ where: { code: i.diseaseCodeB } })]);
  if (!a || !b) return fail(404, 'DISEASE_NOT_FOUND', 'রোগ পাওয়া যায়নি।');
  if (i.groupCode && !(await prisma.vaccinationGroup.findUnique({ where: { code: i.groupCode } }))) return fail(404, 'GROUP_NOT_FOUND', 'গ্রুপ পাওয়া যায়নি।');
  // Store the pair in canonical order so (A,B) and (B,A) cannot both exist.
  const [x, y] = a.id < b.id ? [a, b] : [b, a];
  const dup = await prisma.vaccineCoAdminRule.findFirst({ where: { diseaseAId: x.id, diseaseBId: y.id, groupCode: i.groupCode ?? null } });
  if (dup) return fail(409, 'PAIR_EXISTS', 'এই জোড়ার নিয়ম আগে থেকেই আছে।');
  const row = await prisma.vaccineCoAdminRule.create({
    data: { diseaseAId: x.id, diseaseBId: y.id, groupCode: i.groupCode ?? null, state: i.state, conditionsBn: i.conditionsBn?.trim() || null, sourceNote: i.sourceNote?.trim() || null },
  });
  return ok({ id: row.id });
}

export async function adminSetCoAdminStatus(id: string, status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED', reviewerUserId: string): Promise<FlowResult<{ status: string }>> {
  const prisma = getPrisma();
  const row = await prisma.vaccineCoAdminRule.findUnique({ where: { id } });
  if (!row) return fail(404, 'COADMIN_NOT_FOUND', 'নিয়ম পাওয়া যায়নি।');
  if (status === 'PUBLISHED' && !row.sourceNote?.trim()) return fail(409, 'SOURCE_REQUIRED', 'প্রকাশের আগে সূত্র/রেফারেন্স আবশ্যক।');
  await prisma.vaccineCoAdminRule.update({ where: { id }, data: { status, reviewerUserId: status === 'PUBLISHED' ? reviewerUserId : row.reviewerUserId } });
  return ok({ status });
}

export async function adminDeleteCoAdmin(id: string): Promise<FlowResult<{ deleted: true }>> {
  const r = await getPrisma().vaccineCoAdminRule.deleteMany({ where: { id } });
  return r.count ? ok({ deleted: true }) : fail(404, 'COADMIN_NOT_FOUND', 'নিয়ম পাওয়া যায়নি।');
}
