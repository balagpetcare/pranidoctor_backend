import { randomBytes } from 'node:crypto';

import type { Prisma } from '../../generated/prisma/index.js';
import { prisma } from '../../legacy/web/lib/prisma.js';
import type {
  CompanyBulk,
  CompanyCreate,
  CompanyListQuery,
  CompanyPatch,
  GenericCreate,
  GenericListQuery,
  GenericPatch,
  GenericUpdate,
  ListQuery,
  MedicineCreate,
  MedicineDetailsPatch,
  StatusPatch,
} from './catalog-medicine.schemas.js';

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Short, unique, human-safe code for new rows (the schema requires a unique `code`). */
function newCode(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`;
}

function buildWhere(q: ListQuery): Prisma.CatalogMedicineWhereInput {
  const and: Prisma.CatalogMedicineWhereInput[] = [{ isActive: true }];
  if (q.q) {
    // Every word must match somewhere (brand, full product name, company, generic, dosage form,
    // the vet source category such as "Cattle > Cattle Medication > Antibiotics", or a variant name),
    // so "vet powder", "cattle antibiotic" or "poultry vaccine" work, not just one contiguous phrase.
    const tokens = q.q.split(/\s+/).filter(Boolean).slice(0, 6);
    for (const t of tokens) {
      const like = { contains: t, mode: 'insensitive' as const };
      and.push({
        OR: [
          { brandName: like },
          { displayName: like },
          { manufacturer: like },
          { company: { name: like } },
          { dosageForm: like },
          { notes: like },
          { generic: { name: like } },
          { variants: { some: { name: like } } },
        ],
      });
    }
  }
  if (q.origin) and.push({ originTag: q.origin });
  if (q.category) and.push({ categoryCode: q.category });
  if (q.dosageForm) and.push({ dosageForm: q.dosageForm });
  if (q.genericId) and.push({ genericId: q.genericId });
  if (q.companyId) and.push({ companyId: q.companyId });
  if (q.refStatus) and.push({ generic: { refStatus: q.refStatus } });
  if (q.reviewStatus) and.push({ reviewStatus: q.reviewStatus });
  return { AND: and };
}

const rowSelect = {
  id: true,
  code: true,
  brandName: true,
  displayName: true,
  manufacturer: true,
  dosageForm: true,
  categoryCode: true,
  originTag: true,
  reviewStatus: true,
  postponedUntil: true,
  company: { select: { id: true, name: true } },
  generic: { select: { id: true, name: true, refStatus: true } },
  variants: { select: { priceRefBdt: true, strength: true } },
} satisfies Prisma.CatalogMedicineSelect;

/**
 * Relevance tier for a search (lower = shown first). The exact product name wins, then names that start with it,
 * then word-starts, then substrings. A medicine that only matches through its generic (e.g. "Mebhydrolin Napadisylate"
 * for "napa") falls to the bottom, so typing "napa" lists the Napa brands before the rest.
 */
function tier(q: string, brand: string, display: string, generic: string): number {
  if (brand === q) return 0;
  if (brand.startsWith(q)) return 1;
  if (display === q) return 1;
  if (display.startsWith(q)) return 2;
  const words = (x: string) => x.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words(brand).some((w) => w.startsWith(q)) || words(display).some((w) => w.startsWith(q))) return 3;
  if (brand.includes(q)) return 4;
  if (display.includes(q)) return 5;
  if (generic === q || generic.startsWith(q)) return 6;
  if (generic.includes(q)) return 7;
  return 8;
}

function relevance(query: string, brand: string, display: string, generic: string): number {
  const full = query.toLowerCase();
  const score = tier(full, brand.toLowerCase(), display.toLowerCase(), generic.toLowerCase());
  const first = full.split(/\s+/)[0] ?? full;
  if (score < 8 || first === full) return score;
  // multi-word query that matched only as a whole phrase elsewhere: rank by its first word, a little lower
  return tier(first, brand.toLowerCase(), display.toLowerCase(), generic.toLowerCase()) + 0.5;
}

export async function listMedicines(q: ListQuery) {
  const where = buildWhere(q);
  const total = await prisma.catalogMedicine.count({ where });

  // Name search: rank every matching medicine by relevance (exact name first), then paginate.
  // Only ids and names are loaded for the ranking, so this stays light even for a broad query.
  let ids: string[] | null = null;
  if (q.q && q.sort !== 'newest') {
    const candidates = await prisma.catalogMedicine.findMany({
      where,
      select: { id: true, brandName: true, displayName: true, generic: { select: { name: true } } },
    });
    const query = q.q.trim();
    const ranked = candidates
      .map((c) => ({
        id: c.id,
        brand: c.brandName,
        score: relevance(query, c.brandName, c.displayName, c.generic?.name ?? ''),
      }))
      .sort((x, y) => x.score - y.score || x.brand.localeCompare(y.brand) || x.id.localeCompare(y.id));
    ids = ranked.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((r) => r.id);
  }

  const rows = ids
    ? await prisma.catalogMedicine.findMany({ where: { id: { in: ids } }, select: rowSelect })
    : await prisma.catalogMedicine.findMany({
        where,
        orderBy: q.sort === 'newest' ? [{ createdAt: 'desc' }, { id: 'asc' }] : [{ brandName: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: rowSelect,
      });
  if (ids) {
    const order = new Map(ids.map((id, i) => [id, i]));
    rows.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
  }

  return {
    total,
    page: q.page,
    pageSize: q.pageSize,
    items: rows.map(({ variants, ...m }) => {
      const prices = variants.map((v) => num(v.priceRefBdt)).filter((p): p is number => p !== null);
      return {
        ...m,
        variantCount: variants.length,
        strengths: [...new Set(variants.map((v) => v.strength).filter((s): s is string => !!s))].slice(0, 3),
        priceMin: prices.length ? Math.min(...prices) : null,
        priceMax: prices.length ? Math.max(...prices) : null,
      };
    }),
  };
}

export async function getMedicine(id: string) {
  const m = await prisma.catalogMedicine.findUnique({
    where: { id },
    include: {
      generic: true,
      company: { select: { id: true, name: true, country: true, isActive: true } },
      variants: { orderBy: [{ strength: 'asc' }, { code: 'asc' }] },
    },
  });
  if (!m) return null;
  const siblingBrands = m.genericId
    ? await prisma.catalogMedicine.count({ where: { genericId: m.genericId, isActive: true } })
    : 0;
  return {
    ...m,
    siblingBrands,
    variants: m.variants.map((v) => ({
      ...v,
      priceRefBdt: num(v.priceRefBdt),
      priceSellBdt: num(v.priceSellBdt),
    })),
  };
}

function clinicalData(patch: GenericPatch) {
  return {
    ...(patch.withdrawalMilkDays !== undefined && { withdrawalMilkDays: patch.withdrawalMilkDays }),
    ...(patch.withdrawalMeatDays !== undefined && { withdrawalMeatDays: patch.withdrawalMeatDays }),
    ...(patch.prescriptionRequired !== undefined && { prescriptionRequired: patch.prescriptionRequired }),
    ...(patch.doctorNotes !== undefined && { doctorNotes: patch.doctorNotes }),
  };
}

const clinicalSelect = {
  id: true,
  withdrawalMilkDays: true,
  withdrawalMeatDays: true,
  prescriptionRequired: true,
  doctorNotes: true,
  updatedAt: true,
} as const;

export class DuplicateGenericError extends Error {}

export async function updateGeneric(id: string, patch: GenericUpdate) {
  const exists = await prisma.catalogMedicineGeneric.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return null;
  if (patch.name !== undefined) {
    const clash = await prisma.catalogMedicineGeneric.findFirst({ where: { id: { not: id }, name: { equals: patch.name, mode: 'insensitive' } }, select: { id: true } });
    if (clash) throw new DuplicateGenericError('A generic with this name already exists');
  }
  return prisma.catalogMedicineGeneric.update({
    where: { id },
    data: { ...clinicalData(patch), ...(patch.name !== undefined && { name: patch.name }) },
    select: { ...clinicalSelect, code: true, name: true },
  });
}

export async function updateMedicine(id: string, patch: GenericPatch) {
  const exists = await prisma.catalogMedicine.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return null;
  return prisma.catalogMedicine.update({ where: { id }, data: clinicalData(patch), select: clinicalSelect });
}

/** Result of a write that can fail on a reference: `missing` names the reference that does not exist. */
type Outcome<T> = { ok: true; data: T } | { ok: false; missing: 'generic' | 'company' | 'medicine' };

async function companyName(companyId: string): Promise<string | null | undefined> {
  const c = await prisma.catalogMedicineCompany.findUnique({ where: { id: companyId }, select: { name: true } });
  return c ? c.name : undefined;
}

export async function createMedicine(input: MedicineCreate): Promise<Outcome<Awaited<ReturnType<typeof getMedicine>>>> {
  if (input.genericId && !(await prisma.catalogMedicineGeneric.findUnique({ where: { id: input.genericId }, select: { id: true } }))) {
    return { ok: false, missing: 'generic' };
  }
  let manufacturer: string | null = null;
  if (input.companyId) {
    const name = await companyName(input.companyId);
    if (name === undefined) return { ok: false, missing: 'company' };
    manufacturer = name;
  }
  const brandName = input.brandName;
  const created = await prisma.catalogMedicine.create({
    data: {
      code: newCode('MED'),
      brandName,
      displayName: input.displayName ?? brandName,
      genericId: input.genericId ?? null,
      companyId: input.companyId ?? null,
      manufacturer,
      dosageForm: input.dosageForm ?? null,
      categoryCode: input.categoryCode ?? null,
      originTag: input.originTag ?? null,
      speciesHint: input.speciesHint ?? [],
      notes: input.notes ?? null,
      source: 'ADMIN',
      reviewStatus: input.reviewStatus,
      postponedUntil: input.reviewStatus === 'POSTPONED' && input.postponedUntil ? new Date(input.postponedUntil) : null,
      reviewNote: input.reviewNote ?? null,
    },
    select: { id: true },
  });
  return { ok: true, data: await getMedicine(created.id) };
}

export async function updateMedicineDetails(id: string, patch: MedicineDetailsPatch): Promise<Outcome<Awaited<ReturnType<typeof getMedicine>>>> {
  const exists = await prisma.catalogMedicine.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return { ok: false, missing: 'medicine' };
  if (patch.genericId && !(await prisma.catalogMedicineGeneric.findUnique({ where: { id: patch.genericId }, select: { id: true } }))) {
    return { ok: false, missing: 'generic' };
  }
  const data: Prisma.CatalogMedicineUncheckedUpdateInput = {};
  if (patch.brandName !== undefined) data.brandName = patch.brandName;
  const displayName = patch.displayName ?? patch.brandName;
  if (displayName) data.displayName = displayName;
  if (patch.genericId !== undefined) data.genericId = patch.genericId;
  if (patch.dosageForm !== undefined) data.dosageForm = patch.dosageForm;
  if (patch.categoryCode !== undefined) data.categoryCode = patch.categoryCode;
  if (patch.originTag !== undefined) data.originTag = patch.originTag;
  if (patch.speciesHint !== undefined) data.speciesHint = patch.speciesHint;
  if (patch.notes !== undefined) data.notes = patch.notes;
  if (patch.companyId !== undefined) {
    if (patch.companyId === null) {
      data.companyId = null;
    } else {
      const name = await companyName(patch.companyId);
      if (name === undefined) return { ok: false, missing: 'company' };
      data.companyId = patch.companyId;
      data.manufacturer = name;
    }
  }
  await prisma.catalogMedicine.update({ where: { id }, data });
  return { ok: true, data: await getMedicine(id) };
}

/** Activate, move to draft, or postpone. A postponed date is kept only while the medicine is POSTPONED. */
export async function setMedicineStatus(id: string, patch: StatusPatch) {
  const exists = await prisma.catalogMedicine.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return null;
  await prisma.catalogMedicine.update({
    where: { id },
    data: {
      reviewStatus: patch.reviewStatus,
      postponedUntil: patch.reviewStatus === 'POSTPONED' && patch.postponedUntil ? new Date(patch.postponedUntil) : null,
      reviewNote: patch.reviewNote ?? null,
    },
  });
  return getMedicine(id);
}

function genericWhere(f: GenericListQuery): Prisma.CatalogMedicineGenericWhereInput {
  const and: Prisma.CatalogMedicineGenericWhereInput[] = [];
  if (f.q) for (const t of f.q.split(/\s+/).filter(Boolean).slice(0, 5)) and.push({ name: { contains: t, mode: 'insensitive' } });
  if (f.refStatus) and.push({ refStatus: f.refStatus });
  if (f.usage === 'used') and.push({ medicines: { some: { isActive: true } } });
  if (f.usage === 'unused') and.push({ medicines: { none: { isActive: true } } });
  if (f.kind === 'combo') and.push({ name: { contains: '+' } });
  if (f.kind === 'single') and.push({ NOT: { name: { contains: '+' } } });
  if (f.clinical === 'set') {
    and.push({ OR: [{ withdrawalMilkDays: { not: null } }, { withdrawalMeatDays: { not: null } }, { prescriptionRequired: { not: null } }, { doctorNotes: { not: null } }] });
  }
  if (f.clinical === 'unset') and.push({ withdrawalMilkDays: null, withdrawalMeatDays: null, prescriptionRequired: null, doctorNotes: null });
  if (f.origin) and.push({ medicines: { some: { isActive: true, originTag: f.origin } } });
  return and.length ? { AND: and } : {};
}

export async function listGenerics(f: GenericListQuery) {
  const pageSize = f.pageSize ?? f.limit;
  const dir = f.dir ?? (f.sort === 'name' ? 'asc' : 'desc');
  const orderBy: Prisma.CatalogMedicineGenericOrderByWithRelationInput[] =
    f.sort === 'brands' ? [{ medicines: { _count: dir } }, { name: 'asc' }] : f.sort === 'updated' ? [{ updatedAt: dir }, { name: 'asc' }] : [{ name: dir }];
  const where = genericWhere(f);
  const [total, rows] = await Promise.all([
    prisma.catalogMedicineGeneric.count({ where }),
    prisma.catalogMedicineGeneric.findMany({
      where,
      orderBy,
      skip: (f.page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        code: true,
        name: true,
        refStatus: true,
        withdrawalMilkDays: true,
        withdrawalMeatDays: true,
        prescriptionRequired: true,
        doctorNotes: true,
        updatedAt: true,
        _count: { select: { medicines: { where: { isActive: true } } } },
      },
    }),
  ]);
  return { items: rows.map(({ _count, ...g }) => ({ ...g, brandCount: _count.medicines })), total, page: f.page, pageSize };
}

export async function getGenericStats() {
  const [total, used, combo, refs, clinical, vetUsed] = await Promise.all([
    prisma.catalogMedicineGeneric.count(),
    prisma.catalogMedicineGeneric.count({ where: { medicines: { some: { isActive: true } } } }),
    prisma.catalogMedicineGeneric.count({ where: { name: { contains: '+' } } }),
    prisma.catalogMedicineGeneric.groupBy({ by: ['refStatus'], _count: { _all: true } }),
    prisma.catalogMedicineGeneric.count({
      where: { OR: [{ withdrawalMilkDays: { not: null } }, { withdrawalMeatDays: { not: null } }, { prescriptionRequired: { not: null } }, { doctorNotes: { not: null } }] },
    }),
    prisma.catalogMedicineGeneric.count({ where: { medicines: { some: { isActive: true, originTag: 'VET_SOURCE' } } } }),
  ]);
  return {
    total,
    used,
    unused: total - used,
    combo,
    single: total - combo,
    withClinical: clinical,
    vetUsed,
    refStatuses: refs.map((r) => ({ value: r.refStatus, count: r._count._all })).sort((a, b) => b.count - a.count),
  };
}

export async function getGeneric(id: string) {
  const g = await prisma.catalogMedicineGeneric.findUnique({
    where: { id },
    select: {
      id: true,
      code: true,
      name: true,
      refStatus: true,
      refSource: true,
      refFetchedAt: true,
      withdrawalMilkDays: true,
      withdrawalMeatDays: true,
      prescriptionRequired: true,
      doctorNotes: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  if (!g) return null;
  const where = { genericId: id, isActive: true };
  const [total, medicines] = await Promise.all([
    prisma.catalogMedicine.count({ where }),
    prisma.catalogMedicine.findMany({
      where,
      orderBy: [{ brandName: 'asc' }],
      take: 100,
      select: {
        id: true,
        brandName: true,
        displayName: true,
        dosageForm: true,
        productType: true,
        categoryCode: true,
        originTag: true,
        reviewStatus: true,
        company: { select: { id: true, name: true } },
      },
    }),
  ]);
  return { ...g, medicineCount: total, medicines };
}

export async function createGeneric(input: GenericCreate) {
  const clash = await prisma.catalogMedicineGeneric.findFirst({ where: { name: { equals: input.name, mode: 'insensitive' } }, select: { id: true } });
  if (clash) throw new DuplicateGenericError('A generic with this name already exists');
  return prisma.catalogMedicineGeneric.create({
    data: {
      code: newCode('GEN'),
      name: input.name,
      withdrawalMilkDays: input.withdrawalMilkDays ?? null,
      withdrawalMeatDays: input.withdrawalMeatDays ?? null,
      prescriptionRequired: input.prescriptionRequired ?? null,
      doctorNotes: input.doctorNotes ?? null,
    },
    select: { id: true, code: true, name: true, refStatus: true },
  });
}

function companyWhere(f: CompanyListQuery): Prisma.CatalogMedicineCompanyWhereInput {
  const and: Prisma.CatalogMedicineCompanyWhereInput[] = [];
  if (f.q) {
    for (const t of f.q.split(/\s+/).filter(Boolean).slice(0, 5)) {
      and.push({ OR: [{ name: { contains: t, mode: 'insensitive' } }, { country: { contains: t, mode: 'insensitive' } }, { contact: { contains: t, mode: 'insensitive' } }] });
    }
  }
  if (f.status) and.push({ isActive: f.status === 'active' });
  if (f.country) and.push({ country: f.country === '-' ? null : { equals: f.country, mode: 'insensitive' } });
  if (f.usage === 'with') and.push({ medicines: { some: { isActive: true } } });
  if (f.usage === 'without') and.push({ medicines: { none: { isActive: true } } });
  return and.length ? { AND: and } : {};
}

export async function listCompanies(f: CompanyListQuery) {
  const pageSize = f.pageSize ?? f.limit;
  const dir = f.dir ?? (f.sort === 'name' || f.sort === 'country' ? 'asc' : 'desc');
  const orderBy: Prisma.CatalogMedicineCompanyOrderByWithRelationInput[] =
    f.sort === 'medicines'
      ? [{ medicines: { _count: dir } }, { name: 'asc' }]
      : f.sort === 'updated'
        ? [{ updatedAt: dir }, { name: 'asc' }]
        : f.sort === 'country'
          ? [{ country: { sort: dir, nulls: 'last' } }, { name: 'asc' }]
          : [{ name: dir }];
  const where = companyWhere(f);
  const [total, rows] = await Promise.all([
    prisma.catalogMedicineCompany.count({ where }),
    prisma.catalogMedicineCompany.findMany({
      where,
      orderBy,
      skip: (f.page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        code: true,
        name: true,
        country: true,
        contact: true,
        notes: true,
        isActive: true,
        updatedAt: true,
        _count: { select: { medicines: { where: { isActive: true } } } },
      },
    }),
  ]);
  return { items: rows.map(({ _count, ...c }) => ({ ...c, medicineCount: _count.medicines })), total, page: f.page, pageSize };
}

export async function getCompanyStats() {
  const [total, active, withMedicines, countries] = await Promise.all([
    prisma.catalogMedicineCompany.count(),
    prisma.catalogMedicineCompany.count({ where: { isActive: true } }),
    prisma.catalogMedicineCompany.count({ where: { medicines: { some: { isActive: true } } } }),
    prisma.catalogMedicineCompany.groupBy({ by: ['country'], _count: { _all: true } }),
  ]);
  return {
    total,
    active,
    inactive: total - active,
    withMedicines,
    withoutMedicines: total - withMedicines,
    countries: countries
      .map((c) => ({ value: c.country ?? '-', count: c._count._all }))
      .sort((a, b) => b.count - a.count),
  };
}

export async function getCompany(id: string) {
  const c = await prisma.catalogMedicineCompany.findUnique({
    where: { id },
    select: { id: true, code: true, name: true, country: true, contact: true, notes: true, isActive: true, createdAt: true, updatedAt: true },
  });
  if (!c) return null;
  const where = { companyId: id, isActive: true };
  const [total, byType, byCategory, medicines] = await Promise.all([
    prisma.catalogMedicine.count({ where }),
    prisma.catalogMedicine.groupBy({ by: ['productType'], where, _count: { _all: true } }),
    prisma.catalogMedicine.groupBy({ by: ['categoryCode'], where, _count: { _all: true } }),
    prisma.catalogMedicine.findMany({
      where,
      orderBy: [{ brandName: 'asc' }],
      take: 100,
      select: {
        id: true,
        brandName: true,
        displayName: true,
        dosageForm: true,
        productType: true,
        categoryCode: true,
        reviewStatus: true,
        generic: { select: { id: true, name: true } },
      },
    }),
  ]);
  const pick = (rows: Array<{ _count: { _all: number } } & Record<string, unknown>>, key: string) =>
    rows
      .filter((r) => r[key])
      .map((r) => ({ value: r[key] as string, count: r._count._all }))
      .sort((a, b) => b.count - a.count);
  return {
    ...c,
    medicineCount: total,
    byType: pick(byType, 'productType'),
    byCategory: pick(byCategory, 'categoryCode').slice(0, 12),
    medicines,
  };
}

export async function bulkCompanies(input: CompanyBulk) {
  const r = await prisma.catalogMedicineCompany.updateMany({ where: { id: { in: input.ids } }, data: { isActive: input.action === 'activate' } });
  return { updated: r.count };
}

export async function createCompany(input: CompanyCreate) {
  return prisma.catalogMedicineCompany.create({
    data: {
      code: newCode('CMP'),
      name: input.name,
      country: input.country ?? null,
      contact: input.contact ?? null,
      notes: input.notes ?? null,
      isActive: input.isActive ?? true,
    },
    select: { id: true, code: true, name: true, isActive: true },
  });
}

export async function updateCompany(id: string, patch: CompanyPatch) {
  const exists = await prisma.catalogMedicineCompany.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return null;
  const data: Prisma.CatalogMedicineCompanyUncheckedUpdateInput = {};
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.country !== undefined) data.country = patch.country;
  if (patch.contact !== undefined) data.contact = patch.contact;
  if (patch.notes !== undefined) data.notes = patch.notes;
  if (patch.isActive !== undefined) data.isActive = patch.isActive;
  const updated = await prisma.catalogMedicineCompany.update({
    where: { id },
    data,
    select: { id: true, code: true, name: true, country: true, contact: true, notes: true, isActive: true },
  });
  // A renamed company keeps the free-text manufacturer of its medicines in step.
  if (patch.name !== undefined) {
    await prisma.catalogMedicine.updateMany({ where: { companyId: id }, data: { manufacturer: patch.name } });
  }
  return updated;
}

export async function getFacets() {
  const [origins, categories, forms, refs, reviews, total] = await Promise.all([
    prisma.catalogMedicine.groupBy({ by: ['originTag'], where: { isActive: true }, _count: { _all: true } }),
    prisma.catalogMedicine.groupBy({ by: ['categoryCode'], where: { isActive: true }, _count: { _all: true } }),
    prisma.catalogMedicine.groupBy({ by: ['dosageForm'], where: { isActive: true }, _count: { _all: true } }),
    prisma.catalogMedicineGeneric.groupBy({ by: ['refStatus'], _count: { _all: true } }),
    prisma.catalogMedicine.groupBy({ by: ['reviewStatus'], where: { isActive: true }, _count: { _all: true } }),
    prisma.catalogMedicine.count({ where: { isActive: true } }),
  ]);
  const pick = <K extends string>(rows: Array<Record<K, string | null> & { _count: { _all: number } }>, key: K) =>
    rows
      .filter((r) => r[key])
      .map((r) => ({ value: r[key] as string, count: r._count._all }))
      .sort((a, b) => b.count - a.count);
  return {
    total,
    origins: pick(origins, 'originTag'),
    categories: pick(categories, 'categoryCode'),
    dosageForms: pick(forms, 'dosageForm').slice(0, 30),
    refStatuses: pick(refs, 'refStatus'),
    reviewStatuses: pick(reviews, 'reviewStatus'),
  };
}
