/**
 * One bull, everything the company needs to decide about it.
 *
 * The bull register, the catalogue, central stock, the field-team holdings and the usage rollup were five
 * screens answering one question between them, and none of them could answer it: "Gyr-42 — what do we sell it
 * as, how much of it do we hold, where is the rest, what is it doing, and is anything wrong?"
 *
 * This module builds that row. It reads, it never writes, and it composes the same predicates the existing
 * screens use so a number here cannot disagree with the number there:
 *
 *   - central stock is `CompanyBatchStock.balance` for **this** organisation (the company ledger), never the
 *     provider-wide total;
 *   - in-field holdings are live technician lots for batches **this** organisation issued
 *     (`semenBatch.stockIssues.some({ organizationId })`), which is what stops another company's straws
 *     appearing as "our stock in the field";
 *   - 30-day usage is `AiServiceRecord.strawCount` summed over the provider's own records, so a batch the
 *     technician reports but no company owns still counts as usage;
 *   - a listing is bookable when it is active **and** approved, the exact pair the technician catalogue filters
 *     on.
 *
 * Open alerts are counted for the organisation, not per bull: `SemenStockAlert` carries a free-text `subject`
 * and a dedupe key, no bull or batch column, so attributing an alert to a bull would be string matching dressed
 * as data. The response says so in `alertsAttributableToBull` rather than leaving a reader to guess why the
 * number does not move per row.
 */
import { Prisma, SemenStockAlertState } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import type { SvcOk } from './organization.service.js';
import { recordPortalAccess } from './portal-audit.js';
import { ownBull, semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';
import { listChangeQueue, type AdminQueueRow } from './semen-changes.service.js';
import { listingsByBullForProvider, templateListingsForBulls, type TemplateListing } from './semen-template-bull.service.js';

/** A cap that keeps one giant provider from turning this read into a table scan of everything. */
const MAX_BULLS = 500;
const MAX_BATCHES = 1_000;
const MAX_TEMPLATES = 500;
const MAX_LINKS = 500;
const MAX_LOT_ROWS = 5_000;
const EXPIRY_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

export type BullControlState = 'OK' | 'EXPIRING' | 'EMPTY_IN_FIELD' | 'OUT_OF_STOCK';

export type BullControlHolder = {
  linkId: string;
  technicianName: string | null;
  internalCode: string | null;
  onHand: number;
};

export type BullControlBatch = {
  batchId: string;
  batchNo: string;
  status: string;
  expiresOn: string | null;
  central: number;
  inField: number;
  expiringIn30: number;
  used30d: number;
  holders: BullControlHolder[];
};

export type BullControlRow = {
  bullId: string | null;
  bullCode: string | null;
  bullName: string | null;
  bullNameBn: string | null;
  bullStatus: string | null;
  breedName: string | null;
  semenType: string | null;
  /** The catalogue side: what this bull is sold as, at what price, and whether it can be booked today. */
  templates: TemplateListing[];
  /** The stock side, one row per batch. */
  batches: BullControlBatch[];
  central: number;
  inField: number;
  expiringIn30: number;
  used30d: number;
  state: BullControlState;
  /** Distinct from `state`: a bull can hold stock and still be unsellable for want of an approved listing. */
  listed: boolean;
  bookable: boolean;
};

export type BullControlView = {
  rows: BullControlRow[];
  /** Batches with no bull. These straws are real and countable but belong to no per-bull row above. */
  unassigned: BullControlRow | null;
  openAlerts: number;
  alertsAttributableToBull: false;
  /** True when the provider has more bulls than one read will return; `rows` is a prefix. */
  truncated: boolean;
  /**
   * Listings of this provider that belong to no bull yet. Only the single-bull read fills this, because that is
   * the only screen with a "link this listing" control; the register leaves it empty.
   */
  linkableTemplates: LinkableTemplate[];
};

export type LinkableTemplate = {
  templateId: string;
  internalName: string;
  approvalStatus: string;
  bookable: boolean;
};

const iso = (value: Date | null): string | null => value?.toISOString() ?? null;
const daysBetween = (future: Date, from: Date): number => Math.ceil((future.getTime() - from.getTime()) / DAY_MS);

export type BatchRow = {
  id: string;
  batchNo: string;
  status: string;
  expiresOn: Date | null;
  bullId: string | null;
  /** Optional: only the cross-provider register's batch fetch selects this; the per-company path doesn't need it. */
  semenProviderId?: string;
};

export function stateOf(central: number, inField: number, expiringIn30: number): BullControlState {
  if (central <= 0 && inField <= 0) return 'OUT_OF_STOCK';
  if (expiringIn30 > 0) return 'EXPIRING';
  return inField <= 0 ? 'EMPTY_IN_FIELD' : 'OK';
}

/**
 * What a stock read is narrowed to.
 *
 * `organizationId: null` means "count every company on this provider", which is what the cross-provider admin
 * register shows. It is the same arithmetic either way — only the two predicates that name an organisation
 * (central stock rows, and the issue that put straws in a technician's fridge) change, so there is one
 * implementation rather than two that could drift apart.
 */
export type StockScope = { organizationId: string | null; semenProviderId: string };

/** Everything the stock half of the row needs, read once for the whole page. */
export async function stockIndex(scope: StockScope, batchIds: string[]) {
  const prisma = getPrisma();
  if (batchIds.length === 0) {
    return {
      central: new Map<string, number>(),
      lots: [] as Array<{ semenBatchId: string | null; currentQuantity: number; reservedQuantity: number; expiryDate: Date | null; technicianId: string }>,
      holderByTechnician: new Map<string, { linkId: string; technicianName: string | null; internalCode: string | null }>(),
      used: new Map<string, number>(),
    };
  }

  const central = new Map<string, number>();
  const stocks = scope.organizationId
    ? await prisma.companyBatchStock.findMany({
        where: { organizationId: scope.organizationId, batchId: { in: batchIds } },
        select: { batchId: true, balance: true },
      })
    : await prisma.companyBatchStock.groupBy({
        by: ['batchId'],
        where: { batchId: { in: batchIds } },
        _sum: { balance: true },
      });
  for (const row of stocks) {
    central.set(row.batchId, '_sum' in row ? (row._sum.balance ?? 0) : row.balance);
  }

  const links = await prisma.companyTechnicianLink.findMany({
    where: scope.organizationId
      ? { organizationId: scope.organizationId }
      : { organization: { semenProviderId: scope.semenProviderId } },
    take: MAX_LINKS,
    select: { id: true, internalCode: true, aiTechnicianId: true, technician: { select: { displayName: true } } },
  });

  const technicianIds = links.map((link) => link.aiTechnicianId);
  const [lots, used] = await Promise.all([
    technicianIds.length === 0
      ? Promise.resolve([])
      : prisma.technicianSemenInventory.findMany({
          where: {
            isActive: true,
            semenBatchId: { in: batchIds },
            aiTechnicianService: { aiTechnicianId: { in: technicianIds } },
            semenBatch: {
              stockIssues: {
                some: scope.organizationId
                  ? { organizationId: scope.organizationId }
                  : { organization: { semenProviderId: scope.semenProviderId } },
              },
            },
          },
          take: MAX_LOT_ROWS,
          select: {
            semenBatchId: true,
            currentQuantity: true,
            reservedQuantity: true,
            expiryDate: true,
            aiTechnicianService: { select: { aiTechnicianId: true } },
          },
        }),
    prisma.aiServiceRecord.groupBy({
      by: ['semenBatchId'],
      where: {
        semenBatchId: { in: batchIds },
        semenProviderId: scope.semenProviderId,
        serviceDate: { gte: new Date(Date.now() - 30 * DAY_MS) },
      },
      _sum: { strawCount: true },
    }),
  ]);

  return {
    central,
    lots: lots.map((lot) => ({
      semenBatchId: lot.semenBatchId,
      currentQuantity: lot.currentQuantity,
      reservedQuantity: lot.reservedQuantity,
      expiryDate: lot.expiryDate,
      technicianId: lot.aiTechnicianService.aiTechnicianId,
    })),
    holderByTechnician: new Map(
      links.map((link) => [
        link.aiTechnicianId,
        { linkId: link.id, technicianName: link.technician.displayName, internalCode: link.internalCode },
      ]),
    ),
    used: new Map(used.map((row) => [row.semenBatchId ?? '', row._sum.strawCount ?? 0])),
  };
}

type StockIndex = Awaited<ReturnType<typeof stockIndex>>;

export function batchRows(batches: BatchRow[], index: StockIndex): BullControlBatch[] {
  const now = new Date();
  return batches.map((batch) => {
    const batchLots = index.lots.filter((lot) => lot.semenBatchId === batch.id);
    const holders: BullControlHolder[] = batchLots
      .map((lot) => {
        const holder = index.holderByTechnician.get(lot.technicianId);
        return {
          linkId: holder?.linkId ?? '',
          technicianName: holder?.technicianName ?? null,
          internalCode: holder?.internalCode ?? null,
          onHand: Math.max(0, lot.currentQuantity - lot.reservedQuantity),
        };
      })
      .filter((holder) => holder.onHand > 0 && holder.linkId)
      .sort((a, b) => b.onHand - a.onHand);

    const expiringIn30 = batchLots
      .filter((lot) => {
        const expiry = batch.expiresOn ?? lot.expiryDate;
        return expiry !== null && daysBetween(expiry, now) <= EXPIRY_WINDOW_DAYS;
      })
      .reduce((sum, lot) => sum + Math.max(0, lot.currentQuantity - lot.reservedQuantity), 0);

    return {
      batchId: batch.id,
      batchNo: batch.batchNo,
      status: batch.status,
      expiresOn: iso(batch.expiresOn),
      central: index.central.get(batch.id) ?? 0,
      inField: holders.reduce((sum, holder) => sum + holder.onHand, 0),
      expiringIn30,
      used30d: index.used.get(batch.id) ?? 0,
      holders,
    };
  });
}

function rollUp(
  identity: Omit<BullControlRow, 'templates' | 'batches' | 'central' | 'inField' | 'expiringIn30' | 'used30d' | 'state' | 'listed' | 'bookable'>,
  batches: BullControlBatch[],
  templates: TemplateListing[],
): BullControlRow {
  const central = batches.reduce((sum, batch) => sum + batch.central, 0);
  const inField = batches.reduce((sum, batch) => sum + batch.inField, 0);
  const expiringIn30 = batches.reduce((sum, batch) => sum + batch.expiringIn30, 0);
  const used30d = batches.reduce((sum, batch) => sum + batch.used30d, 0);
  return {
    ...identity,
    templates,
    batches,
    central,
    inField,
    expiringIn30,
    used30d,
    state: stateOf(central, inField, expiringIn30),
    listed: templates.length > 0,
    bookable: templates.some((template) => template.bookable),
  };
}

const bullSelect = {
  id: true,
  code: true,
  name: true,
  nameBn: true,
  status: true,
  semenType: true,
  breedId: true,
} as const;

type BullRecord = Prisma.SemenBullGetPayload<{ select: typeof bullSelect }>;

const identityOf = (bull: BullRecord, breedName: string | null) => ({
  bullId: bull.id,
  bullCode: bull.code,
  bullName: bull.name,
  bullNameBn: bull.nameBn,
  bullStatus: String(bull.status),
  breedName,
  semenType: bull.semenType,
});

/** Breed names, one query for the whole page. `SemenBull.breedId` is a plain column, not a relation. */
async function breedNames(ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await getPrisma().livestockBreed.findMany({
    where: { id: { in: wanted } },
    select: { id: true, nameEn: true, nameBn: true },
  });
  return new Map(rows.map((row) => [row.id, row.nameBn ?? row.nameEn]));
}

async function openAlertCount(scope: SemenScope): Promise<number> {
  return getPrisma().semenStockAlert.count({
    where: { organizationId: scope.organizationId, state: SemenStockAlertState.OPEN },
  });
}

/** Batch rows for one provider, split into "these have a bull" and the orphan bucket. */
async function batchesFor(scope: SemenScope, bullId: string | null): Promise<BatchRow[]> {
  return getPrisma().semenBatch.findMany({
    where: { semenProviderId: scope.semenProviderId, bullId },
    orderBy: [{ batchNo: 'asc' }],
    take: MAX_BATCHES,
    select: { id: true, batchNo: true, status: true, expiresOn: true, bullId: true },
  });
}

/**
 * This provider's listings that name no bull. They are what the "link a listing" control offers — a listing
 * already under another bull is not a candidate, so it never appears in two bulls' link menus at once.
 */
async function linkableTemplatesFor(scope: SemenScope): Promise<LinkableTemplate[]> {
  const rows = await getPrisma().semenServiceTemplate.findMany({
    where: { semenProviderId: scope.semenProviderId, bullId: null },
    orderBy: [{ internalName: 'asc' }],
    take: MAX_TEMPLATES,
    select: { id: true, internalName: true, approvalStatus: true, isActive: true },
  });
  return rows.map((row) => ({
    templateId: row.id,
    internalName: row.internalName,
    approvalStatus: row.approvalStatus,
    bookable: row.isActive && row.approvalStatus === 'APPROVED',
  }));
}

/**
 * The single-bull view — what the row action on the bull register and the "open bull" link on the admin panel
 * land on. A foreign bull id is a 404, exactly like every other scoped lookup on this surface.
 */
export async function bullControl(
  scope: SemenScope,
  bullId: string,
  request?: Request,
): Promise<SvcOk<BullControlView> | SemenFail> {
  const owned = await ownBull(scope, bullId);
  if (!owned) return semenNotFound('ষাঁড়');

  const bull = await getPrisma().semenBull.findFirst({
    where: { id: bullId, semenProviderId: scope.semenProviderId },
    select: bullSelect,
  });
  if (!bull) return semenNotFound('ষাঁড়');

  const [batches, breeds] = await Promise.all([batchesFor(scope, bull.id), breedNames([bull.breedId])]);
  const [index, templates, alerts] = await Promise.all([
    stockIndex(scope, batches.map((batch) => batch.id)),
    templateListingsForBulls(scope, [bull.id]),
    openAlertCount(scope),
  ]);

  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'bull-control',
    filters: { bullId: bull.id } as Prisma.InputJsonValue,
    rowCount: 1,
    ...(request ? { request } : {}),
  });

  const row = rollUp(
    identityOf(bull, bull.breedId ? (breeds.get(bull.breedId) ?? null) : null),
    batchRows(batches, index),
    templates.get(bull.id) ?? [],
  );
  const linkableTemplates = await linkableTemplatesFor(scope);
  return {
    ok: true,
    value: {
      rows: [row],
      unassigned: null,
      openAlerts: alerts,
      alertsAttributableToBull: false,
      truncated: false,
      linkableTemplates,
    },
  };
}

/**
 * The whole register, one row per bull.
 *
 * `unassigned` is not decoration: a provider that has not linked its listings yet has batches whose straws are
 * counted by no row above, and hiding that bucket would make the totals look like a stock loss.
 */
export async function bullControlList(
  scope: SemenScope,
  filters: { q?: string; state?: BullControlState } = {},
  request?: Request,
): Promise<SvcOk<BullControlView> | SemenFail> {
  const prisma = getPrisma();
  const search = filters.q?.trim();

  const bullWhere: Prisma.SemenBullWhereInput = {
    semenProviderId: scope.semenProviderId,
    ...(search
      ? {
          OR: [
            { code: { contains: search, mode: 'insensitive' } },
            { name: { contains: search, mode: 'insensitive' } },
            { nameBn: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const bulls = await prisma.semenBull.findMany({
    where: bullWhere,
    orderBy: [{ code: 'asc' }],
    take: MAX_BULLS + 1,
    select: bullSelect,
  });
  const truncated = bulls.length > MAX_BULLS;
  const page = truncated ? bulls.slice(0, MAX_BULLS) : bulls;

  const [allBatches, alerts] = await Promise.all([
    prisma.semenBatch.findMany({
      where: { semenProviderId: scope.semenProviderId },
      orderBy: [{ batchNo: 'asc' }],
      take: MAX_BATCHES,
      select: { id: true, batchNo: true, status: true, expiresOn: true, bullId: true },
    }),
    openAlertCount(scope),
  ]);

  const index = await stockIndex(scope, allBatches.map((batch) => batch.id));
  const templates = await templateListingsForBulls(scope, page.map((bull) => bull.id));
  const breeds = await breedNames(page.map((bull) => bull.breedId));

  const byBatch = new Map<string, BullControlBatch>(batchRows(allBatches, index).map((row) => [row.batchId, row]));
  const batchesOf = (bullId: string | null): BullControlBatch[] =>
    allBatches.filter((batch) => batch.bullId === bullId).map((batch) => byBatch.get(batch.id)!);

  let rows = page.map((bull) =>
    rollUp(
      identityOf(bull, bull.breedId ? (breeds.get(bull.breedId) ?? null) : null),
      batchesOf(bull.id),
      templates.get(bull.id) ?? [],
    ),
  );
  if (filters.state) rows = rows.filter((row) => row.state === filters.state);

  const orphanBatches = batchesOf(null);
  const unassigned =
    orphanBatches.length === 0
      ? null
      : rollUp(
          {
            bullId: null,
            bullCode: null,
            bullName: null,
            bullNameBn: null,
            bullStatus: null,
            breedName: null,
            semenType: null,
          },
          orphanBatches,
          [],
        );

  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'bull-control',
    filters: { ...filters } as Prisma.InputJsonValue,
    rowCount: rows.length,
    ...(request ? { request } : {}),
  });

  return {
    ok: true,
    value: { rows, unassigned, openAlerts: alerts, alertsAttributableToBull: false, truncated, linkableTemplates: [] },
  };
}

// ── the cross-provider admin register ───────────────────────────────────────────────────────────────────────

/** Which slice of the register the admin asked for. Everything else (provider, search) is a plain filter. */
export const BULL_REGISTER_FILTERS = ['all', 'active', 'pending', 'no_template', 'retired'] as const;
export type BullRegisterFilter = (typeof BULL_REGISTER_FILTERS)[number];

export type BullRegisterRow = Omit<BullControlRow, 'batches'> & {
  semenProviderId: string;
  providerName: string;
  providerNameBn: string | null;
  breedId: string | null;
  /** The open change request for this bull, if one is waiting. Same rows the Pending tab lists. */
  pendingChangeId: string | null;
};

export type BullRegisterView = {
  rows: BullRegisterRow[];
  total: number;
  truncated: boolean;
  counts: Record<BullRegisterFilter | 'total' | 'no_stock', number>;
  providers: Array<{ id: string; name: string; nameBn: string | null; isActive: boolean }>;
  breeds: Array<{ id: string; nameBn: string; nameEn: string }>;
  /** Open bull change requests, the rows the inline approve/reject works on. */
  pending: AdminQueueRow[];
};

export type BullFormOptions = {
  providers: Array<{ id: string; name: string; nameBn: string | null; isActive: boolean }>;
  breeds: Array<{ id: string; nameBn: string; nameEn: string }>;
};

/**
 * The two dropdowns the bull form needs. Separate from `bullRegister` so opening the create form does not run the
 * whole register scan — that read touches every bull, batch and stock row on the platform.
 */
export async function bullFormOptions(): Promise<BullFormOptions> {
  const prisma = getPrisma();
  const [providers, breeds] = await Promise.all([
    prisma.semenProvider.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, nameBn: true, isActive: true },
    }),
    prisma.livestockBreed.findMany({
      where: { isActive: true },
      orderBy: [{ animalType: 'asc' }, { nameEn: 'asc' }],
      take: MAX_TEMPLATES,
      select: { id: true, nameBn: true, nameEn: true },
    }),
  ]);
  return { providers, breeds };
}

/**
 * The register central admin staff actually asked for: every bull on the platform, one row each.
 *
 * The per-company control screen answers "what does *this* company hold"; it cannot answer "where is bull 42",
 * which is the question a platform vet asks when a farmer's straw cannot be traced. So this reads across
 * providers — and because two companies can both be linked to one provider, the stock columns are provider-wide
 * (`StockScope.organizationId === null`) rather than one company's ledger. The row says so in the UI subtitle;
 * the number here is never mixed with a per-company number.
 *
 * Nothing is recounted here that `bullControlList` already counts: the batches, the stock roll-up, the listings
 * and the state all come from the same helpers above, so the two screens cannot disagree about a bull.
 */
export async function bullRegister(filters: {
  q?: string;
  semenProviderId?: string;
  filter?: BullRegisterFilter;
} = {}): Promise<SvcOk<BullRegisterView>> {
  const prisma = getPrisma();
  const search = filters.q?.trim();
  const filter: BullRegisterFilter = filters.filter ?? 'all';

  const where: Prisma.SemenBullWhereInput = {
    ...(filters.semenProviderId ? { semenProviderId: filters.semenProviderId } : {}),
    ...(search
      ? {
          OR: [
            { code: { contains: search, mode: 'insensitive' } },
            { name: { contains: search, mode: 'insensitive' } },
            { nameBn: { contains: search, mode: 'insensitive' } },
            { tagNo: { contains: search, mode: 'insensitive' } },
            { semenProvider: { name: { contains: search, mode: 'insensitive' } } },
            { semenProvider: { nameBn: { contains: search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const bulls = await prisma.semenBull.findMany({
    where,
    orderBy: [{ semenProviderId: 'asc' }, { code: 'asc' }],
    take: MAX_BULLS + 1,
    select: {
      ...bullSelect,
      semenProviderId: true,
      semenProvider: { select: { name: true, nameBn: true } },
    },
  });
  const truncated = bulls.length > MAX_BULLS;
  const page = truncated ? bulls.slice(0, MAX_BULLS) : bulls;

  const pageBullIds = page.map((bull) => bull.id);

  // A bull can carry batches or listings from a provider it no longer belongs to, after a reassignment: that
  // history is real and must not vanish from the register just because the bull's *current* provider changed.
  // So the provider set queried here is the union of every bull's current provider plus whatever provider its
  // own batches/templates were actually recorded under, not just the current ones.
  const [historicalBatchProviders, historicalTemplateProviders] =
    pageBullIds.length > 0
      ? await Promise.all([
          prisma.semenBatch.findMany({
            where: { bullId: { in: pageBullIds } },
            distinct: ['semenProviderId'],
            select: { semenProviderId: true },
          }),
          prisma.semenServiceTemplate.findMany({
            where: { bullId: { in: pageBullIds } },
            distinct: ['semenProviderId'],
            select: { semenProviderId: true },
          }),
        ])
      : [[], []];

  const providerIds = [
    ...new Set([
      ...page.map((bull) => bull.semenProviderId),
      ...historicalBatchProviders.map((row) => row.semenProviderId),
      ...historicalTemplateProviders.map((row) => row.semenProviderId),
    ]),
  ];

  const batchesByProvider = new Map<string, BatchRow[]>();
  const batchesByBull = new Map<string, BatchRow[]>();
  if (providerIds.length > 0) {
    const batches = await prisma.semenBatch.findMany({
      where: { semenProviderId: { in: providerIds } },
      orderBy: [{ batchNo: 'asc' }],
      take: MAX_BATCHES,
      select: { id: true, batchNo: true, status: true, expiresOn: true, bullId: true, semenProviderId: true },
    });
    for (const providerId of providerIds) {
      batchesByProvider.set(
        providerId,
        batches.filter((batch) => batch.semenProviderId === providerId),
      );
    }
    for (const batch of batches) {
      if (!batch.bullId) continue;
      const list = batchesByBull.get(batch.bullId) ?? [];
      list.push(batch);
      batchesByBull.set(batch.bullId, list);
    }
  }

  const indexByProvider = new Map<string, StockIndex>();
  const templatesByProvider = new Map<string, Map<string, TemplateListing[]>>();
  await Promise.all(
    providerIds.map(async (providerId) => {
      const providerBatches = batchesByProvider.get(providerId) ?? [];
      const [index, templates] = await Promise.all([
        stockIndex({ organizationId: null, semenProviderId: providerId }, providerBatches.map((batch) => batch.id)),
        // Every bull whose current OR historical provider is this one, so a reassigned bull's old listings under
        // its previous provider are still found here.
        listingsByBullForProvider(providerId, pageBullIds),
      ]);
      indexByProvider.set(providerId, index);
      templatesByProvider.set(providerId, templates);
    }),
  );

  // One bull can now have batches/templates split across more than one provider's index (its current one, plus
  // whichever provider(s) it had history under before a reassignment) — merge them. Maps are keyed by batch/
  // technician id, never by provider, so merging several providers' indices for the same bull's own batches is
  // safe: each batch's figures still come from the one provider ledger it actually belongs to.
  function mergedIndexForBull(bullBatches: BatchRow[]): StockIndex {
    const providersInvolved = new Set(bullBatches.map((batch) => batch.semenProviderId));
    const parts = [...providersInvolved]
      .filter((providerId): providerId is string => providerId != null)
      .map((providerId) => indexByProvider.get(providerId))
      .filter((part): part is StockIndex => part != null);
    if (parts.length <= 1) return parts[0] ?? indexByProvider.values().next().value!;
    return {
      central: new Map(parts.flatMap((part) => [...part.central])),
      lots: parts.flatMap((part) => part.lots),
      holderByTechnician: new Map(parts.flatMap((part) => [...part.holderByTechnician])),
      used: new Map(parts.flatMap((part) => [...part.used])),
    };
  }

  function templatesForBull(bullId: string, currentProviderId: string): TemplateListing[] {
    const seen = new Set<string>();
    const combined: TemplateListing[] = [];
    for (const providerId of new Set([currentProviderId, ...providerIds])) {
      for (const listing of templatesByProvider.get(providerId)?.get(bullId) ?? []) {
        if (seen.has(listing.templateId)) continue;
        seen.add(listing.templateId);
        combined.push(listing);
      }
    }
    return combined;
  }

  const [breedMap, changes] = await Promise.all([
    breedNames(page.map((bull) => bull.breedId)),
    listChangeQueue({}),
  ]);
  const pending = changes.value.items.filter((item) => item.targetType === 'BULL');
  const pendingByBull = new Map(pending.map((item) => [item.targetId, item.changeId]));

  const rows: BullRegisterRow[] = page.map((bull) => {
    const bullBatches = batchesByBull.get(bull.id) ?? [];
    const rolled = rollUp(
      identityOf(bull, bull.breedId ? (breedMap.get(bull.breedId) ?? null) : null),
      bullBatches.length > 0 ? batchRows(bullBatches, mergedIndexForBull(bullBatches)) : [],
      templatesForBull(bull.id, bull.semenProviderId),
    );
    return {
      ...withoutBatches(rolled),
      semenProviderId: bull.semenProviderId,
      providerName: bull.semenProvider.name,
      providerNameBn: bull.semenProvider.nameBn,
      breedId: bull.breedId,
      pendingChangeId: pendingByBull.get(bull.id) ?? null,
    };
  });

  const { providers, breeds } = await bullFormOptions();

  const countWhere = (predicate: (row: BullRegisterRow) => boolean): number => rows.filter(predicate).length;
  const shown = rows.filter(FILTER_PREDICATES[filter]);

  return {
    ok: true,
    value: {
      rows: shown,
      total: shown.length,
      truncated,
      counts: {
        total: rows.length,
        all: rows.length,
        active: countWhere(FILTER_PREDICATES.active),
        pending: countWhere(FILTER_PREDICATES.pending),
        no_template: countWhere(FILTER_PREDICATES.no_template),
        retired: countWhere(FILTER_PREDICATES.retired),
        no_stock: countWhere((row) => row.state === 'OUT_OF_STOCK'),
      },
      providers,
      breeds,
      pending,
    },
  };
}

/** The register shows one signed-off summary per bull, not its whole batch history. */
function withoutBatches(row: BullControlRow): Omit<BullControlRow, 'batches'> {
  const { batches, ...rest } = row;
  void batches;
  return rest;
}

const FILTER_PREDICATES: Record<BullRegisterFilter, (row: BullRegisterRow) => boolean> = {
  all: () => true,
  active: (row) => row.bullStatus === 'APPROVED',
  pending: (row) => row.pendingChangeId !== null,
  no_template: (row) => row.templates.length === 0,
  retired: (row) => row.bullStatus === 'RETIRED',
};
