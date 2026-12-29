/**
 * Company portal — the field-team console.
 *
 * The technicians panel used to answer one question ("is this technician linked, and how many straws do they have
 * in total?"). A company rep actually asks six:
 *
 *   who is in the field, where are they, which bull is running out, who has gone quiet, what is still in transit,
 *   and what do I do about a technician who should no longer work for us?
 *
 * Every read here goes through the same three predicates so the register, the workspace and the bull matrix can
 * never disagree with each other:
 *
 *   1. the link belongs to this organisation (`CompanyTechnicianLink.organizationId`),
 *   2. a technician's stock counts as "on hand" for this company only when the batch was issued by this company
 *      (`semenBatch.stockIssues.some({ organizationId })`) — the predicate `semen-technicians.service.ts` already
 *      used for the single aggregate number,
 *   3. only an `ACTIVE` link makes a technician visible at all, except in the register, which also shows
 *      invitations, applications and ended links because those are the rows a company has to act on.
 *
 * The writes stay inside the existing ledgers. A return is a technician-ledger `TRANSFER` out of the lot plus a
 * company-ledger `RECEIVED_BACK` in, both in one transaction, both idempotent — no endpoint touches a balance
 * directly. Suspension and removal are not writes at all: they are `SemenChangeRequest` rows that only the admin
 * plane can approve, so the company asks and the platform decides.
 */
import { z } from 'zod';

import type { SvcOk } from './organization.service.js';
import { recordAdminAudit, recordPortalAccess } from './portal-audit.js';
import { applyCompanyMovementTx } from './semen-company-stock.service.js';
import { noteMissedLookup, ownLink, semenFail, semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';
import {
  CompanyLinkStatus,
  Prisma,
  SemenChangeRequestStatus,
  SemenChangeTargetType,
  StockIssueStatus,
} from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { SemenStockError } from '../semen-stock/semen-stock.errors.js';
import { applyMovementTx } from '../semen-stock/semen-stock.service.js';

const fail = semenFail;

/** Straws at or below this count are "low": fewer than a week of field work for a working technician. */
export const LOW_STOCK_THRESHOLD = 10;
/** A lot inside this window is worth telling the company about before it is useless. */
export const EXPIRY_WINDOW_DAYS = 30;
/** No service and no issue for this long on an ACTIVE link means the technician has quietly stopped. */
export const IDLE_DAYS = 14;

/** A company with more than this many links is outside what this console was designed for; the cap is reported. */
const MAX_LINKS = 500;
const MAX_LOT_ROWS = 5_000;
const PAGE_SIZE_DEFAULT = 25;
const PAGE_SIZE_MAX = 100;
const DAY_MS = 86_400_000;

// ── shapes ────────────────────────────────────────────────────────────────────────────────────────────────

export type TechnicianRisk = 'EMPTY' | 'LOW' | 'EXPIRING' | 'IDLE' | 'DISPUTE' | 'IN_TRANSIT';

export interface TechnicianConsoleRow {
  linkId: string;
  status: string;
  internalCode: string | null;
  displayName: string | null;
  upazila: string | null;
  district: string | null;
  unionOrArea: string | null;
  technicianStatus: string;
  ratingAvg: number;
  invitedAt: string;
  appliedAt: string | null;
  acceptedAt: string | null;
  endedAt: string | null;
  applicationNote: string | null;
  note: string | null;
  strawsOnHand: number;
  reservedOnHand: number;
  bullsHeld: number;
  lowBulls: number;
  expiringStraws: number;
  services30d: number;
  lastServiceAt: string | null;
  lastIssueAt: string | null;
  lastActiveAt: string | null;
  openIssues: number;
  openIssueStraws: number;
  disputedIssues: number;
  risks: TechnicianRisk[];
}

export interface HoldingLot {
  lotId: string;
  batchId: string | null;
  batchNo: string | null;
  bullId: string | null;
  bullCode: string | null;
  bullName: string | null;
  expiresOn: string | null;
  daysToExpiry: number | null;
  onHand: number;
  reserved: number;
  used: number;
  minStockAlert: number | null;
  state: 'OK' | 'LOW' | 'EMPTY' | 'EXPIRING';
}

export interface HoldingsSummary {
  onHand: number;
  reserved: number;
  lots: HoldingLot[];
}

export interface TechnicianSummary {
  active: number;
  invited: number;
  requested: number;
  ended: number;
  suspended: number;
  oldestInviteDays: number | null;
  strawsInField: number;
  bullsOutOfStock: number;
  lowStockTechnicians: number;
  emptyTechnicians: number;
  idleTechnicians: number;
  expiringLots: number;
  expiringStraws: number;
  openConsignments: number;
  openConsignmentStraws: number;
  pendingRequests: number;
}

export interface ConsignmentRow {
  issueId: string;
  batchId: string;
  batchNo: string;
  bullCode: string | null;
  quantityIssued: number;
  quantityConfirmed: number | null;
  shortfall: number | null;
  status: string;
  issuedAt: string;
  confirmedAt: string | null;
  disputeReason: string | null;
  note: string | null;
}

export interface ActivityRow {
  serviceDate: string;
  upazila: string | null;
  breed: string | null;
  bullCode: string | null;
  batchNo: string | null;
  straws: number;
  pregnancy: 'CONFIRMED' | 'NOT_PREGNANT' | 'UNKNOWN';
}

export interface LedgerRow {
  movementId: string;
  lotId: string | null;
  type: string;
  quantityDelta: number;
  balanceAfter: number;
  reason: string;
  actorRole: string;
  createdAt: string;
}

export interface TechnicianRequestRow {
  requestId: string;
  linkId: string;
  technicianName: string | null;
  kind: string;
  reason: string;
  status: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export interface TechnicianDetail {
  link: TechnicianConsoleRow;
  identity: {
    userId: string;
    email: string | null;
    phone: string | null;
    presentAddress: string | null;
    district: string | null;
    upazila: string | null;
    unionOrArea: string | null;
    certification: string | null;
    certificateNumber: string | null;
    experienceYears: number | null;
    serviceFeeBdt: number | null;
    acceptsEmergency: boolean;
    providerStatus: string;
    technicianStatus: string;
    createdAt: string;
  };
  holdings: HoldingLot[];
  consignments: ConsignmentRow[];
  activity: ActivityRow[];
  activityTruncated: boolean;
  ledger: LedgerRow[];
  requests: TechnicianRequestRow[];
}

export interface HoldingsMatrixRow {
  bullId: string | null;
  bullCode: string | null;
  bullName: string | null;
  batchId: string;
  batchNo: string;
  expiresOn: string | null;
  central: number;
  inField: number;
  expiringIn30: number;
  used30d: number;
  holders: { linkId: string; technicianName: string | null; internalCode: string | null; onHand: number }[];
  state: 'OK' | 'OUT_OF_STOCK' | 'EXPIRING' | 'EMPTY_IN_FIELD';
}

// ── filters ───────────────────────────────────────────────────────────────────────────────────────────────

export const TECHNICIAN_STATUS_FILTERS = ['ACTIVE', 'INVITED', 'REQUESTED', 'ENDED', 'SUSPENDED'] as const;
export type TechnicianStatusFilter = (typeof TECHNICIAN_STATUS_FILTERS)[number];

const STOCK_FILTERS = ['OK', 'LOW', 'EMPTY'] as const;
const ACTIVITY_FILTERS = ['TODAY', '7D', '30D', 'IDLE_14D'] as const;

export interface TechnicianFilters {
  status?: TechnicianStatusFilter;
  q?: string;
  district?: string;
  upazila?: string;
  stock?: (typeof STOCK_FILTERS)[number];
  activity?: (typeof ACTIVITY_FILTERS)[number];
  bullId?: string;
  hasOpenIssue?: boolean;
  page?: number;
  pageSize?: number;
}

const iso = (d: Date | null | undefined): string | null => d?.toISOString() ?? null;
const daysBetween = (a: Date, b: Date): number => Math.floor((a.getTime() - b.getTime()) / DAY_MS);

// ── stock projection ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Per-technician, per-lot on-hand stock, company-scoped.
 *
 * `currentQuantity` minus `reservedQuantity` is what the technician can actually still use; reserved straws are
 * promised to a booking and stay out of every number this console shows, the same way `strawsOnHand()` counted
 * them before.
 */
export async function holdingsByTechnician(
  organizationId: string,
  technicianIds: string[],
): Promise<Map<string, HoldingsSummary>> {
  const out = new Map<string, HoldingsSummary>();
  if (technicianIds.length === 0) return out;
  const rows = await getPrisma().technicianSemenInventory.findMany({
    where: {
      isActive: true,
      aiTechnicianService: { aiTechnicianId: { in: technicianIds } },
      semenBatch: { stockIssues: { some: { organizationId } } },
    },
    take: MAX_LOT_ROWS,
    select: {
      id: true,
      currentQuantity: true,
      reservedQuantity: true,
      usedQuantity: true,
      minStockAlert: true,
      expiryDate: true,
      semenBatchId: true,
      semenBatch: {
        select: {
          batchNo: true,
          expiresOn: true,
          bullId: true,
          bull: { select: { code: true, name: true, nameBn: true } },
        },
      },
      aiTechnicianService: { select: { aiTechnicianId: true } },
    },
  });

  const now = new Date();
  for (const row of rows) {
    const technicianId = row.aiTechnicianService.aiTechnicianId;
    const onHand = Math.max(0, row.currentQuantity - row.reservedQuantity);
    const expiresOn = row.semenBatch?.expiresOn ?? row.expiryDate;
    const daysToExpiry = expiresOn ? daysBetween(expiresOn, now) : null;
    const lot: HoldingLot = {
      lotId: row.id,
      batchId: row.semenBatchId,
      batchNo: row.semenBatch?.batchNo ?? null,
      bullId: row.semenBatch?.bullId ?? null,
      bullCode: row.semenBatch?.bull?.code ?? null,
      bullName: row.semenBatch?.bull?.name ?? row.semenBatch?.bull?.nameBn ?? null,
      expiresOn: iso(expiresOn),
      daysToExpiry,
      onHand,
      reserved: row.reservedQuantity,
      used: row.usedQuantity,
      minStockAlert: row.minStockAlert,
      state: lotState(onHand, daysToExpiry),
    };
    const summary = out.get(technicianId) ?? { onHand: 0, reserved: 0, lots: [] };
    summary.lots.push(lot);
    out.set(technicianId, summary);
  }
  for (const summary of out.values()) {
    summary.onHand = summary.lots.reduce((sum, lot) => sum + lot.onHand, 0);
    summary.reserved = summary.lots.reduce((sum, lot) => sum + lot.reserved, 0);
    summary.lots.sort((a, b) => a.onHand - b.onHand || (a.batchNo ?? '').localeCompare(b.batchNo ?? ''));
  }
  return out;
}

/** One lot's state, using the technician's own alert level when they set one. */
export function lotState(onHand: number, daysToExpiry: number | null): HoldingLot['state'] {
  if (onHand <= 0) return 'EMPTY';
  if (daysToExpiry !== null && daysToExpiry <= EXPIRY_WINDOW_DAYS) return 'EXPIRING';
  if (onHand <= LOW_STOCK_THRESHOLD) return 'LOW';
  return 'OK';
}

/**
 * Every risk the register should flag for one technician, as a list rather than one winner: a technician can be low
 * and idle at the same time, and hiding one behind the other is what makes a register useless.
 */
export function deriveRisks(input: {
  status: string;
  onHand: number;
  expiringStraws: number;
  openIssues: number;
  disputedIssues: number;
  idleDays: number | null;
}): TechnicianRisk[] {
  const risks: TechnicianRisk[] = [];
  if (input.status === 'ACTIVE' || input.status === 'ENDED') {
    if (input.onHand <= 0) risks.push('EMPTY');
    else if (input.onHand <= LOW_STOCK_THRESHOLD) risks.push('LOW');
  }
  if (input.expiringStraws > 0) risks.push('EXPIRING');
  if (input.openIssues > 0) risks.push('IN_TRANSIT');
  if (input.disputedIssues > 0) risks.push('DISPUTE');
  if (input.status === 'ACTIVE' && input.idleDays !== null && input.idleDays >= IDLE_DAYS) risks.push('IDLE');
  return risks;
}

const RISK_WEIGHT: Record<TechnicianRisk, number> = {
  EMPTY: 60,
  LOW: 50,
  EXPIRING: 40,
  DISPUTE: 30,
  IN_TRANSIT: 20,
  IDLE: 10,
};

const riskScore = (risks: TechnicianRisk[]): number =>
  risks.reduce((sum, risk) => sum + RISK_WEIGHT[risk], 0);

// ── the register ─────────────────────────────────────────────────────────────────────────────────────────

export interface TechnicianListPage {
  items: TechnicianConsoleRow[];
  total: number;
  page: number;
  pageSize: number;
  truncated: boolean;
  facets: { districts: string[]; upazilas: string[] };
  counts: { active: number; invited: number; requested: number };
}

interface RawLink {
  id: string;
  status: CompanyLinkStatus;
  internalCode: string | null;
  invitedAt: Date;
  appliedAt: Date | null;
  acceptedAt: Date | null;
  endedAt: Date | null;
  applicationNote: string | null;
  note: string | null;
  aiTechnicianId: string;
  technician: {
    displayName: string | null;
    upazila: string | null;
    district: string | null;
    unionOrArea: string | null;
    status: string;
    ratingAvg: Prisma.Decimal;
  };
}

const linkSelect = {
  id: true,
  status: true,
  internalCode: true,
  invitedAt: true,
  appliedAt: true,
  acceptedAt: true,
  endedAt: true,
  applicationNote: true,
  note: true,
  aiTechnicianId: true,
  technician: {
    select: {
      displayName: true,
      upazila: true,
      district: true,
      unionOrArea: true,
      status: true,
      ratingAvg: true,
    },
  },
} as const;

export async function listTechnicianConsole(
  scope: SemenScope,
  filters: TechnicianFilters = {},
  request?: Request,
): Promise<SvcOk<TechnicianListPage> | SemenFail> {
  const prisma = getPrisma();
  const page = Math.max(1, Math.floor(filters.page ?? 1));
  const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Math.floor(filters.pageSize ?? PAGE_SIZE_DEFAULT)));

  const where: Prisma.CompanyTechnicianLinkWhereInput = { organizationId: scope.organizationId };
  if (filters.status === 'SUSPENDED') where.technician = { is: { status: 'SUSPENDED' } };
  else if (filters.status) where.status = filters.status;
  if (filters.district) where.technician = { is: { ...(where.technician?.is ?? {}), district: filters.district } };
  if (filters.upazila) where.technician = { is: { ...(where.technician?.is ?? {}), upazila: filters.upazila } };
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { internalCode: { contains: q, mode: 'insensitive' } },
      { technician: { is: { displayName: { contains: q, mode: 'insensitive' } } } },
      { technician: { is: { user: { email: { contains: q, mode: 'insensitive' } } } } },
    ];
  }

  let links = (await prisma.companyTechnicianLink.findMany({
    where,
    orderBy: [{ status: 'asc' }, { invitedAt: 'desc' }],
    take: MAX_LINKS + 1,
    select: linkSelect,
  })) as RawLink[];
  const truncated = links.length > MAX_LINKS;
  if (truncated) links = links.slice(0, MAX_LINKS);

  const technicianIds = [...new Set(links.map((l) => l.aiTechnicianId))];

  // A bull filter is a stock question, so it is resolved before the stock aggregation runs.
  if (filters.bullId) {
    const batches = await prisma.semenBatch.findMany({
      where: { bullId: filters.bullId, semenProviderId: scope.semenProviderId },
      select: { id: true },
    });
    const batchIds = batches.map((b) => b.id);
    const holders =
      batchIds.length === 0
        ? []
        : await prisma.technicianSemenInventory.findMany({
            where: {
              isActive: true,
              semenBatchId: { in: batchIds },
              currentQuantity: { gt: 0 },
              aiTechnicianService: { aiTechnicianId: { in: technicianIds } },
              semenBatch: { stockIssues: { some: { organizationId: scope.organizationId } } },
            },
            select: { aiTechnicianService: { select: { aiTechnicianId: true } } },
            take: MAX_LOT_ROWS,
          });
    const holding = new Set(holders.map((h) => h.aiTechnicianService.aiTechnicianId));
    links = links.filter((l) => holding.has(l.aiTechnicianId));
  }

  const scopedLinkIds = links.map((l) => l.id);
  const scopedTechnicianIds = [...new Set(links.map((l) => l.aiTechnicianId))];
  const since30 = new Date(Date.now() - 30 * DAY_MS);

  const [holdings, services30, lastService, issueOpen, issueLast, issueDisputed] = await Promise.all([
    holdingsByTechnician(scope.organizationId, scopedTechnicianIds),
    scopedTechnicianIds.length === 0
      ? []
      : prisma.aiServiceRecord.groupBy({
          by: ['technicianProfileId'],
          where: {
            technicianProfileId: { in: scopedTechnicianIds },
            semenProviderId: scope.semenProviderId,
            serviceDate: { gte: since30 },
          },
          _count: { _all: true },
        }),
    scopedTechnicianIds.length === 0
      ? []
      : prisma.aiServiceRecord.groupBy({
          by: ['technicianProfileId'],
          where: { technicianProfileId: { in: scopedTechnicianIds }, semenProviderId: scope.semenProviderId },
          _max: { serviceDate: true },
        }),
    scopedLinkIds.length === 0
      ? []
      : prisma.stockIssue.groupBy({
          by: ['linkId'],
          where: { organizationId: scope.organizationId, linkId: { in: scopedLinkIds }, status: StockIssueStatus.IN_TRANSIT },
          _count: { _all: true },
          _sum: { quantityIssued: true },
        }),
    prisma.stockIssue.groupBy({
      by: ['linkId'],
      where: { organizationId: scope.organizationId, linkId: { in: scopedLinkIds } },
      _max: { issuedAt: true },
    }),
    scopedLinkIds.length === 0
      ? []
      : prisma.stockIssue.groupBy({
          by: ['linkId'],
          where: { organizationId: scope.organizationId, linkId: { in: scopedLinkIds }, status: StockIssueStatus.DISPUTED },
          _count: { _all: true },
        }),
  ]);

  const services30By = new Map(services30.map((r) => [r.technicianProfileId, r._count._all]));
  const lastServiceBy = new Map(lastService.map((r) => [r.technicianProfileId, r._max.serviceDate]));
  const openBy = new Map(issueOpen.map((r) => [r.linkId, { count: r._count._all, straws: r._sum.quantityIssued ?? 0 }]));
  const lastIssueBy = new Map(issueLast.map((r) => [r.linkId, r._max.issuedAt]));
  const disputedBy = new Map(issueDisputed.map((r) => [r.linkId, r._count._all]));

  const now = new Date();
  let rows: TechnicianConsoleRow[] = links.map((link) => {
    const summary = holdings.get(link.aiTechnicianId);
    const lots = summary?.lots ?? [];
    const open = openBy.get(link.id);
    const lastServiceAt = lastServiceBy.get(link.aiTechnicianId) ?? null;
    const lastIssueAt = lastIssueBy.get(link.id) ?? null;
    const activeAt = [lastServiceAt, lastIssueAt, link.acceptedAt].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const expiringStraws = lots
      .filter((lot) => lot.daysToExpiry !== null && lot.daysToExpiry <= EXPIRY_WINDOW_DAYS)
      .reduce((sum, lot) => sum + lot.onHand, 0);
    const onHand = summary?.onHand ?? 0;
    const risks = deriveRisks({
      status: link.status,
      onHand,
      expiringStraws,
      openIssues: open?.count ?? 0,
      disputedIssues: disputedBy.get(link.id) ?? 0,
      idleDays: activeAt ? daysBetween(now, activeAt) : link.status === 'ACTIVE' ? IDLE_DAYS : null,
    });
    return {
      linkId: link.id,
      status: link.status,
      internalCode: link.internalCode,
      displayName: link.technician.displayName,
      upazila: link.technician.upazila,
      district: link.technician.district,
      unionOrArea: link.technician.unionOrArea,
      technicianStatus: link.technician.status,
      ratingAvg: Number(link.technician.ratingAvg ?? 0),
      invitedAt: link.invitedAt.toISOString(),
      appliedAt: iso(link.appliedAt),
      acceptedAt: iso(link.acceptedAt),
      endedAt: iso(link.endedAt),
      applicationNote: link.applicationNote,
      note: link.note,
      strawsOnHand: onHand,
      reservedOnHand: summary?.reserved ?? 0,
      bullsHeld: lots.filter((lot) => lot.onHand > 0).length,
      lowBulls: lots.filter((lot) => lot.state === 'LOW' || lot.state === 'EMPTY').length,
      expiringStraws,
      services30d: services30By.get(link.aiTechnicianId) ?? 0,
      lastServiceAt: iso(lastServiceAt),
      lastIssueAt: iso(lastIssueAt),
      lastActiveAt: iso(activeAt),
      openIssues: open?.count ?? 0,
      openIssueStraws: open?.straws ?? 0,
      disputedIssues: disputedBy.get(link.id) ?? 0,
      risks,
    };
  });

  if (filters.stock) {
    rows = rows.filter((row) => {
      if (filters.stock === 'EMPTY') return row.strawsOnHand <= 0;
      if (filters.stock === 'LOW') return row.strawsOnHand > 0 && row.risks.includes('LOW');
      return row.strawsOnHand > LOW_STOCK_THRESHOLD;
    });
  }
  if (filters.activity) {
    const window = filters.activity === 'TODAY' ? 0 : filters.activity === '7D' ? 7 : filters.activity === '30D' ? 30 : 0;
    rows = rows.filter((row) => {
      if (filters.activity === 'IDLE_14D') return row.risks.includes('IDLE');
      if (!row.lastActiveAt) return false;
      return daysBetween(now, new Date(row.lastActiveAt)) <= window;
    });
  }
  if (filters.hasOpenIssue) rows = rows.filter((row) => row.openIssues > 0);

  // Risk first: the row a rep needs to act on is the row at the top, and the sort is stable enough that the
  // server's own ordering (status, then newest invitation) still decides inside a risk band.
  rows.sort((a, b) => riskScore(b.risks) - riskScore(a.risks));

  const total = rows.length;
  const start = (page - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize);

  const facets = {
    districts: [...new Set(links.map((l) => l.technician.district).filter((d): d is string => Boolean(d)))].sort(),
    upazilas: [...new Set(links.map((l) => l.technician.upazila).filter((u): u is string => Boolean(u)))].sort(),
  };
  const counts = {
    active: links.filter((l) => l.status === 'ACTIVE').length,
    invited: links.filter((l) => l.status === 'INVITED').length,
    requested: links.filter((l) => l.status === 'REQUESTED').length,
  };

  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'technicians',
    filters: { ...filters } as Prisma.InputJsonValue,
    rowCount: pageRows.length,
    ...(request ? { request } : {}),
  });

  return {
    ok: true,
    value: { items: pageRows, total, page, pageSize, truncated, facets, counts },
  };
}

// ── the KPI strip ────────────────────────────────────────────────────────────────────────────────────────

export async function technicianSummary(
  scope: SemenScope,
  request?: Request,
): Promise<SvcOk<TechnicianSummary> | SemenFail> {
  const prisma = getPrisma();
  const links = await prisma.companyTechnicianLink.findMany({
    where: { organizationId: scope.organizationId },
    take: MAX_LINKS,
    select: { id: true, status: true, invitedAt: true, aiTechnicianId: true, technician: { select: { status: true } } },
  });
  const technicianIds = [...new Set(links.map((l) => l.aiTechnicianId))];
  const [holdings, bullTotals, openIssues, pendingRequests, lastService, lastIssue] = await Promise.all([
    holdingsByTechnician(scope.organizationId, technicianIds),
    prisma.companyBatchStock.findMany({
      where: { organizationId: scope.organizationId },
      select: { batchId: true, balance: true, batch: { select: { bullId: true } } },
    }),
    prisma.stockIssue.aggregate({
      where: { organizationId: scope.organizationId, status: StockIssueStatus.IN_TRANSIT },
      _count: { _all: true },
      _sum: { quantityIssued: true },
    }),
    prisma.semenChangeRequest.count({
      where: { organizationId: scope.organizationId, targetType: SemenChangeTargetType.TECHNICIAN, status: SemenChangeRequestStatus.PENDING },
    }),
    technicianIds.length === 0
      ? []
      : prisma.aiServiceRecord.groupBy({
          by: ['technicianProfileId'],
          where: { technicianProfileId: { in: technicianIds }, semenProviderId: scope.semenProviderId },
          _max: { serviceDate: true },
        }),
    prisma.stockIssue.groupBy({
      by: ['linkId'],
      where: { organizationId: scope.organizationId },
      _max: { issuedAt: true },
    }),
  ]);

  const now = new Date();
  const strawsInField = [...holdings.values()].reduce((sum, h) => sum + h.onHand, 0);
  const allLots = [...holdings.values()].flatMap((h) => h.lots);
  const expiringLots = allLots.filter((lot) => lot.onHand > 0 && lot.daysToExpiry !== null && lot.daysToExpiry <= EXPIRY_WINDOW_DAYS);

  // Bulls the company has produced and that now exist nowhere: no central balance, no lot in the field.
  const bullsWithCentral = new Map<string, number>();
  for (const row of bullTotals) {
    const bullId = row.batch.bullId;
    if (!bullId) continue;
    bullsWithCentral.set(bullId, (bullsWithCentral.get(bullId) ?? 0) + row.balance);
  }
  const bullsWithField = new Set(allLots.filter((lot) => lot.onHand > 0 && lot.bullId).map((lot) => lot.bullId as string));
  const bullsOutOfStock = [...bullsWithCentral.entries()].filter(([bullId, central]) => central <= 0 && !bullsWithField.has(bullId)).length;

  const lastServiceBy = new Map(lastService.map((r) => [r.technicianProfileId, r._max.serviceDate]));
  const lastIssueBy = new Map(lastIssue.map((r) => [r.linkId, r._max.issuedAt]));

  let lowStockTechnicians = 0;
  let emptyTechnicians = 0;
  let idleTechnicians = 0;
  for (const link of links) {
    if (link.status !== 'ACTIVE') continue;
    const onHand = holdings.get(link.aiTechnicianId)?.onHand ?? 0;
    if (onHand <= 0) emptyTechnicians += 1;
    else if (onHand <= LOW_STOCK_THRESHOLD) lowStockTechnicians += 1;
    const activeAt = [lastServiceBy.get(link.aiTechnicianId), lastIssueBy.get(link.id)].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0];
    const idleDays = activeAt ? daysBetween(now, activeAt) : null;
    if (idleDays === null || idleDays >= IDLE_DAYS) idleTechnicians += 1;
  }

  const invited = links.filter((l) => l.status === 'INVITED');
  const value: TechnicianSummary = {
    active: links.filter((l) => l.status === 'ACTIVE').length,
    invited: invited.length,
    requested: links.filter((l) => l.status === 'REQUESTED').length,
    ended: links.filter((l) => l.status === 'ENDED').length,
    suspended: links.filter((l) => l.technician.status === 'SUSPENDED').length,
    oldestInviteDays: invited.length === 0 ? null : Math.max(...invited.map((l) => daysBetween(now, l.invitedAt))),
    strawsInField,
    bullsOutOfStock,
    lowStockTechnicians,
    emptyTechnicians,
    idleTechnicians,
    expiringLots: expiringLots.length,
    expiringStraws: expiringLots.reduce((sum, lot) => sum + lot.onHand, 0),
    openConsignments: openIssues._count._all,
    openConsignmentStraws: openIssues._sum.quantityIssued ?? 0,
    pendingRequests,
  };

  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'technician-summary',
    rowCount: 1,
    ...(request ? { request } : {}),
  });
  return { ok: true, value };
}

// ── one technician ───────────────────────────────────────────────────────────────────────────────────────

export async function technicianDetail(
  scope: SemenScope,
  linkId: string,
  request?: Request,
): Promise<SvcOk<TechnicianDetail> | SemenFail> {
  const prisma = getPrisma();
  const owned = await ownLink(scope, linkId);
  if (!owned) return semenNotFound('লিংক');

  const link = await prisma.companyTechnicianLink.findUnique({
    where: { id: owned.id },
    select: {
      ...linkSelect,
      technician: {
        select: {
          displayName: true,
          upazila: true,
          district: true,
          unionOrArea: true,
          status: true,
          ratingAvg: true,
          providerStatus: true,
          certification: true,
          certificateNumber: true,
          experienceYears: true,
          serviceFeeBdt: true,
          acceptsEmergency: true,
          presentAddress: true,
          phone: true,
          email: true,
          createdAt: true,
          userId: true,
          user: { select: { email: true } },
        },
      },
    },
  });
  if (!link) return semenNotFound('লিংক');

  const [holdings, consignments, activity, requests] = await Promise.all([
    holdingsByTechnician(scope.organizationId, [link.aiTechnicianId]),
    prisma.stockIssue.findMany({
      where: { organizationId: scope.organizationId, linkId: link.id },
      orderBy: { issuedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        batchId: true,
        quantityIssued: true,
        quantityConfirmed: true,
        status: true,
        issuedAt: true,
        confirmedAt: true,
        disputeReason: true,
        note: true,
        batch: { select: { batchNo: true, bull: { select: { code: true } } } },
      },
    }),
    prisma.aiServiceRecord.findMany({
      where: {
        technicianProfileId: link.aiTechnicianId,
        semenProviderId: scope.semenProviderId,
        serviceDate: { gte: new Date(Date.now() - 92 * DAY_MS) },
      },
      orderBy: { serviceDate: 'desc' },
      take: 201,
      select: {
        serviceDate: true,
        breedOrSemenType: true,
        strawCount: true,
        semenBullId: true,
        technicianProfile: { select: { upazila: true } },
        semenBatchRef: { select: { batchNo: true } },
        pregnancyChecks: { orderBy: { checkedOn: 'desc' }, take: 1, select: { result: true } },
      },
    }),
    listTechnicianRequests(scope, { linkId: link.id }),
  ]);

  const bullIds = [...new Set(activity.map((r) => r.semenBullId).filter((id): id is string => Boolean(id)))];
  const bullCodes = new Map(
    bullIds.length === 0
      ? []
      : (
          await prisma.semenBull.findMany({
            where: { id: { in: bullIds }, semenProviderId: scope.semenProviderId },
            select: { id: true, code: true },
          })
        ).map((b) => [b.id, b.code] as const),
  );
  const truncated = activity.length > 200;
  const activityRows = activity.slice(0, 200);

  const summary = holdings.get(link.aiTechnicianId);
  const lots = summary?.lots ?? [];
  const lotIds = lots.map((lot) => lot.lotId);
  const movements =
    lotIds.length === 0
      ? []
      : await prisma.semenStockMovement.findMany({
          where: { inventoryId: { in: lotIds } },
          orderBy: { createdAt: 'desc' },
          take: 100,
          select: {
            id: true,
            inventoryId: true,
            type: true,
            quantityDelta: true,
            balanceAfter: true,
            reason: true,
            actorRole: true,
            createdAt: true,
          },
        });

  const lastIssueAt = consignments[0]?.issuedAt ?? null;
  const lastServiceAt = activityRows[0]?.serviceDate ?? null;
  const activeAt =
    [lastServiceAt, lastIssueAt, link.acceptedAt].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const now = new Date();
  const expiringStraws = lots
    .filter((lot) => lot.daysToExpiry !== null && lot.daysToExpiry <= EXPIRY_WINDOW_DAYS)
    .reduce((sum, lot) => sum + lot.onHand, 0);
  const openConsignments = consignments.filter((c) => c.status === 'IN_TRANSIT');

  const row: TechnicianConsoleRow = {
    linkId: link.id,
    status: link.status,
    internalCode: link.internalCode,
    displayName: link.technician.displayName,
    upazila: link.technician.upazila,
    district: link.technician.district,
    unionOrArea: link.technician.unionOrArea,
    technicianStatus: link.technician.status,
    ratingAvg: Number(link.technician.ratingAvg ?? 0),
    invitedAt: link.invitedAt.toISOString(),
    appliedAt: iso(link.appliedAt),
    acceptedAt: iso(link.acceptedAt),
    endedAt: iso(link.endedAt),
    applicationNote: link.applicationNote,
    note: link.note,
    strawsOnHand: summary?.onHand ?? 0,
    reservedOnHand: summary?.reserved ?? 0,
    bullsHeld: lots.filter((lot) => lot.onHand > 0).length,
    lowBulls: lots.filter((lot) => lot.state === 'LOW' || lot.state === 'EMPTY').length,
    expiringStraws,
    services30d: activityRows.filter((r) => r.serviceDate >= new Date(Date.now() - 30 * DAY_MS)).length,
    lastServiceAt: iso(lastServiceAt),
    lastIssueAt: iso(lastIssueAt),
    lastActiveAt: iso(activeAt),
    openIssues: openConsignments.length,
    openIssueStraws: openConsignments.reduce((sum, c) => sum + c.quantityIssued, 0),
    disputedIssues: consignments.filter((c) => c.status === 'DISPUTED').length,
    risks: deriveRisks({
      status: link.status,
      onHand: summary?.onHand ?? 0,
      expiringStraws,
      openIssues: openConsignments.length,
      disputedIssues: consignments.filter((c) => c.status === 'DISPUTED').length,
      idleDays: activeAt ? daysBetween(now, activeAt) : link.status === 'ACTIVE' ? IDLE_DAYS : null,
    }),
  };

  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'technician-detail',
    filters: { linkId: link.id } as Prisma.InputJsonValue,
    rowCount: 1,
    ...(request ? { request } : {}),
  });

  return {
    ok: true,
    value: {
      link: row,
      identity: {
        userId: link.technician.userId,
        email: link.technician.email ?? link.technician.user.email,
        phone: link.technician.phone,
        presentAddress: link.technician.presentAddress,
        district: link.technician.district,
        upazila: link.technician.upazila,
        unionOrArea: link.technician.unionOrArea,
        certification: link.technician.certification,
        certificateNumber: link.technician.certificateNumber,
        experienceYears: link.technician.experienceYears,
        serviceFeeBdt: link.technician.serviceFeeBdt === null ? null : Number(link.technician.serviceFeeBdt),
        acceptsEmergency: link.technician.acceptsEmergency,
        providerStatus: link.technician.providerStatus,
        technicianStatus: link.technician.status,
        createdAt: link.technician.createdAt.toISOString(),
      },
      holdings: lots,
      consignments: consignments.map((c) => ({
        issueId: c.id,
        batchId: c.batchId,
        batchNo: c.batch.batchNo,
        bullCode: c.batch.bull?.code ?? null,
        quantityIssued: c.quantityIssued,
        quantityConfirmed: c.quantityConfirmed,
        shortfall: c.quantityConfirmed === null ? null : c.quantityIssued - c.quantityConfirmed,
        status: c.status,
        issuedAt: c.issuedAt.toISOString(),
        confirmedAt: iso(c.confirmedAt),
        disputeReason: c.disputeReason,
        note: c.note,
      })),
      activity: activityRows.map((r) => {
        const result = r.pregnancyChecks[0]?.result;
        return {
          serviceDate: r.serviceDate.toISOString().slice(0, 10),
          upazila: r.technicianProfile.upazila,
          breed: r.breedOrSemenType,
          bullCode: r.semenBullId ? (bullCodes.get(r.semenBullId) ?? null) : null,
          batchNo: r.semenBatchRef?.batchNo ?? null,
          straws: r.strawCount ?? 1,
          pregnancy: result === 'CONFIRMED' || result === 'NOT_PREGNANT' ? result : 'UNKNOWN',
        } as ActivityRow;
      }),
      activityTruncated: truncated,
      ledger: movements.map((m) => ({
        movementId: m.id,
        lotId: m.inventoryId,
        type: m.type,
        quantityDelta: m.quantityDelta,
        balanceAfter: m.balanceAfter,
        reason: m.reason,
        actorRole: m.actorRole,
        createdAt: m.createdAt.toISOString(),
      })),
      requests: requests.ok ? requests.value.items : [],
    },
  };
}

/** The company's own reference and private note. Nothing else about a technician is writable from here. */
export const updateLinkBodySchema = z
  .object({
    internalCode: z.string().trim().max(40).nullable().optional(),
    note: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

export async function updateTechnicianLink(
  scope: SemenScope,
  linkId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ linkId: string }> | SemenFail> {
  const parsed = updateLinkBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'তথ্য সঠিক নয়।');
  if (parsed.data.internalCode === undefined && parsed.data.note === undefined) {
    return fail(422, 'NOTHING_TO_CHANGE', 'পরিবর্তন করার কিছু নেই।');
  }
  const owned = await ownLink(scope, linkId);
  if (!owned) return semenNotFound('লিংক');

  const data: Prisma.CompanyTechnicianLinkUpdateInput = {};
  if (parsed.data.internalCode !== undefined) data.internalCode = parsed.data.internalCode;
  if (parsed.data.note !== undefined) data.note = parsed.data.note;

  await getPrisma().companyTechnicianLink.update({ where: { id: owned.id }, data });
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_TECHNICIAN_LINK_UPDATED',
    targetType: 'CompanyTechnicianLink',
    targetId: owned.id,
    organizationId: scope.organizationId,
    before: { internalCode: owned.internalCode },
    after: { ...parsed.data } as Prisma.InputJsonValue,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { linkId: owned.id } };
}

// ── the bull matrix ──────────────────────────────────────────────────────────────────────────────────────

export async function technicianHoldingsMatrix(
  scope: SemenScope,
  filters: { bullId?: string; batchId?: string; district?: string; state?: string; page?: number; pageSize?: number } = {},
  request?: Request,
): Promise<SvcOk<{ items: HoldingsMatrixRow[]; total: number; page: number; pageSize: number }> | SemenFail> {
  const prisma = getPrisma();
  const page = Math.max(1, Math.floor(filters.page ?? 1));
  const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Math.floor(filters.pageSize ?? PAGE_SIZE_DEFAULT)));

  const batchWhere: Prisma.SemenBatchWhereInput = { semenProviderId: scope.semenProviderId };
  if (filters.bullId) batchWhere.bullId = filters.bullId;
  if (filters.batchId) batchWhere.id = filters.batchId;

  const batches = await prisma.semenBatch.findMany({
    where: batchWhere,
    orderBy: [{ batchNo: 'asc' }],
    take: 500,
    select: {
      id: true,
      batchNo: true,
      expiresOn: true,
      bullId: true,
      bull: { select: { code: true, name: true, nameBn: true } },
      companyBatchStocks: { where: { organizationId: scope.organizationId }, select: { balance: true }, take: 1 },
    },
  });
  const batchIds = batches.map((b) => b.id);

  const links = await prisma.companyTechnicianLink.findMany({
    where: { organizationId: scope.organizationId, ...(filters.district ? { technician: { is: { district: filters.district } } } : {}) },
    take: MAX_LINKS,
    select: {
      id: true,
      internalCode: true,
      aiTechnicianId: true,
      technician: { select: { displayName: true } },
    },
  });
  const linkByTechnician = new Map(links.map((l) => [l.aiTechnicianId, l]));

  const lots =
    batchIds.length === 0
      ? []
      : await prisma.technicianSemenInventory.findMany({
          where: {
            isActive: true,
            semenBatchId: { in: batchIds },
            aiTechnicianService: { aiTechnicianId: { in: links.map((l) => l.aiTechnicianId) } },
            semenBatch: { stockIssues: { some: { organizationId: scope.organizationId } } },
          },
          take: MAX_LOT_ROWS,
          select: {
            currentQuantity: true,
            reservedQuantity: true,
            expiryDate: true,
            semenBatchId: true,
            aiTechnicianService: { select: { aiTechnicianId: true } },
          },
        });

  const since30 = new Date(Date.now() - 30 * DAY_MS);
  const used =
    batchIds.length === 0
      ? []
      : await prisma.aiServiceRecord.groupBy({
          by: ['semenBatchId'],
          where: {
            semenBatchId: { in: batchIds },
            semenProviderId: scope.semenProviderId,
            serviceDate: { gte: since30 },
          },
          _sum: { strawCount: true },
        });
  const usedByBatch = new Map(used.map((r) => [r.semenBatchId, r._sum.strawCount ?? 0]));

  const now = new Date();
  let rows: HoldingsMatrixRow[] = batches.map((batch) => {
    const batchLots = lots.filter((lot) => lot.semenBatchId === batch.id);
    const holders = batchLots
      .map((lot) => {
        const link = linkByTechnician.get(lot.aiTechnicianService.aiTechnicianId);
        return {
          linkId: link?.id ?? '',
          technicianName: link?.technician.displayName ?? null,
          internalCode: link?.internalCode ?? null,
          onHand: Math.max(0, lot.currentQuantity - lot.reservedQuantity),
        };
      })
      .filter((holder) => holder.onHand > 0 && holder.linkId);
    const inField = holders.reduce((sum, holder) => sum + holder.onHand, 0);
    const expiringIn30 = batchLots
      .filter((lot) => {
        const expiry = batch.expiresOn ?? lot.expiryDate;
        return expiry !== null && daysBetween(expiry, now) <= EXPIRY_WINDOW_DAYS;
      })
      .reduce((sum, lot) => sum + Math.max(0, lot.currentQuantity - lot.reservedQuantity), 0);
    const central = batch.companyBatchStocks[0]?.balance ?? 0;
    const state: HoldingsMatrixRow['state'] =
      central <= 0 && inField <= 0
        ? 'OUT_OF_STOCK'
        : expiringIn30 > 0
          ? 'EXPIRING'
          : inField <= 0
            ? 'EMPTY_IN_FIELD'
            : 'OK';
    return {
      bullId: batch.bullId,
      bullCode: batch.bull?.code ?? null,
      bullName: batch.bull?.name ?? batch.bull?.nameBn ?? null,
      batchId: batch.id,
      batchNo: batch.batchNo,
      expiresOn: iso(batch.expiresOn),
      central,
      inField,
      expiringIn30,
      used30d: usedByBatch.get(batch.id) ?? 0,
      holders: holders.sort((a, b) => b.onHand - a.onHand),
      state,
    };
  });

  if (filters.state) rows = rows.filter((row) => row.state === filters.state);
  const total = rows.length;
  const start = (page - 1) * pageSize;

  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'technician-holdings',
    filters: { ...filters } as Prisma.InputJsonValue,
    rowCount: Math.min(pageSize, Math.max(0, total - start)),
    ...(request ? { request } : {}),
  });

  return { ok: true, value: { items: rows.slice(start, start + pageSize), total, page, pageSize } };
}

/** RFC 4180 quoting: a field is quoted when it carries a comma, a quote or a newline. */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function holdingsCsv(rows: HoldingsMatrixRow[]): string {
  const head = ['Bull', 'Bull name', 'Batch', 'Expires', 'Central', 'In field', 'Expiring 30d', 'Used 30d', 'Holders', 'State'];
  const lines = [head.join(',')];
  for (const row of rows) {
    lines.push(
      [
        csvCell(row.bullCode),
        csvCell(row.bullName),
        csvCell(row.batchNo),
        csvCell(row.expiresOn ? row.expiresOn.slice(0, 10) : null),
        csvCell(row.central),
        csvCell(row.inField),
        csvCell(row.expiringIn30),
        csvCell(row.used30d),
        csvCell(row.holders.map((h) => `${h.technicianName ?? h.linkId}: ${h.onHand}`).join(' | ')),
        csvCell(row.state),
      ].join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export async function technicianHoldingsExport(
  scope: SemenScope,
  filters: { bullId?: string; batchId?: string; district?: string; state?: string } = {},
  request?: Request,
): Promise<SvcOk<{ csv: string; rows: number }> | SemenFail> {
  const result = await technicianHoldingsMatrix(scope, { ...filters, page: 1, pageSize: PAGE_SIZE_MAX }, request);
  if (!result.ok) return result;
  // The export pages through the matrix in chunks so a large catalogue is still one file.
  const chunks = [result.value.items];
  const pages = Math.ceil(result.value.total / PAGE_SIZE_MAX);
  for (let page = 2; page <= pages && page <= 20; page += 1) {
    const next = await technicianHoldingsMatrix(scope, { ...filters, page, pageSize: PAGE_SIZE_MAX });
    if (!next.ok) return next;
    chunks.push(next.value.items);
  }
  const all = chunks.flat();
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'EXPORT',
    dataset: 'technician-holdings',
    filters: { ...filters } as Prisma.InputJsonValue,
    rowCount: all.length,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { csv: holdingsCsv(all), rows: all.length } };
}

// ── platform decisions: the company asks, the admin decides ──────────────────────────────────────────────

export const technicianDecisionBodySchema = z
  .object({
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

type DecisionKind = 'SUSPEND' | 'DELETE';

async function submitDecision(
  scope: SemenScope,
  linkId: string,
  kind: DecisionKind,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ requestId: string }> | SemenFail> {
  const parsed = technicianDecisionBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'REASON_REQUIRED', 'কারণ লিখুন (কমপক্ষে ১০ অক্ষর)।');
  const owned = await ownLink(scope, linkId);
  if (!owned) return semenNotFound('লিংক');
  const prisma = getPrisma();

  const pending = await prisma.semenChangeRequest.findFirst({
    where: {
      organizationId: scope.organizationId,
      targetType: SemenChangeTargetType.TECHNICIAN,
      targetId: owned.id,
      reviewKind: kind,
      status: SemenChangeRequestStatus.PENDING,
    },
    select: { id: true },
  });
  if (pending) return fail(409, 'REQUEST_PENDING', 'এই টেকনিশিয়ানের জন্য একই অনুরোধ আগেই অনুমোদনের অপেক্ষায় আছে।');

  // A link that already ended cannot be the subject of a platform decision about the field team; the technician
  // simply is not working for this company any more.
  if (kind === 'SUSPEND' && owned.endedAt) {
    return fail(409, 'LINK_ENDED', 'এই লিংকটি আগেই বন্ধ হয়েছে।');
  }

  const proposed = {
    linkId: owned.id,
    aiTechnicianId: owned.aiTechnicianId,
    kind,
    requestedByOrganizationId: scope.organizationId,
  };

  const row = await prisma.semenChangeRequest.create({
    data: {
      organizationId: scope.organizationId,
      targetType: SemenChangeTargetType.TECHNICIAN,
      targetId: owned.id,
      reviewKind: kind,
      proposedJson: proposed as Prisma.InputJsonValue,
      beforeJson: { linkStatus: owned.status, technicianId: owned.aiTechnicianId } as Prisma.InputJsonValue,
      requestedByUserId: scope.actorUserId,
      reason: parsed.data.reason,
    },
    select: { id: true },
  });

  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: kind === 'SUSPEND' ? 'SEMEN_TECHNICIAN_SUSPENSION_REQUESTED' : 'SEMEN_TECHNICIAN_DELETION_REQUESTED',
    targetType: 'CompanyTechnicianLink',
    targetId: owned.id,
    organizationId: scope.organizationId,
    reason: parsed.data.reason,
    after: proposed as Prisma.InputJsonValue,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { requestId: row.id } };
}

export function requestTechnicianSuspension(
  scope: SemenScope,
  linkId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ requestId: string }> | SemenFail> {
  return submitDecision(scope, linkId, 'SUSPEND', input, request);
}

export function requestTechnicianDeletion(
  scope: SemenScope,
  linkId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ requestId: string }> | SemenFail> {
  return submitDecision(scope, linkId, 'DELETE', input, request);
}

export async function listTechnicianRequests(
  scope: SemenScope,
  filters: { linkId?: string } = {},
): Promise<SvcOk<{ items: TechnicianRequestRow[]; pending: number }> | SemenFail> {
  const prisma = getPrisma();
  const where: Prisma.SemenChangeRequestWhereInput = {
    organizationId: scope.organizationId,
    targetType: SemenChangeTargetType.TECHNICIAN,
    ...(filters.linkId ? { targetId: filters.linkId } : {}),
  };
  const rows = await prisma.semenChangeRequest.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  const linkIds = [...new Set(rows.map((r) => r.targetId))];
  const links =
    linkIds.length === 0
      ? []
      : await prisma.companyTechnicianLink.findMany({
          where: { id: { in: linkIds }, organizationId: scope.organizationId },
          select: { id: true, internalCode: true, technician: { select: { displayName: true } } },
        });
  const nameByLink = new Map(links.map((l) => [l.id, l.technician.displayName ?? l.internalCode]));

  return {
    ok: true,
    value: {
      items: rows.map((r) => {
        return {
          requestId: r.id,
          linkId: r.targetId,
          technicianName: nameByLink.get(r.targetId) ?? null,
          kind: r.reviewKind,
          reason: r.reason,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
          reviewedAt: iso(r.reviewedAt),
          reviewNote: r.reviewNote,
        } satisfies TechnicianRequestRow;
      }),
      pending: rows.filter((r) => r.status === SemenChangeRequestStatus.PENDING).length,
    },
  };
}

export async function withdrawTechnicianRequest(
  scope: SemenScope,
  requestId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ requestId: string }> | SemenFail> {
  const parsed = z.object({ reason: z.string().trim().min(10).max(300) }).strict().safeParse(input);
  if (!parsed.success) return fail(422, 'REASON_REQUIRED', 'কারণ লিখুন (কমপক্ষে ১০ অক্ষর)।');
  const prisma = getPrisma();
  const row = await prisma.semenChangeRequest.findFirst({
    where: { id: requestId, organizationId: scope.organizationId, targetType: SemenChangeTargetType.TECHNICIAN },
    select: { id: true, status: true, targetId: true },
  });
  if (!row) {
    await noteMissedLookup(scope, 'companyTechnicianLink', requestId);
    return semenNotFound('অনুরোধ');
  }
  if (row.status !== SemenChangeRequestStatus.PENDING) {
    return fail(409, 'ALREADY_REVIEWED', 'এই অনুরোধটি আগেই নিষ্পত্তি হয়েছে।');
  }
  const claimed = await prisma.semenChangeRequest.updateMany({
    where: { id: row.id, status: SemenChangeRequestStatus.PENDING },
    data: {
      status: SemenChangeRequestStatus.REJECTED,
      reviewedById: scope.actorUserId,
      reviewedAt: new Date(),
      reviewNote: `Withdrawn by the company: ${parsed.data.reason}`,
    },
  });
  if (claimed.count !== 1) return fail(409, 'ALREADY_REVIEWED', 'এই অনুরোধটি আগেই নিষ্পত্তি হয়েছে।');
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_TECHNICIAN_REQUEST_WITHDRAWN',
    targetType: 'CompanyTechnicianLink',
    targetId: row.targetId,
    organizationId: scope.organizationId,
    reason: parsed.data.reason,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { requestId: row.id } };
}

// ── applications: the technician asked to join ───────────────────────────────────────────────────────────

export const respondToApplicationBodySchema = z
  .object({
    accept: z.boolean(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

/**
 * Accepting an application is the same state change as an accepted invitation, so it writes the same columns:
 * `ACTIVE` + `acceptedAt`. Declining ends the link with the company's reason, which the technician can read in
 * the app — an application that silently disappears is worse than a refusal.
 */
export async function respondToApplication(
  scope: SemenScope,
  linkId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ linkId: string; status: string }> | SemenFail> {
  const parsed = respondToApplicationBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'সিদ্ধান্ত নির্বাচন করুন।');
  if (!parsed.data.accept && !parsed.data.reason) return fail(422, 'REASON_REQUIRED', 'প্রত্যাখ্যানের কারণ লিখুন।');
  const prisma = getPrisma();
  const link = await prisma.companyTechnicianLink.findFirst({
    where: { id: linkId, organizationId: scope.organizationId, status: CompanyLinkStatus.REQUESTED },
    select: { id: true, aiTechnicianId: true },
  });
  if (!link) {
    await noteMissedLookup(scope, 'companyTechnicianLink', linkId);
    return semenNotFound('আবেদন');
  }
  const now = new Date();
  const claimed = await prisma.companyTechnicianLink.updateMany({
    where: { id: link.id, status: CompanyLinkStatus.REQUESTED },
    data: parsed.data.accept
      ? { status: CompanyLinkStatus.ACTIVE, acceptedAt: now }
      : {
          status: CompanyLinkStatus.ENDED,
          endedAt: now,
          endedBy: scope.actorUserId,
          endReason: parsed.data.reason ?? 'Application declined',
          declinedAt: now,
        },
  });
  if (claimed.count !== 1) return fail(409, 'ALREADY_HANDLED', 'এই আবেদনটি আগেই নিষ্পত্তি হয়েছে।');
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: parsed.data.accept ? 'SEMEN_TECHNICIAN_APPLICATION_ACCEPTED' : 'SEMEN_TECHNICIAN_APPLICATION_DECLINED',
    targetType: 'CompanyTechnicianLink',
    targetId: link.id,
    organizationId: scope.organizationId,
    reason: parsed.data.reason ?? null,
    before: { status: CompanyLinkStatus.REQUESTED },
    after: { status: parsed.data.accept ? CompanyLinkStatus.ACTIVE : CompanyLinkStatus.ENDED },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { linkId: link.id, status: parsed.data.accept ? 'ACTIVE' : 'ENDED' } };
}

// ── stock back from the field ────────────────────────────────────────────────────────────────────────────

export const returnStockBodySchema = z
  .object({
    batchId: z.string().trim().min(1).max(64),
    straws: z.number().int().min(1).max(100_000),
    reason: z.string().trim().min(10).max(300),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

/** Carries a typed failure out of the transaction without swallowing a real error. */
class AbortReturn extends Error {
  constructor(readonly failure: SemenFail) {
    super(failure.code);
  }
}

/**
 * Straws come back from a technician to the company's central store.
 *
 * Two legs, one commit: the technician's lot is debited through the technician ledger (`TRANSFER`, out) and the
 * company's batch is credited through the company ledger (`RECEIVED_BACK`), which is the same pair the shortfall
 * path of a disputed confirmation writes. The `COMPANY_PORTAL` role is what lets a company actor move a lot it
 * does not own — and only for `TRANSFER`; every other movement still requires the owner.
 */
export async function returnStockToCompany(
  scope: SemenScope,
  linkId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ lotId: string; companyBalanceAfter: number; onHand: number }> | SemenFail> {
  const parsed = returnStockBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'তথ্য সঠিক নয়।');
  const d = parsed.data;
  const prisma = getPrisma();
  const owned = await ownLink(scope, linkId);
  if (!owned) return semenNotFound('লিংক');
  if (owned.status === CompanyLinkStatus.REQUESTED || owned.status === CompanyLinkStatus.INVITED) {
    return fail(409, 'LINK_NOT_ACTIVE', 'এই টেকনিশিয়ানের কাছে এখনো স্ট্র ইস্যু হয়নি।');
  }
  const batch = await prisma.semenBatch.findFirst({
    where: { id: d.batchId, semenProviderId: scope.semenProviderId },
    select: { id: true },
  });
  if (!batch) return semenNotFound('ব্যাচ');

  let result: SvcOk<{ lotId: string; companyBalanceAfter: number; onHand: number }> | SemenFail;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        const lot = await tx.technicianSemenInventory.findFirst({
          where: {
            isActive: true,
            semenBatchId: batch.id,
            aiTechnicianService: { aiTechnicianId: owned.aiTechnicianId },
          },
          select: { id: true, currentQuantity: true, reservedQuantity: true },
        });
        if (!lot) throw new AbortReturn(fail(404, 'LOT_NOT_FOUND', 'এই ব্যাচের কোনো স্ট্র এই টেকনিশিয়ানের কাছে নেই।'));
        const available = lot.currentQuantity - lot.reservedQuantity;
        if (d.straws > available) {
          throw new AbortReturn(fail(409, 'INSUFFICIENT_LOT', `এই ব্যাচে ফেরত নেওয়ার মতো মাত্র ${Math.max(0, available)}টি স্ট্র আছে।`));
        }

        const moved = await applyMovementTx(
          tx,
          {
            inventoryId: lot.id,
            type: 'TRANSFER',
            direction: 'OUT',
            quantity: d.straws,
            reason: `Returned to company: ${d.reason}`,
            actorUserId: scope.actorUserId,
            actorRole: 'COMPANY_PORTAL',
            referenceType: 'STOCK_RETURN',
            referenceId: owned.id,
            idempotencyKey: `return-lot:${d.idempotencyKey}`,
          },
          { userId: scope.actorUserId, role: 'COMPANY_PORTAL' },
        );

        const back = await applyCompanyMovementTx(tx, scope, {
          batchId: batch.id,
          type: 'RECEIVED_BACK',
          quantity: d.straws,
          reason: `Returned by technician ${owned.internalCode ?? owned.id}: ${d.reason}`,
          referenceType: 'STOCK_RETURN',
          referenceId: owned.id,
          idempotencyKey: `return-company:${d.idempotencyKey}`,
        });
        if (!back.ok) throw new AbortReturn(back);
        return {
          ok: true as const,
          value: {
            lotId: lot.id,
            companyBalanceAfter: back.value.balanceAfter,
            onHand: Math.max(0, moved.currentQuantity - moved.reservedQuantity),
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (e) {
    if (e instanceof AbortReturn) return e.failure;
    if (e instanceof SemenStockError) return fail(e.status, e.code, e.message);
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return fail(409, 'DUPLICATE_RETURN', 'এই ফেরত আগেই রেকর্ড হয়েছে।');
    }
    throw e;
  }

  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_STOCK_RETURNED_BY_TECHNICIAN',
    targetType: 'CompanyTechnicianLink',
    targetId: owned.id,
    organizationId: scope.organizationId,
    reason: d.reason,
    after: { batchId: d.batchId, straws: d.straws },
    ...(request ? { request } : {}),
  });
  return result;
}
