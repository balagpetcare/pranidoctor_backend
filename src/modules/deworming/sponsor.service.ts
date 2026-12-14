/**
 * Brand priority lists for deworming (admin-managed, backend-only). See deworm.sponsor.rules.ts for the ranking rules.
 * Nothing here ever reaches a vet-facing or owner-facing response.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { keyFromDbDate } from '../vaccination/flock-age.rules.js';

import { describeChange, type SponsorSnapshot } from './deworm.sponsor.history.js';
import { buildCoverage, type CoverageKpi, type CoverageRow, type ReproSummary } from './deworm.sponsor.coverage.js';
import { SPECIES_FAMILY_BN, genericKeyOf, speciesFamilyOf, validateSponsorListInput, type SponsorListRow } from './deworm.sponsor.rules.js';

const toDbDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);

export async function loadSponsorListsForRanking(speciesFamily: string): Promise<SponsorListRow[]> {
  const rows = await getPrisma().dewormSponsorList.findMany({
    where: { speciesFamily, isActive: true },
    include: { entries: { select: { productId: true, rank: true, isActive: true }, orderBy: { rank: 'asc' } } },
  });
  return rows.map((l) => ({
    genericKey: l.genericKey, dosageForm: l.dosageForm, speciesFamily: l.speciesFamily, isActive: l.isActive,
    effectiveFromKey: l.effectiveFrom ? keyFromDbDate(l.effectiveFrom) : null,
    effectiveUntilKey: l.effectiveUntil ? keyFromDbDate(l.effectiveUntil) : null,
    entries: l.entries,
  }));
}

export interface SponsorEntryView {
  productId: string; rank: number; isActive: boolean;
  brandNameEn: string; brandNameBn: string; companyNameBn: string | null;
  verification: string; productActive: boolean; registrationExpired: boolean; repro: ReproSummary;
}
export interface SponsorListView {
  id: string; genericKey: string; dosageForm: string; speciesFamily: string; speciesFamilyBn: string; isActive: boolean;
  effectiveFromKey: string | null; effectiveUntilKey: string | null; noteInternal: string | null; entries: SponsorEntryView[];
}

const expired = (d: Date | null): boolean => (d ? d.getTime() < Date.now() : false);

const REPRO_SELECT = { pregnancyEarlyPolicy: true, pregnancyMidPolicy: true, pregnancyLatePolicy: true, lactationPolicy: true } as const;
const reproOf = (p: { pregnancyEarlyPolicy: string; pregnancyMidPolicy: string; pregnancyLatePolicy: string; lactationPolicy: string }): ReproSummary =>
  ({ early: p.pregnancyEarlyPolicy, mid: p.pregnancyMidPolicy, late: p.pregnancyLatePolicy, lactation: p.lactationPolicy });

export async function listSponsorLists(): Promise<SponsorListView[]> {
  const rows = await getPrisma().dewormSponsorList.findMany({
    orderBy: [{ genericKey: 'asc' }, { dosageForm: 'asc' }, { speciesFamily: 'asc' }],
    include: { entries: { orderBy: { rank: 'asc' }, include: { product: { select: { brandNameEn: true, brandNameBn: true, verification: true, isActive: true, registrationExpiry: true, company: { select: { nameBn: true } }, ...REPRO_SELECT } } } } },
  });
  return rows.map((l) => ({
    id: l.id, genericKey: l.genericKey, dosageForm: l.dosageForm, speciesFamily: l.speciesFamily,
    speciesFamilyBn: SPECIES_FAMILY_BN[l.speciesFamily] ?? l.speciesFamily, isActive: l.isActive,
    effectiveFromKey: l.effectiveFrom ? keyFromDbDate(l.effectiveFrom) : null,
    effectiveUntilKey: l.effectiveUntil ? keyFromDbDate(l.effectiveUntil) : null,
    noteInternal: l.noteInternal,
    entries: l.entries.map((e) => ({
      productId: e.productId, rank: e.rank, isActive: e.isActive, brandNameEn: e.product.brandNameEn, brandNameBn: e.product.brandNameBn,
      companyNameBn: e.product.company?.nameBn ?? null, verification: e.product.verification, productActive: e.product.isActive,
      registrationExpired: expired(e.product.registrationExpiry), repro: reproOf(e.product),
    })),
  }));
}

export interface SponsorOption { genericKey: string; dosageForm: string; genericLabel: string; productCount: number; verifiedCount: number }

/** Every (active ingredient(s), dosage form) pair present in the catalog, to pick from. */
export async function sponsorOptions(): Promise<{ options: SponsorOption[]; families: Array<{ code: string; nameBn: string }> }> {
  const products = await getPrisma().dewormProduct.findMany({ select: { genericNameEn: true, dosageForm: true, verification: true } });
  const m = new Map<string, SponsorOption>();
  for (const p of products) {
    if (!p.dosageForm) continue;
    const key = genericKeyOf(p.genericNameEn);
    if (!key) continue;
    const k = `${key}|${p.dosageForm}`;
    const cur = m.get(k) ?? { genericKey: key, dosageForm: p.dosageForm, genericLabel: p.genericNameEn, productCount: 0, verifiedCount: 0 };
    cur.productCount += 1;
    if (p.verification === 'VERIFIED') cur.verifiedCount += 1;
    m.set(k, cur);
  }
  const options = [...m.values()].sort((a, b) => a.genericKey.localeCompare(b.genericKey) || a.dosageForm.localeCompare(b.dosageForm));
  return { options, families: Object.entries(SPECIES_FAMILY_BN).map(([code, nameBn]) => ({ code, nameBn })) };
}

export interface SponsorCandidate {
  id: string; brandNameEn: string; brandNameBn: string; companyNameBn: string | null; strengthText: string | null;
  verification: string; isActive: boolean; registrationExpired: boolean; coversFamily: boolean; repro: ReproSummary;
}

/** Brands of this ingredient + form. `coversFamily` = registered for at least one group of the species family. */
export async function sponsorCandidates(genericKey: string, dosageForm: string, speciesFamily: string): Promise<SponsorCandidate[]> {
  const prisma = getPrisma();
  const [products, groups] = await Promise.all([
    prisma.dewormProduct.findMany({
      where: { dosageForm },
      select: { id: true, brandNameEn: true, brandNameBn: true, genericNameEn: true, strengthText: true, verification: true, isActive: true, registrationExpiry: true, groupCodes: true, company: { select: { nameBn: true } }, ...REPRO_SELECT },
      orderBy: { brandNameEn: 'asc' },
    }),
    prisma.vaccinationGroup.findMany({ select: { code: true, speciesCode: true } }),
  ]);
  const familyOfGroup = new Map(groups.map((g) => [g.code, speciesFamilyOf(g.speciesCode)]));
  return products
    .filter((p) => genericKeyOf(p.genericNameEn) === genericKey)
    .map((p) => ({
      id: p.id, brandNameEn: p.brandNameEn, brandNameBn: p.brandNameBn, companyNameBn: p.company?.nameBn ?? null, strengthText: p.strengthText,
      verification: p.verification, isActive: p.isActive, registrationExpired: expired(p.registrationExpiry),
      coversFamily: p.groupCodes.some((g) => familyOfGroup.get(g) === speciesFamily), repro: reproOf(p),
    }));
}

// Prisma Json inputs reject interfaces without an index signature; the snapshot is plain JSON by construction.
const toJson = (v: unknown): never => JSON.parse(JSON.stringify(v)) as never;

type ListWhere = { genericKey_dosageForm_speciesFamily: { genericKey: string; dosageForm: string; speciesFamily: string } };
async function snapshotOf(where: ListWhere): Promise<SponsorSnapshot | null> {
  const l = await getPrisma().dewormSponsorList.findUnique({
    where,
    include: { entries: { orderBy: { rank: 'asc' }, include: { product: { select: { brandNameEn: true } } } } },
  });
  if (!l) return null;
  return {
    isActive: l.isActive,
    effectiveFromKey: l.effectiveFrom ? keyFromDbDate(l.effectiveFrom) : null,
    effectiveUntilKey: l.effectiveUntil ? keyFromDbDate(l.effectiveUntil) : null,
    noteInternal: l.noteInternal,
    brands: l.entries.map((e) => ({ productId: e.productId, brandNameEn: e.product.brandNameEn })),
  };
}

export interface SaveSponsorListInput {
  genericKey: string; dosageForm: string; speciesFamily: string;
  /** Order = rank 1, 2, 3 ... */
  productIds: string[];
  isActive?: boolean;
  effectiveFromKey?: string | null; effectiveUntilKey?: string | null; noteInternal?: string | null;
}

/** Creates or replaces the list for (genericKey, dosageForm, speciesFamily) atomically. */
export async function saveSponsorList(input: SaveSponsorListInput, actorUserId: string): Promise<FlowResult<{ id: string }>> {
  const bad = validateSponsorListInput(input);
  if (bad) return fail(422, 'VALIDATION_ERROR', bad);
  const prisma = getPrisma();
  const products = await prisma.dewormProduct.findMany({ where: { id: { in: input.productIds } }, select: { id: true, genericNameEn: true, dosageForm: true, brandNameEn: true } });
  const byId = new Map(products.map((p) => [p.id, p]));
  for (const id of input.productIds) {
    const p = byId.get(id);
    if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'একটি ব্র্যান্ড পাওয়া যায়নি।');
    if (genericKeyOf(p.genericNameEn) !== input.genericKey || p.dosageForm !== input.dosageForm) {
      return fail(409, 'SPONSOR_PRODUCT_MISMATCH', `“${p.brandNameEn}” এই জেনেরিক/ফর্মের নয় — তালিকায় শুধু একই ওষুধ ও ফর্মের ব্র্যান্ড দেওয়া যায়।`);
    }
  }
  const data = {
    isActive: input.isActive ?? true,
    effectiveFrom: input.effectiveFromKey ? toDbDate(input.effectiveFromKey) : null,
    effectiveUntil: input.effectiveUntilKey ? toDbDate(input.effectiveUntilKey) : null,
    noteInternal: input.noteInternal?.trim() ? input.noteInternal.trim() : null,
    updatedByUserId: actorUserId,
  };
  const where = { genericKey_dosageForm_speciesFamily: { genericKey: input.genericKey, dosageForm: input.dosageForm, speciesFamily: input.speciesFamily } };
  const before = await snapshotOf(where);
  const after: SponsorSnapshot = {
    isActive: data.isActive, effectiveFromKey: input.effectiveFromKey ?? null, effectiveUntilKey: input.effectiveUntilKey ?? null, noteInternal: data.noteInternal,
    brands: input.productIds.map((pid) => ({ productId: pid, brandNameEn: byId.get(pid)?.brandNameEn ?? pid })),
  };
  const id = await prisma.$transaction(async (tx) => {
    const list = await tx.dewormSponsorList.upsert({
      where,
      create: { genericKey: input.genericKey, dosageForm: input.dosageForm, speciesFamily: input.speciesFamily, ...data },
      update: data,
      select: { id: true },
    });
    await tx.dewormSponsorEntry.deleteMany({ where: { listId: list.id } });
    await tx.dewormSponsorEntry.createMany({ data: input.productIds.map((productId, i) => ({ listId: list.id, productId, rank: i + 1 })) });
    if (describeChange(before, after).length > 0) {
      await tx.dewormSponsorEvent.create({ data: { genericKey: input.genericKey, dosageForm: input.dosageForm, speciesFamily: input.speciesFamily, action: 'SAVE', actorUserId, ...(before ? { beforeJson: toJson(before) } : {}), afterJson: toJson(after) } });
    }
    return list.id;
  });
  return ok({ id });
}

export async function deleteSponsorList(id: string, actorUserId: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const row = await prisma.dewormSponsorList.findUnique({ where: { id }, select: { genericKey: true, dosageForm: true, speciesFamily: true } });
  if (!row) return fail(404, 'NOT_FOUND', 'তালিকা পাওয়া যায়নি।');
  const before = await snapshotOf({ genericKey_dosageForm_speciesFamily: row });
  await prisma.$transaction(async (tx) => {
    await tx.dewormSponsorList.delete({ where: { id } });
    await tx.dewormSponsorEvent.create({ data: { ...row, action: 'DELETE', actorUserId, ...(before ? { beforeJson: toJson(before) } : {}) } });
  });
  return ok({ deleted: true });
}

export interface SponsorCoverage {
  speciesFamily: string; speciesFamilyBn: string; rows: CoverageRow[]; kpi: CoverageKpi;
  /** rows + KPI for every family, so the tabs can show "7/12" counts */
  tabs: Array<{ code: string; nameBn: string; total: number; ready: number }>;
}

/** Coverage matrix for one species family (plus counts for all family tabs). */
export async function sponsorCoverage(speciesFamily: string): Promise<SponsorCoverage> {
  const prisma = getPrisma();
  const [products, groups, lists] = await Promise.all([
    prisma.dewormProduct.findMany({
      select: { id: true, brandNameEn: true, brandNameBn: true, genericNameEn: true, dosageForm: true, strengthText: true, verification: true, isActive: true, registrationExpiry: true, groupCodes: true, company: { select: { nameBn: true } }, ...REPRO_SELECT },
    }),
    prisma.vaccinationGroup.findMany({ select: { code: true, speciesCode: true } }),
    prisma.dewormSponsorList.findMany({ include: { entries: { select: { productId: true, rank: true, isActive: true }, orderBy: { rank: 'asc' } } } }),
  ]);
  const familyOfGroup = new Map(groups.map((g) => [g.code, speciesFamilyOf(g.speciesCode)]));
  const todayKey = new Date().toISOString().slice(0, 10);
  const listRows = lists.map((l) => ({
    id: l.id, genericKey: l.genericKey, dosageForm: l.dosageForm, speciesFamily: l.speciesFamily, isActive: l.isActive,
    effectiveFromKey: l.effectiveFrom ? keyFromDbDate(l.effectiveFrom) : null,
    effectiveUntilKey: l.effectiveUntil ? keyFromDbDate(l.effectiveUntil) : null,
    noteInternal: l.noteInternal, entries: l.entries,
  }));
  const forFamily = (family: string) => products.map((p) => ({
    id: p.id, brandNameEn: p.brandNameEn, brandNameBn: p.brandNameBn, companyNameBn: p.company?.nameBn ?? null, strengthText: p.strengthText,
    genericNameEn: p.genericNameEn, dosageForm: p.dosageForm, verification: p.verification, isActive: p.isActive,
    registrationExpired: expired(p.registrationExpiry), coversFamily: p.groupCodes.some((g) => familyOfGroup.get(g) === family), repro: reproOf(p),
  }));
  const cur = buildCoverage({ products: forFamily(speciesFamily), lists: listRows, speciesFamily, todayKey });
  const tabs = Object.entries(SPECIES_FAMILY_BN).map(([code, nameBn]) => {
    const k = code === speciesFamily ? cur.kpi : buildCoverage({ products: forFamily(code), lists: listRows, speciesFamily: code, todayKey }).kpi;
    return { code, nameBn, total: k.total, ready: k.ready };
  });
  return { speciesFamily, speciesFamilyBn: SPECIES_FAMILY_BN[speciesFamily] ?? speciesFamily, rows: cur.rows, kpi: cur.kpi, tabs };
}

export interface SponsorHistoryItem { id: string; action: string; createdAt: string; actor: string | null; changes: string[] }

/** Newest-first change log for one list. */
export async function sponsorHistory(genericKey: string, dosageForm: string, speciesFamily: string): Promise<SponsorHistoryItem[]> {
  const prisma = getPrisma();
  const rows = await prisma.dewormSponsorEvent.findMany({ where: { genericKey, dosageForm, speciesFamily }, orderBy: { createdAt: 'desc' }, take: 50 });
  const ids = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } }) : [];
  const email = new Map(users.map((u) => [u.id, u.email]));
  return rows.map((r) => {
    const b = r.beforeJson as unknown as SponsorSnapshot | null;
    const a = r.afterJson as unknown as SponsorSnapshot | null;
    return { id: r.id, action: r.action, createdAt: r.createdAt.toISOString(), actor: r.actorUserId ? (email.get(r.actorUserId) ?? r.actorUserId) : null, changes: describeChange(b, a) };
  });
}

export interface CopyResult { copied: number; skippedExisting: number; skippedNoBrands: number; droppedBrands: number }

/**
 * Copies every list of `fromFamily` that the target family does not have yet. Brands not registered for the target family
 * are dropped from the copy (a list left with no brands is skipped). `dryRun` only counts.
 */
export async function copySponsorLists(fromFamily: string, toFamily: string, actorUserId: string, dryRun: boolean): Promise<FlowResult<CopyResult>> {
  if (fromFamily === toFamily) return fail(422, 'VALIDATION_ERROR', 'উৎস ও গন্তব্য প্রজাতি এক হতে পারে না।');
  const prisma = getPrisma();
  const [lists, existing, products, groups] = await Promise.all([
    prisma.dewormSponsorList.findMany({ where: { speciesFamily: fromFamily }, include: { entries: { orderBy: { rank: 'asc' } } } }),
    prisma.dewormSponsorList.findMany({ where: { speciesFamily: toFamily }, select: { genericKey: true, dosageForm: true } }),
    prisma.dewormProduct.findMany({ select: { id: true, brandNameEn: true, groupCodes: true } }),
    prisma.vaccinationGroup.findMany({ select: { code: true, speciesCode: true } }),
  ]);
  const familyOfGroup = new Map(groups.map((g) => [g.code, speciesFamilyOf(g.speciesCode)]));
  const coversTarget = new Map(products.map((p) => [p.id, p.groupCodes.some((g) => familyOfGroup.get(g) === toFamily)]));
  const nameOf = new Map(products.map((p) => [p.id, p.brandNameEn]));
  const have = new Set(existing.map((e) => `${e.genericKey}|${e.dosageForm}`));
  const res: CopyResult = { copied: 0, skippedExisting: 0, skippedNoBrands: 0, droppedBrands: 0 };
  for (const l of lists) {
    if (have.has(`${l.genericKey}|${l.dosageForm}`)) { res.skippedExisting += 1; continue; }
    const keep = l.entries.filter((e) => coversTarget.get(e.productId) === true);
    res.droppedBrands += l.entries.length - keep.length;
    if (keep.length === 0) { res.skippedNoBrands += 1; continue; }
    res.copied += 1;
    if (dryRun) continue;
    const after: SponsorSnapshot = {
      isActive: l.isActive, effectiveFromKey: l.effectiveFrom ? keyFromDbDate(l.effectiveFrom) : null, effectiveUntilKey: l.effectiveUntil ? keyFromDbDate(l.effectiveUntil) : null,
      noteInternal: l.noteInternal, brands: keep.map((e) => ({ productId: e.productId, brandNameEn: nameOf.get(e.productId) ?? e.productId })),
    };
    await prisma.$transaction(async (tx) => {
      const created = await tx.dewormSponsorList.create({
        data: { genericKey: l.genericKey, dosageForm: l.dosageForm, speciesFamily: toFamily, isActive: l.isActive, effectiveFrom: l.effectiveFrom, effectiveUntil: l.effectiveUntil, noteInternal: l.noteInternal, updatedByUserId: actorUserId },
        select: { id: true },
      });
      await tx.dewormSponsorEntry.createMany({ data: keep.map((e, i) => ({ listId: created.id, productId: e.productId, rank: i + 1 })) });
      await tx.dewormSponsorEvent.create({ data: { genericKey: l.genericKey, dosageForm: l.dosageForm, speciesFamily: toFamily, action: 'COPY', actorUserId, afterJson: toJson(after) } });
    });
  }
  return ok(res);
}
