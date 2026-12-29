/**
 * Prisma-backed storage for the LP feed-formulation engine: the `FeedStore` the use-case layer reads from,
 * plus the admin (requirement sets, main prices, proposals) and farmer (plans) repositories.
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { releaseActive, releaseInfo } from '../core/oversight.js';
import { onFarmerEmergencyChange, releaseLockWithReason } from './oversight.prisma.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import {
  classifyIngredient,
  describeChange,
  mergeCatalogue,
  mergeQurbaniConfig,
  normaliseConfig,
  validateProfile,
  findDuplicateIdentity,
  validateSpec,
  type IdentityRow,
  type IngredientSpec,
  MAX_AUDIT_ENTRIES,
  validateCoefficients,
  validateQurbaniConfig,
  mergeStandards,
  validateStandards,
  type NutrientStandardsConfig,
  type QurbaniConfig,
  type IngredientConfig,
  type IngredientProfile,
  normalisePdConfig,
  resolvePdProduct,
  validatePdProduct,
  changedFields,
  applyPdPatch,
  describePdChange,
  EMPTY_PD_CONFIG,
  PD_PRODUCT_CODES,
  isPdProductCode,
  isPdCategory,
  pdSummaryColumns,
  validateNewPdCode,
  newPdProfile,
  duplicatePdProfile,
  type PdAuditEntry,
  type PdNewProductInput,
  type PdProductProfile,
  type PdProductConfig,
  type PdProfilePatch,
  type PdResolvedProduct,
  type FeedIngredientRecord,
  type MainPrice,
  type RequirementCoefficients,
  checkConcentrateLock,
  type EmergencyReason,
  type LockLine,
  lockState,
  LOCK_DAYS,
} from '../core/index.js';

import type { FeedStore, RationPlanDraft } from './feed-formulation.service.js';
import {
  canMoveSet,
  checkPriceProposal,
  isEngineUsableIngredient,
  pickRegionalPrices,
  type RequirementSetStatus,
} from './feed-workflow.rules.js';

export type RepoResult<T> =
  | { ok: true; data: T }
  | { ok: false; httpStatus: number; code: string; message: string };
const fail = (httpStatus: number, code: string, message: string): RepoResult<never> => ({
  ok: false,
  httpStatus,
  code,
  message,
});

const num = (v: Prisma.Decimal | number | null | undefined): number =>
  v === null || v === undefined ? Number.NaN : Number(v);

/** A catalogue row as the engine (and the app's feed list) reads it. */
const toRecord = (r: {
  ingredientCode: string;
  localNamesBn: string[] | null;
  localNamesEn: string[] | null;
  dmPercent: Prisma.Decimal | number;
  cpPercent: Prisma.Decimal | number | null;
  tdnPercent: Prisma.Decimal | number | null;
  ndfPercent: Prisma.Decimal | number | null;
  caPercent: Prisma.Decimal | number | null;
  pPercent: Prisma.Decimal | number | null;
  meValueMjPerKg: Prisma.Decimal | number | null;
  sourceAttributionsJson: Prisma.JsonValue | null;
  speciesRestrictions: string[] | null;
  maxInclusionJson: Prisma.JsonValue | null;
}): FeedIngredientRecord => ({
  ingredientCode: r.ingredientCode,
  localNamesBn: r.localNamesBn,
  localNamesEn: r.localNamesEn,
  nameBn: r.localNamesBn?.[0] ?? r.ingredientCode,
  nameEn: r.localNamesEn?.[0] ?? null,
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
  verified: isEngineUsableIngredient(r.sourceAttributionsJson),
});

// ---------- engine store ----------

export function createPrismaFeedStore(): FeedStore {
  const prisma = getPrisma();
  return {
    async getActiveCoefficients() {
      const row = await prisma.feedRequirementSet.findFirst({
        where: { status: 'ACTIVE' },
        select: { coefficients: true },
      });
      return row ? (row.coefficients as unknown as RequirementCoefficients) : null;
    },
    async getIngredientConfig() {
      return getIngredientConfig();
    },
    async listIngredientSpecs(codes?: string[]) {
      return listIngredientSpecs(codes);
    },
    async getNutrientStandards() {
      return getNutrientStandards();
    },
    async getPdProductConfig() {
      return getPdProductConfig();
    },
    async listIngredientRecords(): Promise<FeedIngredientRecord[]> {
      const config = await getIngredientConfig();
      const rows = await prisma.vkFeedIngredient.findMany({
        where: { version: { status: 'PUBLISHED' } },
      });
      // An admin who set an evidence level on an unverified catalogue item (with its own numbers) makes it usable.
      const base = rows
        .filter(
          (r) =>
            isEngineUsableIngredient(r.sourceAttributionsJson) ||
            (config.items[r.ingredientCode]?.composition !== undefined &&
              config.items[r.ingredientCode]?.evidence !== undefined)
        )
        .map(toRecord);
      return mergeCatalogue(base, config);
    },
    /** Every published row, evidence or not: the farmer may already be feeding it, so it can be written down even when the optimiser will not pick it. */
    async listCatalogueRecords(): Promise<FeedIngredientRecord[]> {
      const config = await getIngredientConfig();
      const rows = await prisma.vkFeedIngredient.findMany({
        where: { version: { status: 'PUBLISHED' } },
      });
      return mergeCatalogue(rows.map(toRecord), config);
    },
    async listMainPrices(regionKey = ''): Promise<MainPrice[]> {
      const rows = await prisma.feedPriceMain.findMany({
        where: { regionKey: { in: ['', regionKey] } },
      });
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
  id: string;
  versionNo: number;
  status: string;
  coefficients: Prisma.JsonValue;
  sourceNote: string | null;
  authorUserId: string | null;
  reviewerUserId: string | null;
  reviewedAt: Date | null;
  activatedAt: Date | null;
  createdAt: Date;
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
  const rows = await getPrisma().feedRequirementSet.findMany({
    orderBy: { versionNo: 'desc' },
    take: 50,
  });
  return rows.map(setView);
}

export async function getRequirementSet(
  id: string
): Promise<RepoResult<ReturnType<typeof setView>>> {
  const row = await getPrisma().feedRequirementSet.findUnique({ where: { id } });
  return row ? { ok: true, data: setView(row) } : fail(404, 'NOT_FOUND', 'সহগ-সেট পাওয়া যায়নি।');
}

export async function createRequirementSet(
  authorUserId: string,
  coefficients: RequirementCoefficients,
  sourceNote?: string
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
export async function updateDraftSet(
  id: string,
  coefficients: RequirementCoefficients,
  sourceNote?: string
): Promise<RepoResult<ReturnType<typeof setView>>> {
  const problems = validateCoefficients(coefficients);
  if (problems.length > 0) return fail(422, 'INVALID_COEFFICIENTS', problems.join('; '));
  const prisma = getPrisma();
  const cur = await prisma.feedRequirementSet.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!cur) return fail(404, 'NOT_FOUND', 'সহগ-সেট পাওয়া যায়নি।');
  if (cur.status !== 'DRAFT') return fail(409, 'NOT_DRAFT', 'শুধু ড্রাফট সেট সম্পাদনা করা যায়।');
  const row = await prisma.feedRequirementSet.update({
    where: { id },
    data: {
      coefficients: coefficients as unknown as Prisma.InputJsonValue,
      ...(sourceNote !== undefined ? { sourceNote: sourceNote.trim() || null } : {}),
    },
  });
  return { ok: true, data: setView(row) };
}

export async function moveRequirementSet(
  id: string,
  to: RequirementSetStatus,
  adminUserId: string
): Promise<RepoResult<ReturnType<typeof setView>>> {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const cur = await tx.feedRequirementSet.findUnique({ where: { id } });
    if (!cur) return fail(404, 'NOT_FOUND', 'সহগ-সেট পাওয়া যায়নি।');
    const from = cur.status as RequirementSetStatus;
    if (!canMoveSet(from, to))
      return fail(409, 'BAD_TRANSITION', `${from} থেকে ${to}-এ যাওয়া যায় না।`);
    if (to === 'ACTIVE') {
      const problems = validateCoefficients(cur.coefficients as unknown as RequirementCoefficients);
      if (problems.length > 0) return fail(422, 'INVALID_COEFFICIENTS', problems.join('; '));
      await tx.feedRequirementSet.updateMany({
        where: { status: 'ACTIVE' },
        data: { status: 'SUPERSEDED' },
      });
    }
    const now = new Date();
    const row = await tx.feedRequirementSet.update({
      where: { id },
      data: {
        status: to,
        ...(to === 'IN_REVIEW' || to === 'ACTIVE'
          ? { reviewerUserId: adminUserId, reviewedAt: now }
          : {}),
        ...(to === 'ACTIVE' ? { activatedAt: now } : {}),
      },
    });
    return { ok: true as const, data: setView(row) };
  });
}

// ---------- prices ----------

const mainView = (r: {
  ingredientCode: string;
  regionKey: string;
  priceBdtPerKg: Prisma.Decimal;
  confirmedAt: Date;
}) => ({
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
export async function setMainPrice(
  adminUserId: string,
  ingredientCode: string,
  regionKey: string,
  price: number
) {
  const bad = checkPriceProposal(price, null);
  if (bad) return fail(422, 'INVALID_PRICE', bad);
  const prisma = getPrisma();
  const row = await prisma.$transaction(async (tx) => {
    const old = await tx.feedPriceMain.findUnique({
      where: { ingredientCode_regionKey: { ingredientCode, regionKey } },
    });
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
  note?: string
) {
  const prisma = getPrisma();
  const current = await prisma.feedPriceMain.findUnique({
    where: { ingredientCode_regionKey: { ingredientCode, regionKey } },
  });
  const bad = checkPriceProposal(price, current ? num(current.priceBdtPerKg) : null);
  if (bad) return fail(422, 'INVALID_PRICE', bad);
  const dup = await prisma.feedPriceChangeRequest.findFirst({
    where: { proposerUserId, ingredientCode, regionKey, status: 'PENDING' },
    select: { id: true },
  });
  if (dup)
    return fail(
      409,
      'ALREADY_PENDING',
      'এই উপাদানের জন্য আপনার একটি প্রস্তাব ইতিমধ্যে অনুমোদনের অপেক্ষায় আছে।'
    );
  const row = await prisma.feedPriceChangeRequest.create({
    data: {
      ingredientCode,
      regionKey,
      proposerKind,
      proposerUserId,
      proposedPriceBdtPerKg: price,
      note: note?.trim() || null,
    },
  });
  return { ok: true as const, data: { id: row.id, status: row.status } };
}

const reqView = (r: {
  id: string;
  ingredientCode: string;
  regionKey: string;
  proposerKind: string;
  proposerUserId: string;
  proposedPriceBdtPerKg: Prisma.Decimal;
  note: string | null;
  status: string;
  reviewNote: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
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
  const rows = await getPrisma().feedPriceChangeRequest.findMany({
    where: { status },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  return rows.map(reqView);
}

export async function listMyPriceRequests(proposerUserId: string) {
  const rows = await getPrisma().feedPriceChangeRequest.findMany({
    where: { proposerUserId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.map(reqView);
}

/** Admin approves (writes the main table + audit, every time) or rejects. */
export async function decidePriceRequest(
  adminUserId: string,
  id: string,
  approve: boolean,
  reviewNote?: string
) {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const req = await tx.feedPriceChangeRequest.findUnique({ where: { id } });
    if (!req) return fail(404, 'NOT_FOUND', 'প্রস্তাব পাওয়া যায়নি।');
    if (req.status !== 'PENDING')
      return fail(409, 'ALREADY_DECIDED', 'এই প্রস্তাবে সিদ্ধান্ত নেওয়া হয়ে গেছে।');
    if (approve) {
      const old = await tx.feedPriceMain.findUnique({
        where: {
          ingredientCode_regionKey: {
            ingredientCode: req.ingredientCode,
            regionKey: req.regionKey,
          },
        },
      });
      await tx.feedPriceMain.upsert({
        where: {
          ingredientCode_regionKey: {
            ingredientCode: req.ingredientCode,
            regionKey: req.regionKey,
          },
        },
        create: {
          ingredientCode: req.ingredientCode,
          regionKey: req.regionKey,
          priceBdtPerKg: req.proposedPriceBdtPerKg,
          updatedByUserId: adminUserId,
        },
        update: {
          priceBdtPerKg: req.proposedPriceBdtPerKg,
          confirmedAt: new Date(),
          updatedByUserId: adminUserId,
        },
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
      data: {
        status: approve ? 'APPROVED' : 'REJECTED',
        reviewedByUserId: adminUserId,
        reviewedAt: new Date(),
        reviewNote: reviewNote?.trim() || null,
      },
    });
    return { ok: true as const, data: reqView(row) };
  });
}

// ---------- plans ----------

const planView = (p: {
  id: string;
  animalId: string | null;
  selectedTier: string;
  recommendedTier: string | null;
  costBdtPerDay: Prisma.Decimal;
  ration: Prisma.JsonValue;
  requirement: Prisma.JsonValue;
  input: Prisma.JsonValue;
  validFrom: Date;
  status: string;
  requirementSetId: string;
  kind?: string | null;
  packageKey?: string | null;
  versionNo?: number;
  source?: string;
  meta?: Prisma.JsonValue | null;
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
  kind: p.kind ?? null,
  packageKey: p.packageKey ?? null,
  versionNo: p.versionNo ?? 1,
  source: p.source ?? 'FARMER',
  meta: (p.meta ?? null) as Record<string, unknown> | null,
});

export interface PlanExtra {
  kind: 'QURBANI';
  packageKey: string;
  /** FARMER | SPECIALIST */
  source?: 'FARMER' | 'SPECIALIST';
  createdByUserId?: string;
  meta?: Record<string, unknown>;
}

/** Saves the farmer's chosen ration as the active plan for that animal; the previous active plan is superseded. */
export interface PlanChangePolicy {
  /** The farmer's emergency reason for swapping the concentrate inside the lock window. */
  emergency?: { reason: EmergencyReason; noteBn?: string | undefined };
}

export async function saveActivePlan(
  customerId: string,
  livestockId: string | null,
  draft: RationPlanDraft,
  extra?: PlanExtra,
  policy?: PlanChangePolicy
) {
  const prisma = getPrisma();
  const saved = await prisma.$transaction(async (tx) => {
    let previousLines: { code: string; nameBn: string; asFedKg: number }[] | null = null;
    let emergencyMeta: Record<string, unknown> | null = null;
    if (livestockId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${livestockId}))`;
      const own = await tx.animal.findFirst({
        where: { id: livestockId, ownerId: customerId, deletedAt: null },
        select: { id: true },
      });
      if (!own) return fail(404, 'LIVESTOCK_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');
      const prev = await tx.feedRationPlan.findFirst({
        where: { animalId: livestockId, status: 'ACTIVE' },
        orderBy: { validFrom: 'desc' },
        select: { ration: true, validFrom: true, meta: true },
      });
      const prevLines = (prev?.ration as { lines?: unknown } | null)?.lines;
      if (prev) {
        const asLock = (v: unknown): LockLine[] =>
          (Array.isArray(v) ? v : [])
            .map((l) => l as { code?: unknown; klass?: unknown })
            .filter((l) => typeof l.code === 'string')
            .map((l) => ({
              code: l.code as string,
              klass: typeof l.klass === 'string' ? l.klass : undefined,
            }));
        const released = releaseActive(prev.meta);
        const decision = checkConcentrateLock({
          prev: {
            validFrom: prev.validFrom,
            lines: asLock(prevLines),
            releasedBySpecialist: released,
          },
          nextLines: asLock((draft.ration as { lines?: unknown }).lines),
          now: new Date(),
          emergency: policy?.emergency,
        });
        if (!decision.ok) return fail(409, decision.code, decision.messageBn);
        if (decision.emergency && policy?.emergency)
          emergencyMeta = {
            reason: policy.emergency.reason,
            ...(policy.emergency.noteBn ? { noteBn: policy.emergency.noteBn } : {}),
            at: new Date().toISOString(),
          };
      }
      if (Array.isArray(prevLines)) {
        // kept so the care plan can walk the animal from the old ration to the new one over several days
        previousLines = prevLines
          .map((l) => l as { code?: unknown; nameBn?: unknown; asFedKg?: unknown })
          .filter(
            (l): l is { code: string; nameBn: string; asFedKg: number } =>
              typeof l.code === 'string' &&
              typeof l.nameBn === 'string' &&
              typeof l.asFedKg === 'number'
          );
      }
      await tx.feedRationPlan.updateMany({
        where: { animalId: livestockId, status: 'ACTIVE' },
        data: { status: 'SUPERSEDED', validUntil: new Date() },
      });
    }
    // Version number per animal and kind: older versions stay as history (SUPERSEDED), the newest is ACTIVE.
    const versionNo =
      extra && livestockId
        ? (await tx.feedRationPlan.count({ where: { animalId: livestockId, kind: extra.kind } })) +
          1
        : 1;
    const set = await tx.feedRequirementSet.findFirst({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    if (!set)
      return fail(
        409,
        'NO_ACTIVE_REQUIREMENT_SET',
        'এখন কোনো অনুমোদিত পুষ্টি-চাহিদা সেট চালু নেই।'
      );
    const row = await tx.feedRationPlan.create({
      data: {
        customerId,
        animalId: livestockId,
        requirementSetId: set.id,
        input: draft.input as unknown as Prisma.InputJsonValue,
        requirement: draft.requirement as unknown as Prisma.InputJsonValue,
        selectedTier: draft.selectedTier,
        recommendedTier: draft.recommendedTier,
        ration: (previousLines && previousLines.length > 0
          ? { ...draft.ration, previous: { lines: previousLines } }
          : draft.ration) as unknown as Prisma.InputJsonValue,
        costBdtPerDay: draft.costBdtPerDay,
        ...(extra
          ? {
              kind: extra.kind,
              packageKey: extra.packageKey,
              versionNo,
              source: extra.source ?? 'FARMER',
              ...(extra.createdByUserId ? { createdByUserId: extra.createdByUserId } : {}),
              ...(extra.meta || emergencyMeta
                ? {
                    meta: {
                      ...(extra.meta ?? {}),
                      ...(emergencyMeta ? { emergencyChange: emergencyMeta } : {}),
                    } as Prisma.InputJsonValue,
                  }
                : {}),
            }
          : emergencyMeta
            ? { meta: { emergencyChange: emergencyMeta } as Prisma.InputJsonValue }
            : {}),
      },
    });
    return { ok: true as const, data: planView(row), emergency: emergencyMeta };
  });
  if (saved.ok && 'emergency' in saved && saved.emergency && livestockId) {
    // the farmer swapped the concentrate inside the lock window: leave a trail and tell the specialists (best effort)
    void onFarmerEmergencyChange({
      customerId,
      animalId: livestockId,
      planId: saved.data.id as string,
      reason: String((saved.emergency as { reason?: unknown }).reason ?? ''),
      noteBn: typeof (saved.emergency as { noteBn?: unknown }).noteBn === 'string' ? ((saved.emergency as { noteBn: string }).noteBn) : undefined,
    });
  }
  return saved.ok ? { ok: true as const, data: saved.data } : saved;
}

const QURBANI_SPECIES_CODES = ['COW', 'BUFFALO'];

/** The farmer's active cattle/buffalo with what the Qurbani list needs (kept here so the engine does not depend on the animal-registry module). */
export async function listQurbaniAnimals(customerId: string) {
  const rows = await getPrisma().animal.findMany({
    where: {
      ownerId: customerId,
      deletedAt: null,
      status: 'ACTIVE',
      kind: 'LARGE',
      species: { code: { in: QURBANI_SPECIES_CODES } },
    },
    orderBy: { createdAt: 'desc' },
    include: {
      breed: { select: { code: true, labelBn: true } },
      photos: { orderBy: { sortOrder: 'asc' } },
    },
  });
  const urlOf = (p: { url: string | null; mediaAssetId: string | null }) =>
    p.url ?? (p.mediaAssetId ? `/api/mobile/uploads/${p.mediaAssetId}` : null);
  return rows.map((a) => {
    const photo =
      (['LEFT', 'FRONT', 'RIGHT'] as const)
        .map((ang) => a.photos.find((ph) => ph.angle === ang && urlOf(ph)))
        .find(Boolean) ?? a.photos.find((ph) => urlOf(ph));
    return {
      id: a.id,
      name: a.name ?? '',
      breedBn: a.breed?.labelBn ?? a.breedNote ?? null,
      breedCode: a.breed?.code ?? null,
      ageMonths: a.dateOfBirth
        ? Math.max(0, Math.floor((Date.now() - a.dateOfBirth.getTime()) / (30.4375 * 86_400_000)))
        : null,
      photoUrl: photo ? urlOf(photo) : null,
      tagNumber: a.tagNumber ?? null,
    };
  });
}

/** The animals' active Qurbani plans (one summary each), for the "my cattle" list. */
export async function listActiveQurbaniPlans(customerId: string, animalIds: string[]) {
  if (animalIds.length === 0) return new Map<string, ReturnType<typeof planView>>();
  const rows = await getPrisma().feedRationPlan.findMany({
    where: { customerId, kind: 'QURBANI', status: 'ACTIVE', animalId: { in: animalIds } },
    orderBy: { validFrom: 'desc' },
  });
  const out = new Map<string, ReturnType<typeof planView>>();
  for (const r of rows) if (r.animalId && !out.has(r.animalId)) out.set(r.animalId, planView(r));
  return out;
}

/** The replay data of an animal's active Qurbani plan (to give the same plan to other animals). */
export async function getActiveQurbaniPlanMeta(customerId: string, animalId: string) {
  const r = await getPrisma().feedRationPlan.findFirst({
    where: { customerId, animalId, kind: 'QURBANI', status: 'ACTIVE' },
    orderBy: { validFrom: 'desc' },
  });
  if (!r) return null;
  return {
    id: r.id,
    packageKey: r.packageKey,
    tier: r.selectedTier,
    meta: (r.meta ?? null) as Record<string, unknown> | null,
  };
}

/** The lock state of an animal's active ration (null when it has none). */
export async function getRationLock(customerId: string, livestockId: string) {
  const row = await getPrisma().feedRationPlan.findFirst({
    where: { customerId, animalId: livestockId, status: 'ACTIVE' },
    orderBy: { validFrom: 'desc' },
    select: { validFrom: true, meta: true },
  });
  if (!row) return null;
  return lockState({
    validFrom: row.validFrom,
    releasedBySpecialist: releaseActive(row.meta),
  });
}

/** Keeps a worked-out ration as the animal's draft next to its active one (one draft per animal; saving again replaces it). */
export async function saveRationDraft(
  customerId: string,
  animalId: string,
  draft: Record<string, unknown>
): Promise<RepoResult<{ savedAt: string }>> {
  const prisma = getPrisma();
  const row = await prisma.feedRationPlan.findFirst({
    where: { customerId, animalId, status: 'ACTIVE' },
    orderBy: { validFrom: 'desc' },
    select: { id: true, meta: true },
  });
  if (!row)
    return fail(
      409,
      'NO_ACTIVE_PLAN',
      'আগে একটি রেশন চালু করুন — খসড়া শুধু চালু রেশনের পাশে রাখা যায়।'
    );
  const savedAt = new Date().toISOString();
  const meta = {
    ...((row.meta as Record<string, unknown> | null) ?? {}),
    draft: { ...draft, savedAt },
  };
  await prisma.feedRationPlan.update({
    where: { id: row.id },
    data: { meta: meta as Prisma.InputJsonValue },
  });
  return { ok: true as const, data: { savedAt } };
}

export async function clearRationDraft(
  customerId: string,
  animalId: string
): Promise<RepoResult<{ cleared: boolean }>> {
  const prisma = getPrisma();
  const row = await prisma.feedRationPlan.findFirst({
    where: { customerId, animalId, status: 'ACTIVE' },
    orderBy: { validFrom: 'desc' },
    select: { id: true, meta: true },
  });
  if (!row) return { ok: true as const, data: { cleared: false } };
  const { draft: _drop, ...rest } = (row.meta as Record<string, unknown> | null) ?? {};
  await prisma.feedRationPlan.update({
    where: { id: row.id },
    data: { meta: rest as Prisma.InputJsonValue },
  });
  return { ok: true as const, data: { cleared: true } };
}

/** Active rations still inside the concentrate-lock window (for the admin list where a specialist can open the lock). */
export async function listLockedRations() {
  const since = new Date(Date.now() - LOCK_DAYS * 86_400_000);
  const rows = await getPrisma().feedRationPlan.findMany({
    where: { status: 'ACTIVE', animalId: { not: null }, validFrom: { gt: since } },
    orderBy: { validFrom: 'desc' },
    take: 200,
    select: {
      id: true,
      animalId: true,
      validFrom: true,
      kind: true,
      packageKey: true,
      selectedTier: true,
      meta: true,
      animal: { select: { name: true, tagNumber: true } },
      customer: { select: { displayName: true } },
    },
  });
  return rows.map((r) => {
    const released = releaseActive(r.meta);
    const rel = releaseInfo(r.meta);
    const st = lockState({ validFrom: r.validFrom, releasedBySpecialist: released });
    return {
      planId: r.id,
      animalId: r.animalId,
      animalName: r.animal?.name ?? '',
      tagNumber: r.animal?.tagNumber ?? null,
      ownerName: r.customer?.displayName ?? '',
      kind: r.kind,
      packageKey: r.packageKey,
      tier: r.selectedTier,
      startedAt: r.validFrom.toISOString(),
      locked: st.locked,
      daysLeft: st.daysLeft,
      released,
      releaseNoteBn: rel?.noteBn ?? '',
      releaseUntil: rel?.until ?? null,
    };
  });
}

/** A specialist (vet / nutritionist) opens the concentrate lock of one animal's active ration (kept for the old call; the oversight pages use releaseLockWithReason). */
export async function releaseRationLock(
  animalId: string,
  byUserId: string,
  noteBn: string
): Promise<RepoResult<{ planId: string }>> {
  const r = await releaseLockWithReason({ animalId, by: { id: byUserId, label: byUserId }, reasonCode: 'OTHER', noteBn });
  return r.ok ? { ok: true as const, data: { planId: r.data.planId } } : fail(r.httpStatus, r.code, r.message);
}

export async function getActivePlan(customerId: string, livestockId: string) {
  const row = await getPrisma().feedRationPlan.findFirst({
    where: { customerId, animalId: livestockId, status: 'ACTIVE' },
  });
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
export async function saveQurbaniConfig(
  patch: Partial<QurbaniConfig>
): Promise<RepoResult<QurbaniConfig>> {
  const current = await getQurbaniConfig();
  const merged = mergeQurbaniConfig({
    ...current,
    ...patch,
    packages: { ...current.packages, ...(patch.packages ?? {}) },
  });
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

// ---------- nutrient standards (admin): min / ideal / max per purpose, with sources — `Setting` row, no migration ----------

const NUTRIENT_STANDARDS_KEY = 'feed.nutrient.standards';

export async function getNutrientStandards(): Promise<NutrientStandardsConfig> {
  const row = await getPrisma().setting.findUnique({ where: { key: NUTRIENT_STANDARDS_KEY } });
  return mergeStandards(row?.valueJson ?? null);
}

/** Saves edited standards. An edit always returns the set to DRAFT unless `confirm` is given (then CONFIRMED by that admin). */
export async function saveNutrientStandards(
  next: NutrientStandardsConfig,
  opts: { confirm: boolean; confirmedBy: string; confirmNoteBn?: string | undefined }
): Promise<RepoResult<NutrientStandardsConfig>> {
  const problems = validateStandards(next);
  if (problems.length > 0) return fail(422, 'INVALID_STANDARDS', problems.join('; '));
  const now = new Date().toISOString();
  const saved: NutrientStandardsConfig = opts.confirm
    ? {
        ...next,
        status: 'CONFIRMED',
        confirmedAt: now,
        confirmedBy: opts.confirmedBy,
        confirmNoteBn: opts.confirmNoteBn ?? null,
        version: `STD-${now.slice(0, 10)}-${now.slice(11, 19).replace(/:/g, '')}`,
      }
    : { ...next, status: 'DRAFT', confirmedAt: null, confirmedBy: null, confirmNoteBn: null };
  const json = saved as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({
    where: { key: NUTRIENT_STANDARDS_KEY },
    create: { key: NUTRIENT_STANDARDS_KEY, valueJson: json },
    update: { valueJson: json },
  });
  return { ok: true, data: saved };
}

// ---------- "প্রাণী ডাক্তার" product catalogue (admin): table `PdCatalogProduct` + change log `PdCatalogProductAudit` ----------
// The three built-in engine products are created in the table the first time an admin opens the catalogue (from the old
// `feed.pd.products` Setting row if it holds changes, else from the built-in values). The Setting row is never modified.

const PD_LEGACY_KEY = 'feed.pd.products';
type PdRow = Prisma.PdCatalogProductGetPayload<Record<string, never>>;
const profileOf = (row: PdRow): PdProductProfile => row.profile as unknown as PdProductProfile;
const asJson = (v: unknown): Prisma.InputJsonValue => v as Prisma.InputJsonValue;
const decimalOrNull = (d: Prisma.Decimal | number | null): number | null =>
  d === null ? null : Number(d);

async function legacyPdConfig(): Promise<PdProductConfig> {
  const row = await getPrisma().setting.findUnique({ where: { key: PD_LEGACY_KEY } });
  return normalisePdConfig(row?.valueJson ?? null);
}

/** What the ration engine reads: the three built-in products only (never loads the whole catalogue). */
export async function getPdProductConfig(): Promise<PdProductConfig> {
  const rows = await getPrisma().pdCatalogProduct.findMany({
    where: { code: { in: [...PD_PRODUCT_CODES] } },
  });
  const legacy = rows.length < PD_PRODUCT_CODES.length ? await legacyPdConfig() : EMPTY_PD_CONFIG;
  const items: Record<string, PdProductProfile> = {};
  for (const c of PD_PRODUCT_CODES)
    if (legacy.items[c]) items[c] = legacy.items[c] as PdProductProfile;
  for (const r of rows) items[r.code] = profileOf(r);
  return { version: 1, items, audit: [] };
}

function columnsOf(profile: PdProductProfile) {
  const r = resolvePdProduct(profile.code, {
    version: 1,
    items: { [profile.code]: profile },
    audit: [],
  });
  const c = pdSummaryColumns(r);
  return {
    resolved: r,
    data: {
      nameBn: c.nameBn,
      nameEn: c.nameEn,
      taglineBn: c.taglineBn,
      category: c.category,
      kind: c.kind,
      status: c.status,
      vetStatus: c.vetStatus,
      priceTkPerKg: c.priceTkPerKg,
      costTkPerKg: c.costTkPerKg,
      revision: c.revision,
    },
  };
}

/** Creates the table rows for the three built-in products if they are missing. */
async function ensureBuiltinRows(): Promise<void> {
  const prisma = getPrisma();
  const have = new Set(
    (
      await prisma.pdCatalogProduct.findMany({
        where: { code: { in: [...PD_PRODUCT_CODES] } },
        select: { code: true },
      })
    ).map((r) => r.code)
  );
  const missing = PD_PRODUCT_CODES.filter((c) => !have.has(c));
  if (missing.length === 0) {
    // Older Calcium Master rows were seeded with 25/50 kg packs. Keep the
    // catalogue consistent with the other own products after the pack-price
    // rollout, while preserving any explicitly entered prices for matching sizes.
    const calcium = await prisma.pdCatalogProduct.findUnique({
      where: { code: 'PD_CALCIUM_MASTER' },
    });
    const profile = calcium ? profileOf(calcium) : null;
    const oldPacks = profile?.packSizesKg ?? [];
    if (
      calcium &&
      profile &&
      oldPacks.length === 2 &&
      oldPacks.includes(25) &&
      oldPacks.includes(50)
    ) {
      const nextRevision = (profile.revision ?? calcium.revision) + 1;
      const nextProfile: PdProductProfile = {
        ...profile,
        code: calcium.code,
        packSizesKg: [1, 3, 5, 10, 20],
        packPricesTk: {},
        revision: nextRevision,
        updatedAt: new Date().toISOString(),
      };
      const { data } = columnsOf(nextProfile);
      await prisma.$transaction([
        prisma.pdCatalogProduct.update({
          where: { code: calcium.code },
          data: { ...data, revision: nextRevision, profile: asJson(nextProfile) },
        }),
        prisma.pdCatalogProductAudit.create({
          data: {
            productCode: calcium.code,
            action: 'UPDATE',
            revision: nextRevision,
            reason: 'ক্যালসিয়াম মাস্টারের প্যাক সাইজ standard করা হয়েছে',
            changedFields: asJson(['packSizesKg', 'packPricesTk']),
            before: asJson(profile),
            after: asJson(nextProfile),
          },
        }),
      ]);
    }
    return;
  }
  const legacy = await legacyPdConfig();
  for (const code of missing) {
    const profile: PdProductProfile = legacy.items[code] ?? {
      code,
      status: 'ACTIVE',
      vetStatus: 'DRAFT',
      revision: 0,
    };
    const { data } = columnsOf({ ...profile, code });
    await prisma.pdCatalogProduct.createMany({
      data: [{ code, ...data, profile: asJson({ ...profile, code }) }],
      skipDuplicates: true,
    });
  }
}

/** One product, changed under a per-code advisory lock; the change log row is written in the same transaction. */
async function mutatePdOne<T>(
  actorId: string,
  code: string,
  fn: (
    row: PdRow | null,
    tx: Prisma.TransactionClient
  ) => Promise<
    RepoResult<{
      out: T;
      audit: {
        action: PdAuditEntry['action'];
        reason: string;
        changed: string[];
        revision: number;
        before: unknown;
        after: unknown;
      };
    }>
  >
): Promise<RepoResult<T>> {
  await ensureBuiltinRows();
  try {
    return await getPrisma().$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'pd.product:' + code}))`;
      const row = await tx.pdCatalogProduct.findUnique({ where: { code } });
      const res = await fn(row, tx);
      if (!res.ok) return res;
      const a = res.data.audit;
      await tx.pdCatalogProductAudit.create({
        data: {
          productCode: code,
          action: a.action,
          revision: a.revision,
          actorUserId: actorId,
          reason: a.reason,
          changedFields: asJson(a.changed),
          before: a.before === null ? Prisma.JsonNull : asJson(a.before),
          after: a.after === null ? Prisma.JsonNull : asJson(a.after),
        },
      });
      return { ok: true as const, data: res.data.out };
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      return fail(409, 'CODE_EXISTS', 'এই কোডে আগেই একটি পণ্য আছে');
    throw e;
  }
}

const PD_COMPOSITION_FIELDS = ['dmPercent', 'caPercentAsFed', 'pPercentAsFed'];
const needReason = (reason: string) =>
  !reason || reason.trim().length < 3
    ? fail(422, 'REASON_REQUIRED', 'পরিবর্তনের কারণ লিখুন')
    : null;

type Saved = {
  out: PdResolvedProduct;
  audit: {
    action: PdAuditEntry['action'];
    reason: string;
    changed: string[];
    revision: number;
    before: unknown;
    after: unknown;
  };
};

/**
 * Saves a change to one product (always with a reason, always logged). With `approve` a vet signs the product off as it is
 * after this change; any change to nutrition / doses / recipe WITHOUT `approve` sends the product back to DRAFT.
 */
export async function savePdProduct(
  actorId: string,
  code: string,
  patch: PdProfilePatch,
  reason: string,
  opts: { approve?: boolean | undefined; vetNoteBn?: string | undefined } = {}
): Promise<RepoResult<PdResolvedProduct>> {
  const bad = needReason(reason);
  if (bad) return bad;
  return mutatePdOne<PdResolvedProduct>(actorId, code, async (row, tx) => {
    if (!row) return fail(404, 'NOT_FOUND', 'পণ্যটি পাওয়া যায়নি');
    if (row.archivedAt)
      return fail(409, 'ARCHIVED', 'আর্কাইভ করা পণ্য বদলানো যায় না — আগে পুনরুদ্ধার করুন');
    const existing = profileOf(row);
    const cfg: PdProductConfig = { version: 1, items: { [code]: existing }, audit: [] };
    const before = resolvePdProduct(code, cfg);
    const changed = changedFields(before, patch);
    const approve = opts.approve === true;
    if (changed.length === 0 && !approve) return fail(422, 'NO_CHANGE', 'কিছু বদলানো হয়নি');
    const now = new Date().toISOString();
    const next = applyPdPatch(code, existing, patch, changed, {
      actorId,
      now,
      approve,
      vetNoteBn: opts.vetNoteBn,
    });
    const after = resolvePdProduct(code, { version: 1, items: { [code]: next }, audit: [] });
    const problems = validatePdProduct(after);
    if (changed.some((k) => PD_COMPOSITION_FIELDS.includes(k)) && after.engineLinked) {
      if (!after.sourceNote || after.sourceNote.trim().length < 5)
        problems.push('পুষ্টিমান বদলালে “উৎস” (কোথা থেকে মান নিলেন) লিখতে হবে');
      if (!after.evidence) problems.push('পুষ্টিমান বদলালে “প্রমাণের স্তর” বাছাই করতে হবে');
    }
    if (problems.length > 0) return fail(422, 'INVALID_PRODUCT', problems.join('; '));
    const { data } = columnsOf(next);
    await tx.pdCatalogProduct.update({
      where: { code },
      data: { ...data, profile: asJson(next), updatedByUserId: actorId },
    });
    const out: Saved = {
      out: after,
      audit: {
        action: changed.length === 0 ? 'VET_APPROVE' : 'UPDATE',
        reason: reason.trim(),
        changed: changed.length === 0 ? ['vetStatus'] : changed,
        revision: data.revision,
        before: existing,
        after: next,
      },
    };
    return { ok: true, data: out };
  });
}

/** Built-in products only: back to the built-in values (logged). Catalogue products have no built-in values; archive them instead. */
export async function revertPdProduct(
  actorId: string,
  code: string,
  reason: string
): Promise<RepoResult<PdResolvedProduct>> {
  const bad = needReason(reason);
  if (bad) return bad;
  if (!isPdProductCode(code))
    return fail(
      422,
      'NOT_BUILTIN',
      'ডিফল্টে ফেরানো যায় শুধু তিনটি বিল্ট-ইন পণ্য — অন্যগুলো আর্কাইভ করুন'
    );
  return mutatePdOne<PdResolvedProduct>(actorId, code, async (row, tx) => {
    if (!row) return fail(404, 'NOT_FOUND', 'পণ্যটি পাওয়া যায়নি');
    const existing = profileOf(row);
    if ((existing.revision ?? 0) === 0)
      return fail(404, 'NOT_FOUND', 'এই পণ্যে ডিফল্ট থেকে কোনো পরিবর্তন নেই');
    const fresh: PdProductProfile = {
      code,
      status: 'ACTIVE',
      vetStatus: 'DRAFT',
      revision: (existing.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: actorId,
    };
    const { data, resolved } = columnsOf(fresh);
    await tx.pdCatalogProduct.update({
      where: { code },
      data: { ...data, profile: asJson(fresh), updatedByUserId: actorId },
    });
    return {
      ok: true,
      data: {
        out: resolved,
        audit: {
          action: 'REVERT',
          reason: reason.trim(),
          changed: ['all'],
          revision: data.revision,
          before: existing,
          after: fresh,
        },
      },
    };
  });
}

/** A brand-new catalogue product (never engine-linked). Recipe, steps and guide are added afterwards in the editor. */
export async function createPdProduct(
  actorId: string,
  input: PdNewProductInput,
  reason: string
): Promise<RepoResult<PdResolvedProduct>> {
  const bad = needReason(reason);
  if (bad) return bad;
  const codeProblems = validateNewPdCode(input.code);
  if (codeProblems.length > 0) return fail(422, 'INVALID_CODE', codeProblems.join('; '));
  if (!isPdCategory(input.category)) return fail(422, 'INVALID_PRODUCT', 'ক্যাটাগরি সঠিক নয়');
  if (!input.nameBn.trim() || !input.nameEn.trim())
    return fail(422, 'INVALID_PRODUCT', 'বাংলা ও ইংরেজি দুই নামই লিখুন');
  if (!(Number.isFinite(input.defaultPriceTkPerKg) && input.defaultPriceTkPerKg >= 0))
    return fail(422, 'INVALID_PRODUCT', 'দাম সঠিক নয়');
  return mutatePdOne<PdResolvedProduct>(actorId, input.code, async (row, tx) => {
    if (row) return fail(409, 'CODE_EXISTS', 'এই কোডে আগেই একটি পণ্য আছে');
    const profile = newPdProfile(input, actorId, new Date().toISOString());
    const { data, resolved } = columnsOf(profile);
    const problems = validatePdProduct(resolved);
    if (problems.length > 0) return fail(422, 'INVALID_PRODUCT', problems.join('; '));
    await tx.pdCatalogProduct.create({
      data: {
        code: input.code,
        ...data,
        profile: asJson(profile),
        createdByUserId: actorId,
        updatedByUserId: actorId,
      },
    });
    return {
      ok: true,
      data: {
        out: resolved,
        audit: {
          action: 'CREATE',
          reason: reason.trim(),
          changed: ['all'],
          revision: data.revision,
          before: null,
          after: profile,
        },
      },
    };
  });
}

/** Copy of any product as a new DISABLED catalogue product with its recipe, steps and farmer guide. */
export async function duplicatePdProduct(
  actorId: string,
  sourceCode: string,
  newCode: string,
  reason: string
): Promise<RepoResult<PdResolvedProduct>> {
  const bad = needReason(reason);
  if (bad) return bad;
  const codeProblems = validateNewPdCode(newCode);
  if (codeProblems.length > 0) return fail(422, 'INVALID_CODE', codeProblems.join('; '));
  await ensureBuiltinRows();
  const src = await getPrisma().pdCatalogProduct.findUnique({ where: { code: sourceCode } });
  if (!src) return fail(404, 'NOT_FOUND', 'মূল পণ্যটি পাওয়া যায়নি');
  const source = resolvePdProduct(sourceCode, {
    version: 1,
    items: { [sourceCode]: profileOf(src) },
    audit: [],
  });
  return mutatePdOne<PdResolvedProduct>(actorId, newCode, async (row, tx) => {
    if (row) return fail(409, 'CODE_EXISTS', 'এই কোডে আগেই একটি পণ্য আছে');
    const profile = duplicatePdProfile(source, newCode, actorId, new Date().toISOString());
    const { data, resolved } = columnsOf(profile);
    await tx.pdCatalogProduct.create({
      data: {
        code: newCode,
        ...data,
        profile: asJson(profile),
        createdByUserId: actorId,
        updatedByUserId: actorId,
      },
    });
    return {
      ok: true,
      data: {
        out: resolved,
        audit: {
          action: 'DUPLICATE',
          reason: reason.trim(),
          changed: ['all'],
          revision: data.revision,
          before: null,
          after: profile,
        },
      },
    };
  });
}

/** Archive (soft delete, keeps the history) or restore. The three built-in products cannot be archived. */
export async function setPdArchived(
  actorId: string,
  code: string,
  archived: boolean,
  reason: string
): Promise<RepoResult<PdResolvedProduct>> {
  const bad = needReason(reason);
  if (bad) return bad;
  if (archived && isPdProductCode(code))
    return fail(422, 'BUILTIN', 'বিল্ট-ইন পণ্য আর্কাইভ করা যায় না — প্রয়োজনে “বন্ধ” করুন');
  return mutatePdOne<PdResolvedProduct>(actorId, code, async (row, tx) => {
    if (!row) return fail(404, 'NOT_FOUND', 'পণ্যটি পাওয়া যায়নি');
    if (archived === (row.archivedAt !== null))
      return fail(422, 'NO_CHANGE', archived ? 'পণ্যটি আগেই আর্কাইভ করা' : 'পণ্যটি আর্কাইভে নেই');
    const existing = profileOf(row);
    const next: PdProductProfile = {
      ...existing,
      status: 'DISABLED',
      revision: (existing.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: actorId,
    };
    const { data, resolved } = columnsOf(next);
    await tx.pdCatalogProduct.update({
      where: { code },
      data: {
        ...data,
        profile: asJson(next),
        archivedAt: archived ? new Date() : null,
        updatedByUserId: actorId,
      },
    });
    return {
      ok: true,
      data: {
        out: resolved,
        audit: {
          action: archived ? 'ARCHIVE' : 'RESTORE',
          reason: reason.trim(),
          changed: ['archived'],
          revision: data.revision,
          before: existing,
          after: next,
        },
      },
    };
  });
}

export type PdBulkAction = 'ENABLE' | 'DISABLE' | 'ARCHIVE' | 'RESTORE';
export const PD_BULK_MAX = 200;

/** Same action on many products; each one is its own transaction, so one failure never blocks the rest. */
export async function bulkPdAction(
  actorId: string,
  codes: string[],
  action: PdBulkAction,
  reason: string
): Promise<RepoResult<{ done: string[]; failed: { code: string; message: string }[] }>> {
  const bad = needReason(reason);
  if (bad) return bad;
  const unique = [...new Set(codes)];
  if (unique.length === 0 || unique.length > PD_BULK_MAX)
    return fail(422, 'INVALID_BULK', `১ থেকে ${PD_BULK_MAX}টি পণ্য বাছাই করুন`);
  const done: string[] = [];
  const failed: { code: string; message: string }[] = [];
  for (const code of unique) {
    let res: RepoResult<PdResolvedProduct>;
    if (action === 'ARCHIVE') res = await setPdArchived(actorId, code, true, reason);
    else if (action === 'RESTORE') res = await setPdArchived(actorId, code, false, reason);
    else
      res = await savePdProduct(
        actorId,
        code,
        { status: action === 'ENABLE' ? 'ACTIVE' : 'DISABLED' },
        reason
      );
    if (res.ok) done.push(code);
    else failed.push({ code, message: res.message });
  }
  return { ok: true, data: { done, failed } };
}

export interface PdListQuery {
  q?: string | undefined;
  category?: string | undefined;
  kind?: 'ENGINE' | 'CATALOG' | undefined;
  status?: 'ACTIVE' | 'DISABLED' | undefined;
  vet?: 'DRAFT' | 'VET_APPROVED' | undefined;
  archived?: 'no' | 'only' | 'all' | undefined;
  sort?: 'updatedAt' | 'nameEn' | 'nameBn' | 'code' | 'priceTkPerKg' | 'costTkPerKg' | undefined;
  dir?: 'asc' | 'desc' | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface PdListItem {
  code: string;
  nameBn: string;
  nameEn: string;
  taglineBn: string | null;
  category: string;
  kind: string;
  engineLinked: boolean;
  status: string;
  vetStatus: string;
  priceTkPerKg: number;
  costTkPerKg: number | null;
  revision: number;
  archived: boolean;
  updatedAt: string;
}

function listWhere(q: PdListQuery): Prisma.PdCatalogProductWhereInput {
  const and: Prisma.PdCatalogProductWhereInput[] = [];
  const archived = q.archived ?? 'no';
  if (archived === 'no') and.push({ archivedAt: null });
  if (archived === 'only') and.push({ archivedAt: { not: null } });
  if (q.category) and.push({ category: q.category });
  if (q.kind === 'ENGINE') and.push({ kind: { in: ['FIXED_DOSE', 'GAP_FILL'] } });
  if (q.kind === 'CATALOG') and.push({ kind: 'CATALOG' });
  if (q.status) and.push({ status: q.status });
  if (q.vet) and.push({ vetStatus: q.vet });
  const term = q.q?.trim();
  if (term)
    and.push({
      OR: [
        { code: { contains: term, mode: 'insensitive' } },
        { nameEn: { contains: term, mode: 'insensitive' } },
        { nameBn: { contains: term } },
        { taglineBn: { contains: term, mode: 'insensitive' } },
      ],
    });
  return and.length > 0 ? { AND: and } : {};
}

export interface PdListResult {
  items: PdListItem[];
  total: number;
  page: number;
  pageSize: number;
  stats: {
    total: number;
    active: number;
    disabled: number;
    vetApproved: number;
    engine: number;
    archived: number;
  };
  categories: { category: string; count: number }[];
}

/** Search, filter, sort and page in the database: the cost does not grow with the size of the catalogue. */
export async function listPdProducts(q: PdListQuery): Promise<PdListResult> {
  await ensureBuiltinRows();
  const prisma = getPrisma();
  const pageSize = Math.min(100, Math.max(5, Math.trunc(q.pageSize ?? 25)));
  const where = listWhere(q);
  const total = await prisma.pdCatalogProduct.count({ where });
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(lastPage, Math.max(1, Math.trunc(q.page ?? 1)));
  const dir = q.dir === 'asc' ? 'asc' : 'desc';
  const sortKey = q.sort ?? 'updatedAt';
  const orderBy: Prisma.PdCatalogProductOrderByWithRelationInput[] =
    sortKey === 'costTkPerKg'
      ? [{ costTkPerKg: { sort: dir, nulls: 'last' } }, { code: 'asc' }]
      : [{ [sortKey]: dir }, { code: 'asc' }];
  const [rows, active, disabled, vetApproved, engine, archived, totalLive, cats] =
    await Promise.all([
      prisma.pdCatalogProduct.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.pdCatalogProduct.count({ where: { archivedAt: null, status: 'ACTIVE' } }),
      prisma.pdCatalogProduct.count({ where: { archivedAt: null, status: 'DISABLED' } }),
      prisma.pdCatalogProduct.count({ where: { archivedAt: null, vetStatus: 'VET_APPROVED' } }),
      prisma.pdCatalogProduct.count({
        where: { archivedAt: null, kind: { in: ['FIXED_DOSE', 'GAP_FILL'] } },
      }),
      prisma.pdCatalogProduct.count({ where: { archivedAt: { not: null } } }),
      prisma.pdCatalogProduct.count({ where: { archivedAt: null } }),
      prisma.pdCatalogProduct.groupBy({
        by: ['category'],
        where: { archivedAt: null },
        _count: { _all: true },
      }),
    ]);
  return {
    items: rows.map((r) => ({
      code: r.code,
      nameBn: r.nameBn,
      nameEn: r.nameEn,
      taglineBn: r.taglineBn,
      category: r.category,
      kind: r.kind,
      engineLinked: r.kind !== 'CATALOG',
      status: r.status,
      vetStatus: r.vetStatus,
      priceTkPerKg: Number(r.priceTkPerKg),
      costTkPerKg: decimalOrNull(r.costTkPerKg),
      revision: r.revision,
      archived: r.archivedAt !== null,
      updatedAt: r.updatedAt.toISOString(),
    })),
    total,
    page,
    pageSize,
    stats: { total: totalLive, active, disabled, vetApproved, engine, archived },
    categories: cats.map((c) => ({ category: c.category, count: c._count._all })),
  };
}

/** One product with every detail (recipe, steps, guide, dose tables). */
export async function getPdProduct(
  code: string
): Promise<(PdResolvedProduct & { archived: boolean }) | null> {
  await ensureBuiltinRows();
  const row = await getPrisma().pdCatalogProduct.findUnique({ where: { code } });
  if (!row) return null;
  return {
    ...resolvePdProduct(code, { version: 1, items: { [code]: profileOf(row) }, audit: [] }),
    archived: row.archivedAt !== null,
  };
}

export async function listPdAudit(code?: string, limit = 200): Promise<PdAuditEntry[]> {
  const rows = await getPrisma().pdCatalogProductAudit.findMany({
    where: code ? { productCode: code } : {},
    orderBy: { createdAt: 'desc' },
    take: Math.min(500, limit),
  });
  return rows.map((r) => ({
    at: r.createdAt.toISOString(),
    actorId: r.actorUserId ?? '',
    code: r.productCode,
    action: r.action as PdAuditEntry['action'],
    reason: r.reason ?? '',
    change: describePdChange(
      Array.isArray(r.changedFields) ? (r.changedFields as string[]) : [],
      r.action === 'VET_APPROVE'
    ),
  }));
}

// ---------- ingredient management (admin): limits, manual nutrition, new items — `Setting` row, no migration ----------

const INGREDIENT_CONFIG_KEY = 'feed.ingredient.config';

export async function getIngredientConfig(): Promise<IngredientConfig> {
  const row = await getPrisma().setting.findUnique({ where: { key: INGREDIENT_CONFIG_KEY } });
  return normaliseConfig(row?.valueJson ?? null);
}

/** Names of every published catalogue ingredient, for the duplicate check. */
async function catalogueIdentities(): Promise<IdentityRow[]> {
  const rows = await getPrisma().vkFeedIngredient.findMany({
    where: { version: { status: 'PUBLISHED' } },
    select: { ingredientCode: true, localNamesBn: true, localNamesEn: true },
  });
  return rows.map((r) => ({
    code: r.ingredientCode,
    names: [...r.localNamesBn, ...r.localNamesEn],
  }));
}

async function catalogueCodes(): Promise<Set<string>> {
  const rows = await getPrisma().vkFeedIngredient.findMany({
    where: { version: { status: 'PUBLISHED' } },
    select: { ingredientCode: true },
  });
  return new Set(rows.map((r) => r.ingredientCode));
}

/** Read-modify-write of the config under an advisory lock, so two admins cannot overwrite each other. */
async function mutateIngredientConfig<T>(
  fn: (cfg: IngredientConfig) => RepoResult<T> | Promise<RepoResult<T>>
): Promise<RepoResult<T>> {
  return getPrisma().$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${INGREDIENT_CONFIG_KEY}))`;
    const row = await tx.setting.findUnique({ where: { key: INGREDIENT_CONFIG_KEY } });
    const cfg = normaliseConfig(row?.valueJson ?? null);
    const res = await fn(cfg);
    if (!res.ok) return res;
    cfg.audit = cfg.audit.slice(-MAX_AUDIT_ENTRIES);
    const json = cfg as unknown as Prisma.InputJsonValue;
    await tx.setting.upsert({
      where: { key: INGREDIENT_CONFIG_KEY },
      create: { key: INGREDIENT_CONFIG_KEY, valueJson: json },
      update: { valueJson: json },
    });
    return res;
  });
}

const cleanProfile = (p: IngredientProfile, actorId: string): IngredientProfile => {
  const out: IngredientProfile = {
    code: p.code,
    updatedAt: new Date().toISOString(),
    updatedBy: actorId,
  };
  if (p.custom) out.custom = true;
  if (p.status) out.status = p.status;
  if (p.nameBn?.trim()) out.nameBn = p.nameBn.trim();
  if (p.nameEn?.trim()) out.nameEn = p.nameEn.trim();
  if (p.klass) out.klass = p.klass;
  if (p.composition && Object.keys(p.composition).length > 0) out.composition = p.composition;
  if (p.evidence) out.evidence = p.evidence;
  if (p.sourceNote?.trim()) out.sourceNote = p.sourceNote.trim();
  if (p.limits && Object.keys(p.limits).length > 0) out.limits = p.limits;
  if (p.noteBn?.trim()) out.noteBn = p.noteBn.trim();
  if (p.shortName?.trim()) out.shortName = p.shortName.trim();
  if (p.chemicalFormula?.trim()) out.chemicalFormula = p.chemicalFormula.trim();
  if (p.categoryLabel?.trim()) out.categoryLabel = p.categoryLabel.trim();
  if (p.primaryFunction?.trim()) out.primaryFunction = p.primaryFunction.trim();
  if (p.primaryFunctionBn?.trim()) out.primaryFunctionBn = p.primaryFunctionBn.trim();
  if (p.aliases && p.aliases.length > 0)
    out.aliases = p.aliases.map((a) => a.trim()).filter(Boolean);
  if (p.selection) out.selection = p.selection;
  if (p.compositionRange && Object.keys(p.compositionRange).length > 0)
    out.compositionRange = p.compositionRange;
  return out;
};

/** Creates a new admin ingredient (`mode` create) or sets the override of a catalogue item (`mode` update). Always audited. */
export async function saveIngredientProfile(
  actorId: string,
  profile: IngredientProfile,
  reason: string,
  mode: 'create' | 'update'
): Promise<RepoResult<IngredientProfile>> {
  if (!reason || reason.trim().length < 3)
    return fail(422, 'REASON_REQUIRED', 'পরিবর্তনের কারণ লিখুন');
  const codes = await catalogueCodes();
  const catalogueIds = await catalogueIdentities();
  return mutateIngredientConfig((cfg) => {
    const before = cfg.items[profile.code];
    // The admin form only knows the basic fields; the descriptive ones (short name, formula, MANUAL selection, aliases, ranges)
    // are kept from the saved profile unless the request sends them, so an ordinary edit never silently drops them.
    const KEEP = [
      'shortName',
      'chemicalFormula',
      'categoryLabel',
      'primaryFunction',
      'primaryFunctionBn',
      'aliases',
      'selection',
      'compositionRange',
    ] as const;
    const kept: Partial<IngredientProfile> = {};
    if (mode === 'update' && before)
      for (const k of KEEP)
        if (profile[k] === undefined && before[k] !== undefined)
          (kept as Record<string, unknown>)[k] = before[k];
    const incoming: IngredientProfile =
      mode === 'create'
        ? { ...profile, custom: true }
        : { ...kept, ...profile, ...(before?.custom ? { custom: true } : {}) };
    if (mode === 'create' && before) return fail(409, 'ALREADY_EXISTS', 'এই কোডে উপাদান আগেই আছে');
    if (mode === 'update' && incoming.custom !== true && !codes.has(incoming.code))
      return fail(404, 'NOT_FOUND', 'উপাদান পাওয়া যায়নি');
    if (mode === 'update' && incoming.custom === true && !before)
      return fail(404, 'NOT_FOUND', 'উপাদান পাওয়া যায়নি');
    const problems = validateProfile(incoming, codes);
    if (problems.length > 0) return fail(422, 'INVALID_PROFILE', problems.join('; '));
    // a second record of something that already exists (same code / name / alias / formula) is refused — in the catalogue or among admin items
    const others: IdentityRow[] = [
      ...catalogueIds,
      ...Object.values(cfg.items)
        .filter((i) => i.code !== incoming.code)
        .map((i) => ({
          code: i.code,
          names: [i.nameBn, i.nameEn, i.shortName, ...(i.aliases ?? [])].filter(
            (x): x is string => !!x
          ),
          formula: i.chemicalFormula,
        })),
    ];
    const dupes = findDuplicateIdentity(incoming, others);
    if (mode === 'create' && dupes.length > 0)
      return fail(409, 'DUPLICATE_INGREDIENT', dupes.join('; '));
    const cleaned = cleanProfile(incoming, actorId);
    cfg.items[cleaned.code] = cleaned;
    const disabling = cleaned.status === 'DISABLED' && before?.status !== 'DISABLED';
    const enabling = before?.status === 'DISABLED' && cleaned.status !== 'DISABLED';
    cfg.audit.push({
      at: cleaned.updatedAt as string,
      actorId,
      code: cleaned.code,
      action: mode === 'create' ? 'CREATE' : disabling ? 'DISABLE' : enabling ? 'ENABLE' : 'UPDATE',
      reason: reason.trim(),
      change: describeChange(before, cleaned),
    });
    return { ok: true, data: cleaned };
  });
}

/** Removes the override of a catalogue item (back to defaults) or deletes an admin-created item. */
export async function revertIngredientProfile(
  actorId: string,
  code: string,
  reason: string
): Promise<RepoResult<{ code: string; deleted: boolean }>> {
  if (!reason || reason.trim().length < 3)
    return fail(422, 'REASON_REQUIRED', 'পরিবর্তনের কারণ লিখুন');
  return mutateIngredientConfig((cfg) => {
    const before = cfg.items[code];
    if (!before) return fail(404, 'NOT_FOUND', 'এই উপাদানের কোনো ওভাররাইড নেই');
    delete cfg.items[code];
    cfg.audit.push({
      at: new Date().toISOString(),
      actorId,
      code,
      action: before.custom ? 'DELETE' : 'REVERT',
      reason: reason.trim(),
      change: describeChange(before, undefined),
    });
    return { ok: true, data: { code, deleted: before.custom === true } };
  });
}

export async function listIngredientAudit(code?: string) {
  const cfg = await getIngredientConfig();
  const rows = code ? cfg.audit.filter((a) => a.code === code) : cfg.audit;
  return [...rows].reverse().slice(0, 200);
}

const evidenceOf = (attrs: unknown): 'VERIFIED' | 'PROXY' | 'UNVERIFIED' | null => {
  if (!Array.isArray(attrs)) return null;
  for (const a of attrs) {
    if (a === 'EVIDENCE:VERIFIED') return 'VERIFIED';
    if (a === 'EVIDENCE:PROXY') return 'PROXY';
    if (a === 'EVIDENCE:UNVERIFIED') return 'UNVERIFIED';
  }
  return null;
};

/** Everything the admin needs to manage one ingredient: defaults, effective values, limits, price, state. */
export async function listIngredientAdminRows(regionKey = '') {
  const prisma = getPrisma();
  const [config, rows, prices] = await Promise.all([
    getIngredientConfig(),
    prisma.vkFeedIngredient.findMany({
      where: { version: { status: 'PUBLISHED' } },
      orderBy: { ingredientCode: 'asc' },
    }),
    prisma.feedPriceMain.findMany({ where: { regionKey: { in: ['', regionKey] } } }),
  ]);
  const price = new Map(pickRegionalPrices(prices, regionKey).map((r) => [r.ingredientCode, r]));
  const priceView = (code: string) => {
    const r = price.get(code);
    if (!r) return null;
    return {
      priceBdtPerKg: num(r.priceBdtPerKg),
      confirmedAt: r.confirmedAt.toISOString(),
      stale: Date.now() - r.confirmedAt.getTime() > 45 * 86_400_000,
    };
  };
  const n = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
  const items = rows.map((r) => {
    const prof = config.items[r.ingredientCode];
    const base = {
      dmPercent: Number(r.dmPercent),
      cpPercent: n(r.cpPercent),
      tdnPercent: n(r.tdnPercent),
      ndfPercent: n(r.ndfPercent),
      adfPercent: n(r.adfPercent),
      meValueMjPerKg: n(r.meValueMjPerKg),
      caPercent: n(r.caPercent),
      pPercent: n(r.pPercent),
    };
    const baseEvidence = evidenceOf(r.sourceAttributionsJson);
    const usableByDefault = isEngineUsableIngredient(r.sourceAttributionsJson);
    return {
      code: r.ingredientCode,
      custom: false,
      nameBn: prof?.nameBn ?? r.localNamesBn[0] ?? r.ingredientCode,
      nameEn: prof?.nameEn ?? r.localNamesEn[0] ?? null,
      klass: prof?.klass ?? null,
      effectiveKlass:
        prof?.klass ??
        classifyIngredient(r.ingredientCode, base.dmPercent, base.cpPercent, base.ndfPercent),
      status: prof?.status ?? 'ACTIVE',
      engineUsable:
        (prof?.status ?? 'ACTIVE') === 'ACTIVE' &&
        (usableByDefault || (prof?.composition !== undefined && prof?.evidence !== undefined)),
      baseEvidence,
      baseComposition: base,
      composition: { ...base, ...(prof?.composition ?? {}) },
      overridden: prof !== undefined,
      evidence: prof?.evidence ?? baseEvidence,
      sourceNote: prof?.sourceNote ?? null,
      limits: prof?.limits ?? null,
      noteBn: prof?.noteBn ?? null,
      price: priceView(r.ingredientCode),
      updatedAt: prof?.updatedAt ?? null,
      updatedBy: prof?.updatedBy ?? null,
    };
  });
  const custom = Object.values(config.items)
    .filter((p) => p.custom)
    .map((p) => ({
      code: p.code,
      custom: true,
      nameBn: p.nameBn ?? p.code,
      nameEn: p.nameEn ?? null,
      klass: p.klass ?? null,
      effectiveKlass: p.klass ?? 'ENERGY_CONCENTRATE',
      status: p.status ?? 'ACTIVE',
      engineUsable: (p.status ?? 'ACTIVE') === 'ACTIVE',
      baseEvidence: null,
      baseComposition: null,
      composition: p.composition ?? {},
      overridden: true,
      evidence: p.evidence ?? null,
      sourceNote: p.sourceNote ?? null,
      limits: p.limits ?? null,
      noteBn: p.noteBn ?? null,
      price: priceView(p.code),
      updatedAt: p.updatedAt ?? null,
      updatedBy: p.updatedBy ?? null,
    }));
  return [...items, ...custom];
}

// ---------------------------------------------------------------- supplier COA / batch specs

const specView = (r: {
  id: string;
  ingredientCode: string;
  scope: string;
  supplierCode: string;
  supplierName: string;
  batchNo: string | null;
  composition: unknown;
  coaRef: string;
  analysedOn: string | null;
  validFrom: string | null;
  validUntil: string | null;
  status: string;
  note: string | null;
}): IngredientSpec => ({
  id: r.id,
  ingredientCode: r.ingredientCode,
  scope: r.scope === 'BATCH' ? 'BATCH' : 'SUPPLIER',
  supplierCode: r.supplierCode,
  supplierName: r.supplierName,
  batchNo: r.batchNo,
  composition: (r.composition ?? {}) as IngredientSpec['composition'],
  coaRef: r.coaRef,
  analysedOn: r.analysedOn,
  validFrom: r.validFrom,
  validUntil: r.validUntil,
  status: r.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
  note: r.note,
});

export async function listIngredientSpecs(
  codes?: string[],
  includeArchived = false
): Promise<IngredientSpec[]> {
  const rows = await getPrisma().feedIngredientSpec.findMany({
    where: {
      ...(codes && codes.length > 0 ? { ingredientCode: { in: codes } } : {}),
      ...(includeArchived ? {} : { status: 'ACTIVE' }),
    },
    orderBy: [{ ingredientCode: 'asc' }, { scope: 'asc' }, { createdAt: 'desc' }],
  });
  return rows.map(specView);
}

export type IngredientSpecInput = Omit<IngredientSpec, 'id' | 'status'>;

/** Adds a COA spec (supplier or batch) to an existing ingredient. The same supplier / batch is replaced only through `archive` first — history is never overwritten. */
export async function createIngredientSpec(
  actorId: string,
  input: IngredientSpecInput
): Promise<RepoResult<IngredientSpec>> {
  const problems = validateSpec(input);
  if (problems.length > 0) return fail(422, 'INVALID_SPEC', problems.join('; '));
  const prisma = getPrisma();
  const codes = await catalogueCodes();
  const cfg = await getIngredientConfig();
  if (!codes.has(input.ingredientCode) && !cfg.items[input.ingredientCode]?.custom)
    return fail(404, 'NOT_FOUND', 'উপাদান পাওয়া যায়নি');
  const batchKey = input.scope === 'BATCH' ? (input.batchNo ?? '') : '';
  const clash = await prisma.feedIngredientSpec.findFirst({
    where: {
      ingredientCode: input.ingredientCode,
      scope: input.scope,
      supplierCode: input.supplierCode ?? '',
      batchKey,
      status: 'ACTIVE',
    },
    select: { id: true },
  });
  if (clash)
    return fail(
      409,
      'DUPLICATE_SPEC',
      'এই সরবরাহকারী/ব্যাচের COA আগেই আছে — আগেরটি আর্কাইভ করে নতুনটি দিন'
    );
  try {
    const row = await prisma.feedIngredientSpec.create({
      data: {
        ingredientCode: input.ingredientCode,
        scope: input.scope,
        supplierCode: input.supplierCode ?? '',
        supplierName: input.supplierName.trim(),
        batchNo: input.scope === 'BATCH' ? input.batchNo : null,
        batchKey,
        composition: input.composition as Prisma.InputJsonValue,
        coaRef: input.coaRef.trim(),
        analysedOn: input.analysedOn,
        validFrom: input.validFrom,
        validUntil: input.validUntil,
        note: input.note,
        createdByUserId: actorId,
        updatedByUserId: actorId,
      },
    });
    return { ok: true, data: specView(row) };
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002')
      return fail(
        409,
        'DUPLICATE_SPEC',
        'এই সরবরাহকারী/ব্যাচের COA আগেই আছে — আগেরটি আর্কাইভ করে নতুনটি দিন'
      );
    throw e;
  }
}

export async function archiveIngredientSpec(
  actorId: string,
  id: string
): Promise<RepoResult<IngredientSpec>> {
  const prisma = getPrisma();
  const before = await prisma.feedIngredientSpec.findUnique({ where: { id } });
  if (!before) return fail(404, 'NOT_FOUND', 'COA পাওয়া যায়নি');
  // archived rows keep their unique key, so a corrected COA is created under a new batch / supplier key only after the old one is freed
  const row = await prisma.feedIngredientSpec.update({
    where: { id },
    data: {
      status: 'ARCHIVED',
      batchKey: `${before.batchKey}~${Date.now().toString(36)}`.slice(0, 64),
      updatedByUserId: actorId,
    },
  });
  return { ok: true, data: specView(row) };
}
