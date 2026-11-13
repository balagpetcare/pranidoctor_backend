/**
 * Vaccination catalog service: groups, diseases and which diseases are candidates for a group.
 * Everything here is names/structure only — no schedules. Rows move DRAFT → PUBLISHED → ARCHIVED
 * and can be added, edited and deleted by an admin (HTTP wiring comes with the admin UI phase).
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

export type CatalogStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

const publishStamp = (status: CatalogStatus, now: Date) => (status === 'PUBLISHED' ? { publishedAt: now } : {});

// ── public (owner/vet-facing) ────────────────────────────────────────────────

export type PublicGroupView = {
  code: string;
  speciesCode: string;
  unit: 'ANIMAL' | 'FLOCK';
  nameBn: string;
  nameEn: string;
  descriptionBn: string | null;
};

/** Only PUBLISHED groups; optionally filtered by unit. */
export async function listPublishedGroups(unit?: 'ANIMAL' | 'FLOCK'): Promise<PublicGroupView[]> {
  const rows = await getPrisma().vaccinationGroup.findMany({
    where: { status: 'PUBLISHED', ...(unit ? { unit } : {}) },
    orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  });
  return rows.map((r) => ({ code: r.code, speciesCode: r.speciesCode, unit: r.unit, nameBn: r.nameBn, nameEn: r.nameEn, descriptionBn: r.descriptionBn }));
}

// ── admin ────────────────────────────────────────────────────────────────────

export async function adminListCatalog() {
  const prisma = getPrisma();
  const [groups, diseases] = await Promise.all([
    prisma.vaccinationGroup.findMany({
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      include: { diseases: { include: { disease: true }, orderBy: { sortOrder: 'asc' } }, _count: { select: { flocks: true } } },
    }),
    prisma.vaccineDisease.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
  ]);
  return { groups, diseases };
}

const CODE_RE = /^[A-Z][A-Z0-9_]{1,47}$/;

export type GroupInput = {
  code: string;
  speciesCode: string;
  unit: 'ANIMAL' | 'FLOCK';
  nameBn: string;
  nameEn: string;
  descriptionBn?: string | null;
  farmTypeCode?: string | null;
  sortOrder?: number;
};

export async function adminCreateGroup(input: GroupInput): Promise<FlowResult<{ id: string }>> {
  if (!CODE_RE.test(input.code)) return fail(400, 'CODE_INVALID', 'কোড বড় হাতের ইংরেজি অক্ষর, সংখ্যা ও _ দিয়ে হবে।');
  if (!input.nameBn.trim() || !input.nameEn.trim()) return fail(400, 'NAME_REQUIRED', 'বাংলা ও ইংরেজি নাম দিন।');
  const prisma = getPrisma();
  if (await prisma.vaccinationGroup.findUnique({ where: { code: input.code }, select: { id: true } })) {
    return fail(409, 'CODE_EXISTS', 'এই কোড আগেই আছে।');
  }
  const row = await prisma.vaccinationGroup.create({
    data: {
      code: input.code,
      speciesCode: input.speciesCode,
      unit: input.unit,
      nameBn: input.nameBn.trim(),
      nameEn: input.nameEn.trim(),
      descriptionBn: input.descriptionBn ?? null,
      farmTypeCode: input.farmTypeCode ?? null,
      sortOrder: input.sortOrder ?? 0,
    },
    select: { id: true },
  });
  return ok(row);
}

export async function adminUpdateGroup(code: string, patch: Partial<Omit<GroupInput, 'code' | 'unit' | 'speciesCode'>>): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const cur = await prisma.vaccinationGroup.findUnique({ where: { code }, select: { id: true } });
  if (!cur) return fail(404, 'GROUP_NOT_FOUND', 'গ্রুপ পাওয়া যায়নি।');
  await prisma.vaccinationGroup.update({ where: { code }, data: patch });
  return ok(cur);
}

export async function adminSetGroupStatus(code: string, status: CatalogStatus, now: Date = new Date()): Promise<FlowResult<{ status: CatalogStatus }>> {
  const prisma = getPrisma();
  const cur = await prisma.vaccinationGroup.findUnique({ where: { code }, select: { id: true } });
  if (!cur) return fail(404, 'GROUP_NOT_FOUND', 'গ্রুপ পাওয়া যায়নি।');
  await prisma.vaccinationGroup.update({ where: { code }, data: { status, ...publishStamp(status, now) } });
  return ok({ status });
}

/** Hard delete only when nothing references the group; otherwise archive instead. */
export async function adminDeleteGroup(code: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const cur = await prisma.vaccinationGroup.findUnique({ where: { code }, include: { _count: { select: { flocks: true } } } });
  if (!cur) return fail(404, 'GROUP_NOT_FOUND', 'গ্রুপ পাওয়া যায়নি।');
  if (cur._count.flocks > 0) return fail(409, 'GROUP_IN_USE', 'এই গ্রুপে ফ্লক আছে; মুছতে না পেরে আর্কাইভ করুন।');
  await prisma.vaccinationGroup.delete({ where: { code } });
  return ok({ deleted: true as const });
}

export type DiseaseInput = { code: string; nameBn: string; nameEn: string; aliases?: string[]; notesBn?: string | null; sortOrder?: number };

export async function adminCreateDisease(input: DiseaseInput): Promise<FlowResult<{ id: string }>> {
  if (!CODE_RE.test(input.code)) return fail(400, 'CODE_INVALID', 'কোড বড় হাতের ইংরেজি অক্ষর, সংখ্যা ও _ দিয়ে হবে।');
  if (!input.nameBn.trim() || !input.nameEn.trim()) return fail(400, 'NAME_REQUIRED', 'বাংলা ও ইংরেজি নাম দিন।');
  const prisma = getPrisma();
  if (await prisma.vaccineDisease.findUnique({ where: { code: input.code }, select: { id: true } })) {
    return fail(409, 'CODE_EXISTS', 'এই কোড আগেই আছে।');
  }
  const row = await prisma.vaccineDisease.create({
    data: { code: input.code, nameBn: input.nameBn.trim(), nameEn: input.nameEn.trim(), aliases: input.aliases ?? [], notesBn: input.notesBn ?? null, sortOrder: input.sortOrder ?? 0 },
    select: { id: true },
  });
  return ok(row);
}

export async function adminUpdateDisease(code: string, patch: Partial<Omit<DiseaseInput, 'code'>>): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const cur = await prisma.vaccineDisease.findUnique({ where: { code }, select: { id: true } });
  if (!cur) return fail(404, 'DISEASE_NOT_FOUND', 'রোগ পাওয়া যায়নি।');
  await prisma.vaccineDisease.update({ where: { code }, data: patch });
  return ok(cur);
}

export async function adminSetDiseaseStatus(code: string, status: CatalogStatus, now: Date = new Date()): Promise<FlowResult<{ status: CatalogStatus }>> {
  const prisma = getPrisma();
  const cur = await prisma.vaccineDisease.findUnique({ where: { code }, select: { id: true } });
  if (!cur) return fail(404, 'DISEASE_NOT_FOUND', 'রোগ পাওয়া যায়নি।');
  await prisma.vaccineDisease.update({ where: { code }, data: { status, ...publishStamp(status, now) } });
  return ok({ status });
}

/** Phase 1: nothing but links reference a disease, so deleting is safe (links cascade). Phase 2 rules will block this. */
export async function adminDeleteDisease(code: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const cur = await prisma.vaccineDisease.findUnique({ where: { code }, select: { id: true } });
  if (!cur) return fail(404, 'DISEASE_NOT_FOUND', 'রোগ পাওয়া যায়নি।');
  await prisma.vaccineDisease.delete({ where: { code } });
  return ok({ deleted: true as const });
}

export async function adminLinkDisease(groupCode: string, diseaseCode: string, opts: { notesBn?: string | null; sortOrder?: number } = {}): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const [group, disease] = await Promise.all([
    prisma.vaccinationGroup.findUnique({ where: { code: groupCode }, select: { id: true } }),
    prisma.vaccineDisease.findUnique({ where: { code: diseaseCode }, select: { id: true } }),
  ]);
  if (!group) return fail(404, 'GROUP_NOT_FOUND', 'গ্রুপ পাওয়া যায়নি।');
  if (!disease) return fail(404, 'DISEASE_NOT_FOUND', 'রোগ পাওয়া যায়নি।');
  const row = await prisma.vaccinationGroupDisease.upsert({
    where: { groupId_diseaseId: { groupId: group.id, diseaseId: disease.id } },
    create: { groupId: group.id, diseaseId: disease.id, notesBn: opts.notesBn ?? null, sortOrder: opts.sortOrder ?? 0 },
    update: {},
    select: { id: true },
  });
  return ok(row);
}

export async function adminSetLinkStatus(groupCode: string, diseaseCode: string, status: CatalogStatus): Promise<FlowResult<{ status: CatalogStatus }>> {
  const prisma = getPrisma();
  const link = await prisma.vaccinationGroupDisease.findFirst({ where: { group: { code: groupCode }, disease: { code: diseaseCode } }, select: { id: true } });
  if (!link) return fail(404, 'LINK_NOT_FOUND', 'সংযোগ পাওয়া যায়নি।');
  await prisma.vaccinationGroupDisease.update({ where: { id: link.id }, data: { status } });
  return ok({ status });
}

export async function adminUnlinkDisease(groupCode: string, diseaseCode: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const link = await prisma.vaccinationGroupDisease.findFirst({ where: { group: { code: groupCode }, disease: { code: diseaseCode } }, select: { id: true } });
  if (!link) return fail(404, 'LINK_NOT_FOUND', 'সংযোগ পাওয়া যায়নি।');
  await prisma.vaccinationGroupDisease.delete({ where: { id: link.id } });
  return ok({ deleted: true as const });
}
