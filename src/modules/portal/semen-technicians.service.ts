/**
 * Company portal — field technicians and the straws issued to them.
 *
 * A company never sees a technician's work until the technician accepts a link, and the link is the only handle:
 * every technician query is joined through `CompanyTechnicianLink` for the company's own organisation, so an
 * unlinked (or ended) technician is invisible even if the id is guessed.
 *
 * Stock has two legs and both are ledger rows:
 *   1. the company issues straws  → company ledger `ISSUED_TO_TECHNICIAN` (inside the issue transaction),
 *   2. the technician confirms     → technician ledger `RECEIVED` for the confirmed count, plus a company
 *                                    `RECEIVED_BACK` row for any shortfall, in one transaction.
 * Nothing writes a balance directly.
 */
import { z } from 'zod';

import type { SvcFail, SvcOk } from './organization.service.js';
import { recordAdminAudit } from './portal-audit.js';
import { applyCompanyMovementTx } from './semen-company-stock.service.js';
import { activeLink, noteMissedLookup, ownBatch, ownIssue, semenFail, semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';
import { Prisma, StockIssueStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { SemenStockError } from '../semen-stock/semen-stock.errors.js';
import { applyMovementTx } from '../semen-stock/semen-stock.service.js';


const fail = semenFail;

/** Rolls a transaction back while carrying a typed failure out of it. */
class Abort extends Error {
  constructor(readonly failure: SemenFail) {
    super(failure.code);
  }
}

const reasonSchema = z.string().trim().min(10).max(300);

export const inviteTechnicianBodySchema = z
  .object({
    technicianEmail: z.string().trim().email().optional(),
    technicianUserId: z.string().trim().min(1).max(64).optional(),
    internalCode: z.string().trim().max(40).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.technicianEmail ?? v.technicianUserId), { message: 'টেকনিশিয়ানের ইমেইল দিন।' });

export const endLinkBodySchema = z.object({ reason: reasonSchema }).strict();

export const createIssueBodySchema = z
  .object({
    linkId: z.string().trim().min(1).max(64),
    batchId: z.string().trim().min(1).max(64),
    straws: z.number().int().min(1).max(100_000),
    note: z.string().trim().max(300).optional(),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

export const confirmIssueBodySchema = z
  .object({
    quantityConfirmed: z.number().int().min(0).max(100_000),
    disputeReason: z.string().trim().max(300).optional(),
  })
  .strict();

export const cancelIssueBodySchema = z.object({ reason: reasonSchema }).strict();

export async function inviteTechnician(
  scope: SemenScope,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ linkId: string }> | SvcFail> {
  const parsed = inviteTechnicianBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'টেকনিশিয়ানের তথ্য দিন।');
  const prisma = getPrisma();
  const profile = parsed.data.technicianUserId
    ? await prisma.aiTechnicianProfile.findUnique({ where: { userId: parsed.data.technicianUserId }, select: { id: true } })
    : await prisma.aiTechnicianProfile.findFirst({
        where: { user: { email: { equals: parsed.data.technicianEmail ?? '', mode: 'insensitive' } } },
        select: { id: true },
      });
  if (!profile) return fail(404, 'TECHNICIAN_NOT_FOUND', 'এই টেকনিশিয়ানকে খুঁজে পাওয়া যায়নি।');

  const live = await prisma.companyTechnicianLink.findFirst({
    where: { organizationId: scope.organizationId, aiTechnicianId: profile.id, endedAt: null },
    select: { id: true, status: true },
  });
  if (live) {
    return fail(
      409,
      'LINK_EXISTS',
      live.status === 'ACTIVE'
        ? 'টেকনিশিয়ান ইতিমধ্যে যুক্ত আছেন।'
        : live.status === 'REQUESTED'
          ? 'এই টেকনিশিয়ান আগেই যোগ দেওয়ার আবেদন করেছেন—আবেদনটি নিষ্পত্তি করুন।'
          : 'এই টেকনিশিয়ানকে আগেই আমন্ত্রণ পাঠানো হয়েছে।',
    );
  }

  // A technician who is already linked to a different company is allowed to work with more than one, but the
  // company is told so it is never a surprise in the field.
  const otherCompanies = await prisma.companyTechnicianLink.count({
    where: { aiTechnicianId: profile.id, status: 'ACTIVE', endedAt: null, organizationId: { not: scope.organizationId } },
  });

  const link = await prisma.companyTechnicianLink.create({
    data: {
      organizationId: scope.organizationId,
      aiTechnicianId: profile.id,
      status: 'INVITED',
      invitedById: scope.actorUserId,
      internalCode: parsed.data.internalCode ?? null,
    },
    select: { id: true },
  });
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_TECHNICIAN_INVITED',
    targetType: 'CompanyTechnicianLink',
    targetId: link.id,
    organizationId: scope.organizationId,
    reason: parsed.data.note ?? null,
    after: { otherActiveCompanies: otherCompanies },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { linkId: link.id } };
}

export async function endLink(
  scope: SemenScope,
  linkId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ linkId: string }> | SvcFail> {
  const parsed = endLinkBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'REASON_REQUIRED', 'লিংক বন্ধ করার কারণ লিখুন (কমপক্ষে ১০ অক্ষর)।');
  const prisma = getPrisma();
  const link = await prisma.companyTechnicianLink.findFirst({
    where: { id: linkId, organizationId: scope.organizationId },
    select: { id: true, status: true, endedAt: true },
  });
  if (!link) {
    await noteMissedLookup(scope, 'companyTechnicianLink', linkId);
    return semenNotFound('লিংক');
  }
  if (link.endedAt) return { ok: true, value: { linkId: link.id } };
  const openIssues = await prisma.stockIssue.count({
    where: { linkId: link.id, status: StockIssueStatus.IN_TRANSIT },
  });
  if (openIssues > 0) return fail(409, 'OPEN_ISSUES', 'এই টেকনিশিয়ানের হাতে এখনো অমীমাংসিত স্ট্র ইস্যু আছে।');
  await prisma.companyTechnicianLink.update({
    where: { id: link.id },
    data: {
      status: 'ENDED',
      endedAt: new Date(),
      endedBy: scope.actorUserId,
      endReason: parsed.data.reason,
    },
  });
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_TECHNICIAN_LINK_ENDED',
    targetType: 'CompanyTechnicianLink',
    targetId: link.id,
    organizationId: scope.organizationId,
    reason: parsed.data.reason,
    before: { status: link.status },
    after: { status: 'ENDED' },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { linkId: link.id } };
}

export interface IssueRow {
  issueId: string;
  linkId: string;
  batchId: string;
  batchNo: string;
  bullCode: string | null;
  quantityIssued: number;
  quantityConfirmed: number | null;
  status: StockIssueStatus;
  issuedAt: string;
  confirmedAt: string | null;
  disputeReason: string | null;
  note: string | null;
  technicianName: string | null;
}

const issueSelect = {
  id: true,
  linkId: true,
  batchId: true,
  quantityIssued: true,
  quantityConfirmed: true,
  status: true,
  issuedAt: true,
  confirmedAt: true,
  disputeReason: true,
  note: true,
  batch: { select: { batchNo: true, bull: { select: { code: true } } } },
  link: { select: { technician: { select: { displayName: true } } } },
} as const;

type IssueShape = Prisma.StockIssueGetPayload<{ select: typeof issueSelect }>;

const shapeIssue = (i: IssueShape): IssueRow => ({
  issueId: i.id,
  linkId: i.linkId,
  batchId: i.batchId,
  batchNo: i.batch.batchNo,
  bullCode: i.batch.bull?.code ?? null,
  quantityIssued: i.quantityIssued,
  quantityConfirmed: i.quantityConfirmed,
  status: i.status,
  issuedAt: i.issuedAt.toISOString(),
  confirmedAt: i.confirmedAt?.toISOString() ?? null,
  disputeReason: i.disputeReason,
  note: i.note,
  technicianName: i.link.technician.displayName,
});

export async function listIssues(
  scope: SemenScope,
  filters: { status?: StockIssueStatus; linkId?: string } = {},
): Promise<SvcOk<{ items: IssueRow[]; total: number }> | SemenFail> {
  const where = {
    organizationId: scope.organizationId,
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.linkId ? { linkId: filters.linkId } : {}),
  };
  const prisma = getPrisma();
  const [rows, total] = await Promise.all([
    prisma.stockIssue.findMany({ where, orderBy: { issuedAt: 'desc' }, take: 200, select: issueSelect }),
    prisma.stockIssue.count({ where }),
  ]);
  return { ok: true, value: { items: rows.map(shapeIssue), total } };
}

export async function getIssue(scope: SemenScope, issueId: string): Promise<SvcOk<IssueRow> | SemenFail> {
  const issue = await ownIssue(scope, issueId);
  if (!issue) return semenNotFound('ইস্যু');
  const row = await getPrisma().stockIssue.findUnique({ where: { id: issue.id }, select: issueSelect });
  if (!row) return semenNotFound('ইস্যু');
  return { ok: true, value: shapeIssue(row) };
}

/**
 * Company issues straws to a linked technician. The company ledger is debited in the same transaction that
 * creates the issue, so an issue can never exist without its stock movement.
 */
export async function createIssue(
  scope: SemenScope,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ issueId: string; status: StockIssueStatus; quantityIssued: number }> | SvcFail> {
  const parsed = createIssueBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইস্যুর তথ্য সঠিক নয়।');
  const d = parsed.data;
  const prisma = getPrisma();

  const link = await activeLink(scope, d.linkId);
  if (!link) return semenNotFound('সক্রিয় টেকনিশিয়ান লিংক');
  const batch = await ownBatch(scope, d.batchId);
  if (!batch) return semenNotFound('ব্যাচ');
  if (batch.status !== 'APPROVED') return fail(409, 'BATCH_NOT_APPROVED', 'শুধু অনুমোদিত ব্যাচ ইস্যু করা যায়।');

  let result: SvcOk<{ issueId: string; status: StockIssueStatus; quantityIssued: number }> | SemenFail;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        const replay = await tx.stockIssue.findUnique({ where: { idempotencyKey: d.idempotencyKey } });
        if (replay) return { ok: true as const, value: { issueId: replay.id, status: replay.status, quantityIssued: replay.quantityIssued } };
        const issue = await tx.stockIssue.create({
          data: {
            organizationId: scope.organizationId,
            linkId: link.id,
            batchId: d.batchId,
            quantityIssued: d.straws,
            status: StockIssueStatus.IN_TRANSIT,
            issuedBy: scope.actorUserId,
            idempotencyKey: d.idempotencyKey,
            note: d.note ?? null,
          },
          select: { id: true, status: true, quantityIssued: true },
        });
        const movement = await applyCompanyMovementTx(tx, scope, {
          batchId: d.batchId,
          type: 'ISSUED_TO_TECHNICIAN',
          quantity: d.straws,
          reason: `Issued ${d.straws} straws to technician link ${link.internalCode ?? link.id}`,
          referenceType: 'STOCK_ISSUE',
          referenceId: issue.id,
          idempotencyKey: `issue-out:${issue.id}`,
        });
        if (!movement.ok) throw new Abort(movement);
        return { ok: true as const, value: { issueId: issue.id, status: issue.status, quantityIssued: issue.quantityIssued } };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (e) {
    if (e instanceof Abort) return e.failure;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const existing = await prisma.stockIssue.findUnique({ where: { idempotencyKey: d.idempotencyKey }, select: { id: true, status: true, quantityIssued: true } });
      if (existing) return { ok: true, value: { issueId: existing.id, status: existing.status, quantityIssued: existing.quantityIssued } };
    }
    throw e;
  }
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_STOCK_ISSUED',
    targetType: 'StockIssue',
    targetId: result.value.issueId,
    organizationId: scope.organizationId,
    after: { batchId: d.batchId, straws: d.straws },
    ...(request ? { request } : {}),
  });
  return result;
}

/** Cancels an in-transit issue and puts the straws back on the company shelf, in one transaction. */
export async function cancelIssue(
  scope: SemenScope,
  issueId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ issueId: string }> | SvcFail> {
  const parsed = cancelIssueBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'REASON_REQUIRED', 'বাতিলের কারণ লিখুন (কমপক্ষে ১০ অক্ষর)।');
  const issue = await ownIssue(scope, issueId);
  if (!issue) return semenNotFound('ইস্যু');
  if (issue.status !== StockIssueStatus.IN_TRANSIT) return fail(409, 'NOT_IN_TRANSIT', 'শুধু পথে থাকা ইস্যু বাতিল করা যায়।');
  const prisma = getPrisma();
  try {
    await prisma.$transaction(
      async (tx) => {
        const claimed = await tx.stockIssue.updateMany({
          where: { id: issue.id, status: StockIssueStatus.IN_TRANSIT },
          data: { status: StockIssueStatus.CANCELLED, disputeReason: parsed.data.reason },
        });
        if (claimed.count !== 1) throw new Abort(fail(409, 'NOT_IN_TRANSIT', 'শুধু পথে থাকা ইস্যু বাতিল করা যায়।'));
        const back = await applyCompanyMovementTx(tx, scope, {
          batchId: issue.batchId,
          type: 'RECEIVED_BACK',
          quantity: issue.quantityIssued,
          reason: `Issue cancelled: ${parsed.data.reason}`,
          referenceType: 'STOCK_ISSUE',
          referenceId: issue.id,
          idempotencyKey: `issue-cancel:${issue.id}`,
        });
        if (!back.ok) throw new Abort(back);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (e) {
    if (e instanceof Abort) return e.failure;
    throw e;
  }
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_STOCK_ISSUE_CANCELLED',
    targetType: 'StockIssue',
    targetId: issue.id,
    organizationId: scope.organizationId,
    reason: parsed.data.reason,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { issueId: issue.id } };
}

// ── Technician side (partner app) ─────────────────────────────────────────────────────────────────────────

export interface TechnicianLinkView {
  linkId: string;
  organizationNameBn: string;
  organizationNameEn: string;
  status: string;
  internalCode: string | null;
  invitedAt: string;
  acceptedAt: string | null;
  endedAt: string | null;
  /** Exactly what the company is allowed to see about this technician — shown before accepting. */
  visibility: string[];
}

const COMPANY_VISIBILITY = [
  'semen.usage.view: service date, upazila, breed, bull and batch, straws, pregnancy result',
  'semen.technicians.view: your display name and area, straw balances issued by this company',
];

export async function technicianLinks(userId: string): Promise<SvcOk<{ items: TechnicianLinkView[]; pending: number }> | SemenFail> {
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  const rows = await prisma.companyTechnicianLink.findMany({
    where: { aiTechnicianId: profile.id },
    orderBy: [{ status: 'asc' }, { invitedAt: 'desc' }],
    take: 100,
    select: {
      id: true,
      status: true,
      internalCode: true,
      invitedAt: true,
      acceptedAt: true,
      endedAt: true,
      organization: { select: { nameBn: true, nameEn: true } },
    },
  });
  return {
    ok: true,
    value: {
      items: rows.map((r) => ({
        linkId: r.id,
        organizationNameBn: r.organization.nameBn,
        organizationNameEn: r.organization.nameEn,
        status: r.status,
        internalCode: r.internalCode,
        invitedAt: r.invitedAt.toISOString(),
        acceptedAt: r.acceptedAt?.toISOString() ?? null,
        endedAt: r.endedAt?.toISOString() ?? null,
        visibility: COMPANY_VISIBILITY,
      })),
      pending: rows.filter((r) => r.status === 'INVITED').length,
    },
  };
}

/** One semen company a technician may ask to work for, plus whatever link they already have with it. */
export interface JoinableCompany {
  organizationId: string;
  nameBn: string;
  nameEn: string;
  shortName: string | null;
  address: string | null;
  /** `NONE` means the technician can apply right now; anything else is an existing link in that state. */
  linkState: 'NONE' | 'REQUESTED' | 'INVITED' | 'ACTIVE' | 'ENDED';
}

/**
 * The companies a technician can ask to join.
 *
 * Only operating semen companies are listed: a suspended or pending organisation is not somewhere a new technician
 * should be sending straws. The technician's own live links are folded in so the app can show "applied" instead of
 * letting them apply twice, and the search runs over both names plus the short name.
 */
export async function listJoinableCompanies(
  userId: string,
  q?: string,
): Promise<SvcOk<{ items: JoinableCompany[] }> | SemenFail> {
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');

  const search = q?.trim();
  const rows = await prisma.organization.findMany({
    where: {
      type: 'SEMEN_COMPANY',
      status: 'ACTIVE',
      ...(search
        ? {
            OR: [
              { nameBn: { contains: search, mode: 'insensitive' } },
              { nameEn: { contains: search, mode: 'insensitive' } },
              { shortName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    orderBy: { nameEn: 'asc' },
    take: 50,
    select: { id: true, nameBn: true, nameEn: true, shortName: true, address: true },
  });

  const links = await prisma.companyTechnicianLink.findMany({
    where: { aiTechnicianId: profile.id, organizationId: { in: rows.map((r) => r.id) } },
    orderBy: { invitedAt: 'desc' },
    select: { organizationId: true, status: true },
  });
  // Newest first, so the first row seen for an organisation is the link that matters.
  const stateByOrg = new Map<string, JoinableCompany['linkState']>();
  for (const link of links) {
    if (stateByOrg.has(link.organizationId)) continue;
    stateByOrg.set(link.organizationId, link.status as JoinableCompany['linkState']);
  }

  return {
    ok: true,
    value: {
      items: rows.map((row) => ({
        organizationId: row.id,
        nameBn: row.nameBn,
        nameEn: row.nameEn,
        shortName: row.shortName,
        address: row.address,
        linkState: stateByOrg.get(row.id) ?? 'NONE',
      })),
    },
  };
}

export const applyToCompanyBodySchema = z
  .object({
    organizationId: z.string().trim().min(1).max(64),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

/**
 * A technician asks a company to take them on.
 *
 * The row is created as `REQUESTED`, not `INVITED`: the company answers it from the portal, and until it does the
 * technician has no access to that company's straws, services or reports. `invitedById` still has to hold a user —
 * here it is the technician who raised the row, which is what the audit trail should say anyway.
 */
export async function applyToCompany(
  userId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ linkId: string; status: string }> | SemenFail> {
  const parsed = applyToCompanyBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', 'তথ্য সঠিক নয়।');
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');

  const organization = await prisma.organization.findFirst({
    where: { id: parsed.data.organizationId, type: 'SEMEN_COMPANY', status: 'ACTIVE' },
    select: { id: true },
  });
  if (!organization) return fail(404, 'COMPANY_NOT_FOUND', 'এই প্রতিষ্ঠান পাওয়া যায়নি।');

  const live = await prisma.companyTechnicianLink.findFirst({
    where: { organizationId: organization.id, aiTechnicianId: profile.id, endedAt: null },
    select: { id: true, status: true },
  });
  if (live) {
    return live.status === 'REQUESTED'
      ? fail(409, 'REQUEST_PENDING', 'এই প্রতিষ্ঠানে আপনার আবেদন আগেই জমা হয়েছে।')
      : fail(409, 'LINK_EXISTS', 'এই প্রতিষ্ঠানের সঙ্গে আপনার লিংক আগেই আছে।');
  }

  const row = await prisma.companyTechnicianLink.create({
    data: {
      organizationId: organization.id,
      aiTechnicianId: profile.id,
      status: 'REQUESTED',
      invitedById: userId,
      appliedAt: new Date(),
      applicationNote: parsed.data.note && parsed.data.note.length > 0 ? parsed.data.note : null,
    },
    select: { id: true, status: true },
  });

  await recordAdminAudit({
    actorUserId: userId,
    actorRole: 'AI_TECHNICIAN',
    action: 'SEMEN_TECHNICIAN_APPLIED',
    targetType: 'CompanyTechnicianLink',
    targetId: row.id,
    organizationId: organization.id,
    after: { status: row.status, note: parsed.data.note ?? null } as Prisma.InputJsonValue,
    ...(request ? { request } : {}),
  });

  return { ok: true, value: { linkId: row.id, status: row.status } };
}

export async function respondToLink(
  userId: string,
  linkId: string,
  accept: boolean,
  request?: Request,
): Promise<SvcOk<{ linkId: string; status: string }> | SvcFail> {
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  const link = await prisma.companyTechnicianLink.findFirst({
    where: { id: linkId, aiTechnicianId: profile.id },
    select: { id: true, status: true, organizationId: true },
  });
  if (!link) return semenNotFound('লিংক');
  if (link.status !== 'INVITED') return fail(409, 'NOT_INVITED', 'এই আমন্ত্রণ আর সক্রিয় নেই।');
  const now = new Date();
  await prisma.companyTechnicianLink.update({
    where: { id: link.id },
    data: accept
      ? { status: 'ACTIVE', acceptedAt: now, declinedAt: null }
      : { status: 'ENDED', declinedAt: now, endedAt: now, endedBy: userId, endReason: 'Declined by technician' },
  });
  await recordAdminAudit({
    actorUserId: userId,
    actorRole: 'AI_TECHNICIAN',
    action: accept ? 'SEMEN_LINK_ACCEPTED' : 'SEMEN_LINK_DECLINED',
    targetType: 'CompanyTechnicianLink',
    targetId: link.id,
    organizationId: link.organizationId,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { linkId: link.id, status: accept ? 'ACTIVE' : 'ENDED' } };
}

export async function technicianIssues(
  userId: string,
  filters: { status?: StockIssueStatus } = {},
): Promise<SvcOk<{ items: IssueRow[]; pending: number }> | SemenFail> {
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  const where = {
    link: { aiTechnicianId: profile.id },
    ...(filters.status ? { status: filters.status } : {}),
  };
  const [rows, pending] = await Promise.all([
    prisma.stockIssue.findMany({ where, orderBy: { issuedAt: 'desc' }, take: 200, select: issueSelect }),
    prisma.stockIssue.count({ where: { link: { aiTechnicianId: profile.id }, status: StockIssueStatus.IN_TRANSIT } }),
  ]);
  return { ok: true, value: { items: rows.map(shapeIssue), pending } };
}

/**
 * Technician confirms — or disputes — the count of a delivery.
 *
 * One transaction: claim the issue row, credit the technician's own lot through the technician ledger, and return
 * any shortfall to the company's shelf. Every ledger key is derived from the issue id, so a retry after a network
 * failure cannot double-post.
 */
export async function confirmIssue(
  userId: string,
  issueId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ status: StockIssueStatus; quantityConfirmed: number }> | SvcFail> {
  const parsed = confirmIssueBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'সংখ্যাটি সঠিক নয়।');
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  const issue = await prisma.stockIssue.findFirst({
    where: { id: issueId, link: { aiTechnicianId: profile.id } },
    select: { id: true, organizationId: true, batchId: true, quantityIssued: true, status: true },
  });
  if (!issue) return semenNotFound('ইস্যু');

  const service = await prisma.aiTechnicianService.findFirst({
    where: { aiTechnicianId: profile.id, semenServiceTemplateId: { not: null } },
    select: { id: true },
  });
  if (!service) return fail(409, 'NO_SEMEN_SERVICE', 'আগে একটি সিমেন সেবা যোগ করুন, তারপর স্টক বুঝে নিন।');

  const confirmed = parsed.data.quantityConfirmed;
  if (confirmed > issue.quantityIssued) return fail(422, 'OVER_CONFIRM', 'ইস্যুর চেয়ে বেশি সংখ্যা নিশ্চিত করা যাবে না।');
  const disputed = confirmed !== issue.quantityIssued;
  if (disputed && !parsed.data.disputeReason) return fail(422, 'REASON_REQUIRED', 'কম সংখ্যা হলে কারণ লিখুন।');

  const scope: SemenScope = {
    organizationId: issue.organizationId,
    semenProviderId: '',
    actorUserId: userId,
    actorRole: 'AI_TECHNICIAN',
  };
  let result: SvcOk<{ status: StockIssueStatus; quantityConfirmed: number }> | SemenFail;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        const batch = await tx.semenBatch.findUnique({
          where: { id: issue.batchId },
          select: { id: true, batchNo: true, expiresOn: true, semenProviderId: true },
        });
        if (!batch) throw new Abort(semenNotFound('ব্যাচ'));
        const claimed = await tx.stockIssue.updateMany({
          where: { id: issue.id, status: StockIssueStatus.IN_TRANSIT },
          data: {
            status: disputed ? StockIssueStatus.DISPUTED : StockIssueStatus.CONFIRMED,
            quantityConfirmed: confirmed,
            confirmedAt: new Date(),
            confirmedBy: userId,
            disputeReason: disputed ? (parsed.data.disputeReason ?? null) : null,
          },
        });
        if (claimed.count !== 1) throw new Abort(fail(409, 'ALREADY_SETTLED', 'এই ইস্যু আগেই নিষ্পত্তি হয়েছে।'));

        if (confirmed > 0) {
          const lot =
            (await tx.technicianSemenInventory.findFirst({
              where: { aiTechnicianServiceId: service.id, semenBatchId: batch.id, isActive: true },
              select: { id: true },
            })) ??
            (await tx.technicianSemenInventory.create({
              data: {
                aiTechnicianServiceId: service.id,
                currentQuantity: 0,
                reservedQuantity: 0,
                usedQuantity: 0,
                semenBatchId: batch.id,
                batchNumber: batch.batchNo,
                expiryDate: batch.expiresOn,
                sourceNote: 'Received from semen company',
              },
              select: { id: true },
            }));
          try {
            await applyMovementTx(
              tx,
              {
                inventoryId: lot.id,
                type: 'RECEIVED',
                quantity: confirmed,
                reason: `Received ${confirmed} straws from semen company`,
                actorUserId: userId,
                actorRole: 'AI_TECHNICIAN',
                referenceType: 'STOCK_ISSUE',
                referenceId: issue.id,
                idempotencyKey: `issue-confirm:${issue.id}`,
              },
              { userId, role: 'AI_TECHNICIAN' },
            );
          } catch (e) {
            if (e instanceof SemenStockError) throw new Abort(fail(e.status, e.code, e.message));
            throw e;
          }
        }

        const shortfall = issue.quantityIssued - confirmed;
        if (shortfall > 0) {
          const back = await applyCompanyMovementTx(
            tx,
            { ...scope, semenProviderId: batch.semenProviderId },
            {
              batchId: batch.id,
              type: 'RECEIVED_BACK',
              quantity: shortfall,
              reason: `Shortfall confirmed by technician: ${parsed.data.disputeReason ?? 'count mismatch'}`,
              referenceType: 'STOCK_ISSUE',
              referenceId: issue.id,
              idempotencyKey: `issue-return:${issue.id}`,
            },
          );
          if (!back.ok) throw new Abort(back);
        }
        return { ok: true as const, value: { status: disputed ? StockIssueStatus.DISPUTED : StockIssueStatus.CONFIRMED, quantityConfirmed: confirmed } };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (e) {
    if (e instanceof Abort) return e.failure;
    throw e;
  }
  await recordAdminAudit({
    actorUserId: userId,
    actorRole: 'AI_TECHNICIAN',
    action: 'SEMEN_STOCK_ISSUE_CONFIRMED',
    targetType: 'StockIssue',
    targetId: issue.id,
    organizationId: issue.organizationId,
    reason: parsed.data.disputeReason ?? null,
    after: { quantityIssued: issue.quantityIssued, quantityConfirmed: confirmed },
    ...(request ? { request } : {}),
  });
  return result;
}

/**
 * The technician ends an active link from their own side.
 *
 * Refused while a delivery is still in transit: the company ledger has already been debited for those straws, so
 * the count has to be confirmed or disputed first — otherwise the two ledgers would disagree forever.
 */
export async function technicianEndLink(
  userId: string,
  linkId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ linkId: string }> | SvcFail> {
  const parsed = endLinkBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'REASON_REQUIRED', 'লিংক বন্ধ করার কারণ লিখুন (কমপক্ষে ১০ অক্ষর)।');
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  const link = await prisma.companyTechnicianLink.findFirst({
    where: { id: linkId, aiTechnicianId: profile.id },
    select: { id: true, status: true, endedAt: true, organizationId: true },
  });
  if (!link) return semenNotFound('লিংক');
  if (link.endedAt) return { ok: true, value: { linkId: link.id } };
  if (link.status !== 'ACTIVE') return fail(409, 'NOT_ACTIVE', 'শুধু সক্রিয় লিংক নিজে বন্ধ করা যায়।');
  const open = await prisma.stockIssue.count({ where: { linkId: link.id, status: StockIssueStatus.IN_TRANSIT } });
  if (open > 0) return fail(409, 'OPEN_ISSUES', 'আগে পথে থাকা স্ট্র বুঝে নিন বা জানান, তারপর লিংক বন্ধ করুন।');
  await prisma.companyTechnicianLink.update({
    where: { id: link.id },
    data: {
      status: 'ENDED',
      endedAt: new Date(),
      endedBy: userId,
      endReason: parsed.data.reason,
    },
  });
  await recordAdminAudit({
    actorUserId: userId,
    actorRole: 'AI_TECHNICIAN',
    action: 'SEMEN_LINK_ENDED_BY_TECHNICIAN',
    targetType: 'CompanyTechnicianLink',
    targetId: link.id,
    organizationId: link.organizationId,
    reason: parsed.data.reason,
    before: { status: link.status },
    after: { status: 'ENDED' },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { linkId: link.id } };
}

export interface TechnicianStockLot {
  lotId: string;
  batchId: string | null;
  batchNo: string | null;
  bullCode: string | null;
  bullNameBn: string | null;
  bullNameEn: string | null;
  expiresOn: string | null;
  onHand: number;
  reserved: number;
  used: number;
  minStock: number | null;
  isActive: boolean;
  storageNote: string | null;
  companyNameBn: string | null;
  companyNameEn: string | null;
}

/**
 * The technician's own shelf, with the company each lot came from.
 *
 * Attribution comes from the technician's own `StockIssue` rows, not from the batch: a batch belongs to one
 * provider, but the straws on the shelf are only there because some company issued them, and that is the name the
 * screen has to show.
 */
export async function technicianCompanyStock(
  userId: string,
): Promise<SvcOk<{ items: TechnicianStockLot[]; totalOnHand: number }> | SemenFail> {
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  const lots = await prisma.technicianSemenInventory.findMany({
    where: {
      isActive: true,
      semenBatchId: { not: null },
      aiTechnicianService: { aiTechnicianId: profile.id },
    },
    orderBy: { updatedAt: 'desc' },
    take: 200,
    select: {
      id: true,
      currentQuantity: true,
      reservedQuantity: true,
      usedQuantity: true,
      batchNumber: true,
      expiryDate: true,
      semenBatchId: true,
      minStockAlert: true,
      isActive: true,
      storageNote: true,
      semenBatch: {
        select: {
          batchNo: true,
          expiresOn: true,
          bull: { select: { code: true, name: true, nameBn: true } },
        },
      },
    },
  });
  const batchIds = [...new Set(lots.map((l) => l.semenBatchId).filter((id): id is string => Boolean(id)))];
  const issues =
    batchIds.length === 0
      ? []
      : await prisma.stockIssue.findMany({
          where: {
            batchId: { in: batchIds },
            link: { aiTechnicianId: profile.id },
            status: { in: [StockIssueStatus.CONFIRMED, StockIssueStatus.DISPUTED] },
          },
          orderBy: { issuedAt: 'desc' },
          select: { batchId: true, organization: { select: { nameBn: true, nameEn: true } } },
        });
  const companyByBatch = new Map<string, { nameBn: string; nameEn: string }>();
  for (const row of issues) {
    if (!companyByBatch.has(row.batchId)) companyByBatch.set(row.batchId, row.organization);
  }
  const items: TechnicianStockLot[] = lots.map((lot) => {
    const company = lot.semenBatchId ? companyByBatch.get(lot.semenBatchId) : undefined;
    return {
      lotId: lot.id,
      batchId: lot.semenBatchId,
      batchNo: lot.semenBatch?.batchNo ?? lot.batchNumber,
      bullCode: lot.semenBatch?.bull?.code ?? null,
      bullNameBn: lot.semenBatch?.bull?.nameBn ?? null,
      bullNameEn: lot.semenBatch?.bull?.name ?? null,
      expiresOn: (lot.semenBatch?.expiresOn ?? lot.expiryDate)?.toISOString() ?? null,
      onHand: Math.max(0, lot.currentQuantity - lot.reservedQuantity),
      reserved: lot.reservedQuantity,
      used: lot.usedQuantity,
      minStock: lot.minStockAlert,
      isActive: lot.isActive,
      storageNote: lot.storageNote,
      companyNameBn: company?.nameBn ?? null,
      companyNameEn: company?.nameEn ?? null,
    };
  });
  return {
    ok: true,
    value: {
      items,
      totalOnHand: items.reduce((sum, lot) => sum + lot.onHand, 0),
    },
  };
}

export const useStrawsBodySchema = z
  .object({
    quantity: z.number().int().min(1).max(1_000),
    reason: z.string().trim().min(3).max(300),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

export const writeOffBodySchema = z
  .object({
    quantity: z.number().int().min(1).max(1_000),
    reason: z.string().trim().min(3).max(300),
    idempotencyKey: z.string().trim().min(8).max(128),
    /** `DAMAGED` for straws broken or destroyed; `EXPIRED_WRITEOFF` for straws past their date. */
    kind: z.enum(['DAMAGED', 'EXPIRED_WRITEOFF']).optional(),
  })
  .strict();

export interface TechnicianLotLedgerRow {
  movementId: string;
  type: string;
  quantityDelta: number;
  balanceAfter: number;
  reason: string;
  referenceType: string | null;
  referenceId: string | null;
  createdAt: string;
}

export interface TechnicianLotDetail extends TechnicianStockLot {
  batchId: string | null;
  bullNameBn: string | null;
  bullNameEn: string | null;
  minStock: number | null;
  isActive: boolean;
  storageNote: string | null;
  movements: TechnicianLotLedgerRow[];
}

/**
 * One lot of the technician's own shelf with the movements that built it.
 *
 * Reads through `technicianSemenInventory` scoped to this technician, so another technician's lot id is a 404 that
 * cannot be told apart from a typo. The ledger is the same rows the stock service writes; nothing is recomputed here.
 */
export async function technicianLotDetail(
  userId: string,
  lotId: string,
  limit = 50,
): Promise<SvcOk<TechnicianLotDetail> | SemenFail> {
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  const lot = await prisma.technicianSemenInventory.findFirst({
    where: { id: lotId, aiTechnicianService: { aiTechnicianId: profile.id } },
    select: {
      id: true,
      currentQuantity: true,
      reservedQuantity: true,
      usedQuantity: true,
      batchNumber: true,
      expiryDate: true,
      minStockAlert: true,
      isActive: true,
      storageNote: true,
      semenBatchId: true,
      semenBatch: {
        select: {
          batchNo: true,
          expiresOn: true,
          bull: { select: { code: true, name: true, nameBn: true } },
        },
      },
      stockMovements: {
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 200),
        select: {
          id: true,
          type: true,
          quantityDelta: true,
          balanceAfter: true,
          reason: true,
          referenceType: true,
          referenceId: true,
          createdAt: true,
        },
      },
    },
  });
  if (!lot) return semenNotFound('লট');
  const company = lot.semenBatchId
    ? await prisma.stockIssue.findFirst({
        where: {
          batchId: lot.semenBatchId,
          link: { aiTechnicianId: profile.id },
          status: { in: [StockIssueStatus.CONFIRMED, StockIssueStatus.DISPUTED] },
        },
        orderBy: { issuedAt: 'desc' },
        select: { organization: { select: { nameBn: true, nameEn: true } } },
      })
    : null;
  return {
    ok: true,
    value: {
      lotId: lot.id,
      batchId: lot.semenBatchId,
      batchNo: lot.semenBatch?.batchNo ?? lot.batchNumber,
      bullCode: lot.semenBatch?.bull?.code ?? null,
      bullNameBn: lot.semenBatch?.bull?.nameBn ?? null,
      bullNameEn: lot.semenBatch?.bull?.name ?? null,
      expiresOn: (lot.semenBatch?.expiresOn ?? lot.expiryDate)?.toISOString() ?? null,
      onHand: Math.max(0, lot.currentQuantity - lot.reservedQuantity),
      reserved: lot.reservedQuantity,
      used: lot.usedQuantity,
      minStock: lot.minStockAlert,
      isActive: lot.isActive,
      storageNote: lot.storageNote,
      companyNameBn: company?.organization.nameBn ?? null,
      companyNameEn: company?.organization.nameEn ?? null,
      movements: lot.stockMovements.map((m) => ({
        movementId: m.id,
        type: m.type,
        quantityDelta: m.quantityDelta,
        balanceAfter: m.balanceAfter,
        reason: m.reason,
        referenceType: m.referenceType,
        referenceId: m.referenceId,
        createdAt: m.createdAt.toISOString(),
      })),
    },
  };
}

/**
 * Straws the technician destroyed or found broken.
 *
 * `DAMAGED` is not `USED`: it lowers the shelf but never raises `usedQuantity`, so a company's usage report — which
 * counts inseminations — cannot mistake a broken straw for a service performed. Admin-only `CORRECTION` stays
 * admin-only; this is the one adjusting movement a technician may post themselves, and it can only remove stock.
 */
export async function technicianDamageStraws(
  userId: string,
  lotId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ lotId: string; movementId: string; balanceAfter: number; onHand: number; writtenOff: number }> | SvcFail> {
  const parsed = writeOffBodySchema.safeParse(input);
  if (!parsed.success) {
    return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'সংখ্যা বা কারণ সঠিক নয়।');
  }
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  try {
    const result = await prisma.$transaction(async (tx) => {
      const lot = await tx.technicianSemenInventory.findFirst({
        where: { id: lotId, aiTechnicianService: { aiTechnicianId: profile.id } },
        select: { id: true },
      });
      if (!lot) throw new Abort(semenNotFound('লট'));
      const moved = await applyMovementTx(
        tx,
        {
          inventoryId: lot.id,
          type: parsed.data.kind ?? 'DAMAGED',
          quantity: parsed.data.quantity,
          reason: parsed.data.reason,
          actorUserId: userId,
          actorRole: 'AI_TECHNICIAN',
          referenceType: parsed.data.kind ?? 'DAMAGED_STRAW',
          idempotencyKey: parsed.data.idempotencyKey,
        },
        { userId, role: 'AI_TECHNICIAN' },
      );
      return {
        lotId: lot.id,
        movementId: moved.movementId,
        balanceAfter: moved.balanceAfter,
        onHand: Math.max(0, moved.currentQuantity - moved.reservedQuantity),
        writtenOff: parsed.data.quantity,
      };
    });
    await recordAdminAudit({
      actorUserId: userId,
      actorRole: 'AI_TECHNICIAN',
      action: 'SEMEN_TECHNICIAN_STRAW_DAMAGED',
      targetType: 'TechnicianSemenInventory',
      targetId: result.lotId,
      reason: parsed.data.reason,
      after: { quantity: parsed.data.quantity, onHand: result.onHand },
      ...(request ? { request } : {}),
    });
    return { ok: true, value: result };
  } catch (e) {
    if (e instanceof Abort) return e.failure;
    if (e instanceof SemenStockError) return fail(e.status, e.code, e.message);
    throw e;
  }
}

/**
 * The technician draws straws out of their own shelf for a service they just performed.
 *
 * The lot is the bull and the batch — a lot only exists because a company issued that batch, so recording usage
 * against it is what keeps the two ledgers talking. Ownership is re-checked inside the transaction: the lot must
 * hang off this technician's own service, or it is simply not found.
 */
export async function technicianUseStraws(
  userId: string,
  lotId: string,
  input: unknown,
  request?: Request,
): Promise<
  SvcOk<{ lotId: string; movementId: string; balanceAfter: number; onHand: number; used: number }> | SvcFail
> {
  const parsed = useStrawsBodySchema.safeParse(input);
  if (!parsed.success) {
    return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'সংখ্যা বা কারণ সঠিক নয়।');
  }
  const prisma = getPrisma();
  const profile = await prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) return fail(404, 'NO_PROFILE', 'টেকনিশিয়ান প্রোফাইল পাওয়া যায়নি।');
  try {
    const result = await prisma.$transaction(async (tx) => {
      const lot = await tx.technicianSemenInventory.findFirst({
        where: { id: lotId, aiTechnicianService: { aiTechnicianId: profile.id } },
        select: { id: true, currentQuantity: true, reservedQuantity: true, usedQuantity: true, semenBatchId: true },
      });
      if (!lot) throw new Abort(semenNotFound('লট'));
      const moved = await applyMovementTx(
        tx,
        {
          inventoryId: lot.id,
          type: 'USED',
          quantity: parsed.data.quantity,
          reason: parsed.data.reason,
          actorUserId: userId,
          actorRole: 'AI_TECHNICIAN',
          referenceType: 'SERVICE',
          idempotencyKey: parsed.data.idempotencyKey,
        },
        { userId, role: 'AI_TECHNICIAN' },
      );
      return {
        lotId: lot.id,
        movementId: moved.movementId,
        balanceAfter: moved.balanceAfter,
        onHand: Math.max(0, moved.currentQuantity - moved.reservedQuantity),
        used: lot.usedQuantity + parsed.data.quantity,
      };
    });
    await recordAdminAudit({
      actorUserId: userId,
      actorRole: 'AI_TECHNICIAN',
      action: 'SEMEN_TECHNICIAN_STRAW_USED',
      targetType: 'TechnicianSemenInventory',
      targetId: result.lotId,
      reason: parsed.data.reason,
      after: { quantity: parsed.data.quantity, onHand: result.onHand },
      ...(request ? { request } : {}),
    });
    return { ok: true, value: result };
  } catch (e) {
    if (e instanceof Abort) return e.failure;
    if (e instanceof SemenStockError) return fail(e.status, e.code, e.message);
    throw e;
  }
}
