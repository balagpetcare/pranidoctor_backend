/**
 * Prisma-backed storage for the LP feed-formulation engine: the `FeedStore` the use-case layer reads from,
 * plus the admin (requirement sets, main prices, proposals) and farmer (plans) repositories.
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import {
  mergeQurbaniConfig,
  validateCoefficients,
  validateQurbaniConfig,
  type QurbaniConfig,
  type FeedIngredientRecord,
  type MainPrice,
  type RequirementCoefficients,
} from '../core/index.js';

import type { FeedStore, RationPlanDraft } from './feed-formulation.service.js';
import { canMoveSet, checkPriceProposal, isEngineUsableIngredient, pickRegionalPrices, type RequirementSetStatus } from './feed-workflow.rules.js';

export type RepoResult<T> = { ok: true; data: T } | { ok: false; httpStatus: number; code: string; message: string };
const fail = (httpStatus: number, code: string, message: string): RepoResult<never> => ({ ok: false, httpStatus, code, message });

const num = (v: Prisma.Decimal | number | null | undefined): number => (v === null || v === undefined ? Number.NaN : Number(v));

// ---------- engine store ----------

export function createPrismaFeedStore(): FeedStore {
  const prisma = getPrisma();
  return {
    async getActiveCoefficients() {
      const row = await prisma.feedRequirementSet.findFirst({ where: { status: 'ACTIVE' }, select: { coefficients: true } });
      return row ? (row.coefficients as unknown as RequirementCoefficients) : null;
    },
    async listIngredientRecords(): Promise<FeedIngredientRecord[]> {
      const rows = await prisma.vkFeedIngredient.findMany({ where: { version: { status: 'PUBLISHED' } } });
      return rows.filter((r) => isEngineUsableIngredient(r.sourceAttributionsJson)).map((r) => ({
        ingredientCode: r.ingredientCode,
        localNamesBn: r.localNamesBn,
        localNamesEn: r.localNamesEn,
        nameBn: r.localNamesBn[0] ?? r.ingredientCode,
        nameEn: r.localNamesEn[0] ?? null,
        dmPercent: Number(r.dmPercent),
        cpPercent: r.cpPercent === null ? null : Number(r.cpPercent),
        tdnPercent: r.tdnPercent === null ? null : Number(r.tdnPercent),
        ndfPercent: r.ndfPercent === null ? null : Number(r.ndfPercent),
        caPercent: r.caPercent === null ? null : Number(r.caPercent),
        pPercent: r.pPercent === null ? null : Number(r.pPercent),
        meValueMjPerKg: r.meValueMjPerKg === null ? null : Number(r.meValueMjPerKg),
        // The catalogue average is deliberately NOT passed: only approved main / farmer prices are used.
        avgPriceBdtPerKg: null,
        speciesRestrictions: r.speciesRestrictions,
        maxInclusionJson: r.maxInclusionJson,
      }));
    },
    async listMainPrices(regionKey = ''): Promise<MainPrice[]> {
      const rows = await prisma.feedPriceMain.findMany({ where: { regionKey: { in: ['', regionKey] } } });
      return pickRegionalPrices(rows, regionKey).map((r) => ({
        code: r.ingredientCode,
        priceTkPerKg: num(r.priceBdtPerKg),
        confirmedAt: r.confirmedAt.toISOString(),
        approved: true,
      }));
    },
  };
}

// ---------- admin: requirement sets ----------

const setView = (s: {
  id: string; versionNo: number; status: string; coefficients: Prisma.JsonValue; sourceNote: string | null;
  authorUserId: string | null; reviewerUserId: string | null; reviewedAt: Date | null; activatedAt: Date | null; createdAt: Date;
}) => ({
  id: s.id,
  versionNo: s.versionNo,
  status: s.status as RequirementSetStatus,
  coefficients: s.coefficients,
  sourceNote: s.sourceNote,
  authorUserId: s.authorUserId,
  reviewerUserId: s.reviewerUserId,
  reviewedAt: s.reviewedAt?.toISOString() ?? null,
  activatedAt: s.activatedAt?.toISOString() ?? null,
  createdAt: s.createdAt.toISOString(),
});

export async function listRequirementSets() {
  const rows = await getPrisma().feedRequirementSet.findMany({ orderBy: { versionNo: 'desc' }, take: 50 });
  return rows.map(setView);
}

export async function getRequirementSet(id: string): Promise<RepoResult<ReturnType<typeof setView>>> {
  const row = await getPrisma().feedRequirementSet.findUnique({ where: { id } });
  return row ? { ok: true, data: setView(row) } : fail(404, 'NOT_FOUND', 'সহগ-সেট পাওয়া যায়নি।');
}

export async function createRequirementSet(
  authorUserId: string,
  coefficients: RequirementCoefficients,
  sourceNote?: string,
): Promise<RepoResult<ReturnType<typeof setView>>> {
  const problems = validateCoefficients(coefficients);
  if (problems.length > 0) return fail(422, 'INVALID_COEFFICIENTS', problems.join('; '));
  const prisma = getPrisma();
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('feed_requirement_set_version'))`;
    const last = await tx.feedRequirementSet.aggregate({ _max: { versionNo: true } });
    return tx.feedRequirementSet.create({
      data: {
        versionNo: (last._max.versionNo ?? 0) + 1,
        coefficients: coefficients as unknown as Prisma.InputJsonValue,
        sourceNote: sourceNote?.trim() || null,
        authorUserId,
      },
    });
  });
  return { ok: true, data: setView(row) };
}

/** Edit a DRAFT in place (only drafts are editable). */
export async function updateDraftSet(id: string, coefficients: RequirementCoefficients, sourceNote?: string): Promise<RepoResult<ReturnType<typeof setView>>> {
  const problems = validateCoefficients(coefficients);
  if (problems.length > 0) return fail(422, 'INVALID_COEFFICIENTS', problems.join('; '));
  const prisma = getPrisma();
  const cur = await prisma.feedRequirementSet.findUnique({ where: { id }, select: { status: true } });
  if (!cur) return fail(404, 'NOT_FOUND', 'সহগ-সেট পাওয়া যায়নি।');
  if (cur.status !== 'DRAFT') return fail(409, 'NOT_DRAFT', 'শুধু ড্রাফট সেট সম্পাদনা করা যায়।');
  const row = await prisma.feedRequirementSet.update({
    where: { id },
    data: { coefficients: coefficients as unknown as Prisma.InputJsonValue, ...(sourceNote !== undefined ? { sourceNote: sourceNote.trim() || null } : {}) },
  });
  return { ok: true, data: setView(row) };
}

export async function moveRequirementSet(id: string, to: RequirementSetStatus, adminUserId: string): Promise<RepoResult<ReturnType<typeof setView>>> {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const cur = await tx.feedRequirementSet.findUnique({ where: { id } });
    if (!cur) return fail(404, 'NOT_FOUND', 'সহগ-সেট পাওয়া যায়নি।');
    const from = cur.status as RequirementSetStatus;
    if (!canMoveSet(from, to)) return fail(409, 'BAD_TRANSITION', `${from} থেকে ${to}-এ যাওয়া যায় না।`);
    if (to === 'ACTIVE') {
      const problems = validateCoefficients(cur.coefficients as unknown as RequirementCoefficients);
      if (problems.length > 0) return fail(422, 'INVALID_COEFFICIENTS', problems.join('; '));
      await tx.feedRequirementSet.updateMany({ where: { status: 'ACTIVE' }, data: { status: 'SUPERSEDED' } });
    }
    const now = new Date();
    const row = await tx.feedRequirementSet.update({
      where: { id },
      data: {
        status: to,
        ...(to === 'IN_REVIEW' || to === 'ACTIVE' ? { reviewerUserId: adminUserId, reviewedAt: now } : {}),
        ...(to === 'ACTIVE' ? { activatedAt: now } : {}),
      },
    });
    return { ok: true as const, data: setView(row) };
  });
}

// ---------- prices ----------

const mainView = (r: { ingredientCode: string; regionKey: string; priceBdtPerKg: Prisma.Decimal; confirmedAt: Date }) => ({
  ingredientCode: r.ingredientCode,
  regionKey: r.regionKey,
  priceBdtPerKg: num(r.priceBdtPerKg),
  confirmedAt: r.confirmedAt.toISOString(),
});

export async function listMainPriceRows(regionKey?: string) {
  const rows = await getPrisma().feedPriceMain.findMany({
    ...(regionKey !== undefined ? { where: { regionKey } } : {}),
    orderBy: [{ ingredientCode: 'asc' }, { regionKey: 'asc' }],
    take: 500,
  });
  return rows.map(mainView);
}

/** Admin sets/changes a main price directly (always audited). */
export async function setMainPrice(adminUserId: string, ingredientCode: string, regionKey: string, price: number) {
  const bad = checkPriceProposal(price, null);
  if (bad) return fail(422, 'INVALID_PRICE', bad);
  const prisma = getPrisma();
  const row = await prisma.$transaction(async (tx) => {
    const old = await tx.feedPriceMain.findUnique({ where: { ingredientCode_regionKey: { ingredientCode, regionKey } } });
    const saved = await tx.feedPriceMain.upsert({
      where: { ingredientCode_regionKey: { ingredientCode, regionKey } },
      create: { ingredientCode, regionKey, priceBdtPerKg: price, updatedByUserId: adminUserId },
      update: { priceBdtPerKg: price, confirmedAt: new Date(), updatedByUserId: adminUserId },
    });
    await tx.feedPriceAudit.create({
      data: {
        ingredientCode,
        regionKey,
        oldPriceBdtPerKg: old ? old.priceBdtPerKg : null,
        newPriceBdtPerKg: price,
        source: 'ADMIN_DIRECT',
        changedByUserId: adminUserId,
      },
    });
    return saved;
  });
  return { ok: true as const, data: mainView(row) };
}

/** Farmer / vendor proposes a change. The main table is NOT touched. */
export async function proposePrice(
  proposerUserId: string,
  proposerKind: 'FARMER' | 'VENDOR',
  ingredientCode: string,
  regionKey: string,
  price: number,
  note?: string,
) {
  const prisma = getPrisma();
  const current = await prisma.feedPriceMain.findUnique({ where: { ingredientCode_regionKey: { ingredientCode, regionKey } } });
  const bad = checkPriceProposal(price, current ? num(current.priceBdtPerKg) : null);
  if (bad) return fail(422, 'INVALID_PRICE', bad);
  const dup = await prisma.feedPriceChangeRequest.findFirst({
    where: { proposerUserId, ingredientCode, regionKey, status: 'PENDING' },
    select: { id: true },
  });
  if (dup) return fail(409, 'ALREADY_PENDING', 'এই উপাদানের জন্য আপনার একটি প্রস্তাব ইতিমধ্যে অনুমোদনের অপেক্ষায় আছে।');
  const row = await prisma.feedPriceChangeRequest.create({
    data: { ingredientCode, regionKey, proposerKind, proposerUserId, proposedPriceBdtPerKg: price, note: note?.trim() || null },
  });
  return { ok: true as const, data: { id: row.id, status: row.status } };
}

const reqView = (r: {
  id: string; ingredientCode: string; regionKey: string; proposerKind: string; proposerUserId: string;
  proposedPriceBdtPerKg: Prisma.Decimal; note: string | null; status: string; reviewNote: string | null; createdAt: Date; reviewedAt: Date | null;
}) => ({
  id: r.id,
  ingredientCode: r.ingredientCode,
  regionKey: r.regionKey,
  proposerKind: r.proposerKind,
  proposerUserId: r.proposerUserId,
  proposedPriceBdtPerKg: num(r.proposedPriceBdtPerKg),
  note: r.note,
  status: r.status,
  reviewNote: r.reviewNote,
  createdAt: r.createdAt.toISOString(),
  reviewedAt: r.reviewedAt?.toISOString() ?? null,
});

export async function listPriceRequests(status: 'PENDING' | 'APPROVED' | 'REJECTED' = 'PENDING') {
  const rows = await getPrisma().feedPriceChangeRequest.findMany({ where: { status }, orderBy: { createdAt: 'asc' }, take: 200 });
  return rows.map(reqView);
}

export async function listMyPriceRequests(proposerUserId: string) {
  const rows = await getPrisma().feedPriceChangeRequest.findMany({ where: { proposerUserId }, orderBy: { createdAt: 'desc' }, take: 50 });
  return rows.map(reqView);
}

/** Admin approves (writes the main table + audit, every time) or rejects. */
export async function decidePriceRequest(adminUserId: string, id: string, approve: boolean, reviewNote?: string) {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const req = await tx.feedPriceChangeRequest.findUnique({ where: { id } });
    if (!req) return fail(404, 'NOT_FOUND', 'প্রস্তাব পাওয়া যায়নি।');
    if (req.status !== 'PENDING') return fail(409, 'ALREADY_DECIDED', 'এই প্রস্তাবে সিদ্ধান্ত নেওয়া হয়ে গেছে।');
    if (approve) {
      const old = await tx.feedPriceMain.findUnique({
        where: { ingredientCode_regionKey: { ingredientCode: req.ingredientCode, regionKey: req.regionKey } },
      });
      await tx.feedPriceMain.upsert({
        where: { ingredientCode_regionKey: { ingredientCode: req.ingredientCode, regionKey: req.regionKey } },
        create: { ingredientCode: req.ingredientCode, regionKey: req.regionKey, priceBdtPerKg: req.proposedPriceBdtPerKg, updatedByUserId: adminUserId },
        update: { priceBdtPerKg: req.proposedPriceBdtPerKg, confirmedAt: new Date(), updatedByUserId: adminUserId },
      });
      await tx.feedPriceAudit.create({
        data: {
          ingredientCode: req.ingredientCode,
          regionKey: req.regionKey,
          oldPriceBdtPerKg: old ? old.priceBdtPerKg : null,
          newPriceBdtPerKg: req.proposedPriceBdtPerKg,
          source: 'APPROVED_REQUEST',
          requestId: req.id,
          changedByUserId: adminUserId,
        },
      });
    }
    const row = await tx.feedPriceChangeRequest.update({
      where: { id },
      data: { status: approve ? 'APPROVED' : 'REJECTED', reviewedByUserId: adminUserId, reviewedAt: new Date(), reviewNote: reviewNote?.trim() || null },
    });
    return { ok: true as const, data: reqView(row) };
  });
}

// ---------- plans ----------

const planView = (p: {
  id: string; animalId: string | null; selectedTier: string; recommendedTier: string | null; costBdtPerDay: Prisma.Decimal;
  ration: Prisma.JsonValue; requirement: Prisma.JsonValue; input: Prisma.JsonValue; validFrom: Date; status: string; requirementSetId: string;
}) => ({
  id: p.id,
  livestockId: p.animalId,
  selectedTier: p.selectedTier,
  recommendedTier: p.recommendedTier,
  costBdtPerDay: num(p.costBdtPerDay),
  ration: p.ration,
  requirement: p.requirement,
  input: p.input,
  validFrom: p.validFrom.toISOString(),
  status: p.status,
});

/** Saves the farmer's chosen ration as the active plan for that animal; the previous active plan is superseded. */
export async function saveActivePlan(customerId: string, livestockId: string | null, draft: RationPlanDraft) {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    if (livestockId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${livestockId}))`;
      const own = await tx.animal.findFirst({ where: { id: livestockId, ownerId: customerId, deletedAt: null }, select: { id: true } });
      if (!own) return fail(404, 'LIVESTOCK_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');
      await tx.feedRationPlan.updateMany({
        where: { animalId: livestockId, status: 'ACTIVE' },
        data: { status: 'SUPERSEDED', validUntil: new Date() },
      });
    }
    const set = await tx.feedRequirementSet.findFirst({ where: { status: 'ACTIVE' }, select: { id: true } });
    if (!set) return fail(409, 'NO_ACTIVE_REQUIREMENT_SET', 'এখন কোনো অনুমোদিত পুষ্টি-চাহিদা সেট চালু নেই।');
    const row = await tx.feedRationPlan.create({
      data: {
        customerId,
        animalId: livestockId,
        requirementSetId: set.id,
        input: draft.input as unknown as Prisma.InputJsonValue,
        requirement: draft.requirement as unknown as Prisma.InputJsonValue,
        selectedTier: draft.selectedTier,
        recommendedTier: draft.recommendedTier,
        ration: draft.ration as unknown as Prisma.InputJsonValue,
        costBdtPerDay: draft.costBdtPerDay,
      },
    });
    return { ok: true as const, data: planView(row) };
  });
}

export async function getActivePlan(customerId: string, livestockId: string) {
  const row = await getPrisma().feedRationPlan.findFirst({ where: { customerId, animalId: livestockId, status: 'ACTIVE' } });
  return row ? planView(row) : null;
}

export async function listPriceAudit(ingredientCode?: string) {
  const rows = await getPrisma().feedPriceAudit.findMany({
    ...(ingredientCode ? { where: { ingredientCode } } : {}),
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return rows.map((r) => ({
    id: r.id,
    ingredientCode: r.ingredientCode,
    regionKey: r.regionKey,
    old: r.oldPriceBdtPerKg === null ? null : num(r.oldPriceBdtPerKg),
    new: num(r.newPriceBdtPerKg),
    source: r.source,
    changedByUserId: r.changedByUserId,
    createdAt: r.createdAt.toISOString(),
  }));
}

// ---------- Qurbani project settings (key/value `Setting` row; no migration needed) ----------

const QURBANI_SETTING_KEY = 'feed.qurbani.config';

export async function getQurbaniConfig(): Promise<QurbaniConfig> {
  const row = await getPrisma().setting.findUnique({ where: { key: QURBANI_SETTING_KEY } });
  return mergeQurbaniConfig((row?.valueJson ?? null) as Partial<QurbaniConfig> | null);
}

/** Saves the whole config after validation. Missing sections are filled from the stored/default config. */
export async function saveQurbaniConfig(patch: Partial<QurbaniConfig>): Promise<RepoResult<QurbaniConfig>> {
  const current = await getQurbaniConfig();
  const merged = mergeQurbaniConfig({ ...current, ...patch, packages: { ...current.packages, ...(patch.packages ?? {}) } });
  const problems = validateQurbaniConfig(merged);
  if (problems.length > 0) return fail(422, 'INVALID_CONFIG', problems.join('; '));
  const json = merged as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({
    where: { key: QURBANI_SETTING_KEY },
    create: { key: QURBANI_SETTING_KEY, valueJson: json },
    update: { valueJson: json },
  });
  return { ok: true, data: merged };
}
