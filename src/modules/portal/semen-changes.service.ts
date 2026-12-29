/**
 * Semen company portal — changes to records that are already approved.
 *
 * A company may create a bull or a batch directly; it lands as `PENDING_VERIFICATION` and an admin decides.
 * Once a record is approved it stops being freely editable: the company proposes the change, the admin reviews
 * it, and only an approval writes to the real row. That keeps "what the company says" and "what the vet council
 * verified" distinguishable in the audit trail, which is the whole point of the review queue.
 */
import { z } from 'zod';


import type { AdminActor, SvcFail, SvcOk } from './organization.service.js';
import { recordAdminAudit, recordPortalAccess } from './portal-audit.js';
import { ownBatch, ownBull, semenFail, semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';
import { Prisma, SemenBullStatus, SemenBatchStatus, SemenChangeRequestStatus, SemenChangeTargetType } from '../../generated/prisma/index.js';
import { AiTechnicianStatus, CompanyLinkStatus, ProviderStatus, UserStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

const fail = semenFail;

export interface ChangesOk<T> { ok: true; value: T }

const isoDate = z.union([z.coerce.date(), z.null()]);

/**
 * Pedigree tree. Two parents, four grandparents and up to eight great-grandparents — the depth a studbook page
 * actually prints. Every node is optional, so a partner can fill in what the certificate states and no more.
 */
export const pedigreeNodeSchema = z
  .object({
    name: z.string().trim().max(160).optional(),
    code: z.string().trim().max(96).optional(),
    breed: z.string().trim().max(96).optional(),
    registrationNo: z.string().trim().max(96).optional(),
    origin: z.string().trim().max(96).optional(),
  })
  .strict();

export const pedigreeSchema = z
  .object({
    sire: pedigreeNodeSchema.optional(),
    dam: pedigreeNodeSchema.optional(),
    paternalGrandsire: pedigreeNodeSchema.optional(),
    paternalGranddam: pedigreeNodeSchema.optional(),
    maternalGrandsire: pedigreeNodeSchema.optional(),
    maternalGranddam: pedigreeNodeSchema.optional(),
    greatGrandparents: z.array(pedigreeNodeSchema).max(8).optional(),
  })
  .strict();

/**
 * A stud-published genetic proof. Trait codes are free text because every breed association names its own
 * (milk, fat, SCS, DPR, …); the values are what the partner copies off the published sheet.
 */
export const geneticTraitSchema = z
  .object({
    code: z.string().trim().min(1).max(32),
    label: z.string().trim().max(120).optional(),
    value: z.number().finite(),
    unit: z.string().trim().max(16).optional(),
    reliability: z.number().min(0).max(100).optional(),
    percentile: z.number().min(0).max(100).optional(),
  })
  .strict();

export const geneticEvaluationSchema = z
  .object({
    provider: z.string().trim().max(120).optional(),
    testDate: z.string().trim().max(32).optional(),
    referencePopulation: z.string().trim().max(160).optional(),
    traits: z.array(geneticTraitSchema).max(40),
  })
  .strict();

const shortText = (max: number) => z.string().trim().max(max).nullable().optional();
const optDate = z.union([z.coerce.date(), z.null()]).optional();

/** Fields a company may propose for a bull. Anything outside this list is rejected, not silently dropped. */
export const bullProposalSchema = z
  .object({
    code: z.string().trim().min(1).max(64).optional(),
    name: z.string().trim().max(120).nullable().optional(),
    nameBn: shortText(160),
    breedId: z.string().trim().max(64).nullable().optional(),
    birthDate: isoDate.optional(),
    pedigreeJson: z.union([pedigreeSchema, z.null()]).optional(),
    healthCertFileIds: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
    nationalRegistrationNo: shortText(96),
    registrationBody: shortText(120),
    registrationDate: optDate,
    tagNo: shortText(64),
    colorMarkings: shortText(160),
    hornStatus: shortText(48),
    sireId: shortText(96),
    sireName: shortText(160),
    sireBreed: shortText(96),
    sireRegistrationNo: shortText(96),
    paternalGrandsireName: shortText(160),
    paternalGranddamName: shortText(160),
    damId: shortText(96),
    damName: shortText(160),
    damBreed: shortText(96),
    damRegistrationNo: shortText(96),
    damSireName: shortText(160),
    maternalGranddamName: shortText(160),
    damLactationCount: z.number().int().min(0).max(30).nullable().optional(),
    damDailyMilkLitres: z.number().min(0).max(200).nullable().optional(),
    damTotalMilkLitres: z.number().min(0).max(200_000).nullable().optional(),
    damFatPercent: z.number().min(0).max(20).nullable().optional(),
    damProteinPercent: z.number().min(0).max(20).nullable().optional(),
    birthWeightKg: z.number().min(0).max(200).nullable().optional(),
    currentWeightKg: z.number().min(0).max(2000).nullable().optional(),
    heightAtWithersCm: z.number().min(0).max(300).nullable().optional(),
    bodyLengthCm: z.number().min(0).max(300).nullable().optional(),
    heartGirthCm: z.number().min(0).max(300).nullable().optional(),
    bodyConditionScore: z.number().min(1).max(5).nullable().optional(),
    conceptionRatePercent: z.number().min(0).max(100).nullable().optional(),
    easeOfCalvingScore: z.number().min(1).max(5).nullable().optional(),
    stillbirthRatePercent: z.number().min(0).max(100).nullable().optional(),
    repeatBreedingPercent: z.number().min(0).max(100).nullable().optional(),
    inbreedingCoeffPercent: z.number().min(-10).max(100).nullable().optional(),
    geneticEvaluationJson: z.union([geneticEvaluationSchema, z.null()]).optional(),
    countryOfOrigin: shortText(96),
    studName: shortText(160),
    importerName: shortText(160),
    bloodline: shortText(160),
    semenType: shortText(48),
    taglineBn: shortText(200),
    taglineEn: shortText(200),
    summaryBn: shortText(600),
    summaryEn: shortText(600),
    descriptionBn: shortText(20_000),
    descriptionEn: shortText(20_000),
    certifyingBody: z.string().trim().max(16).nullable().optional(),
    certificationDate: isoDate.optional(),
  })
  .strict();

export const batchProposalSchema = z
  .object({
    batchNo: z.string().trim().min(1).max(64).optional(),
    bullId: z.string().trim().min(1).nullable().optional(),
    producedOn: isoDate.optional(),
    expiresOn: isoDate.optional(),
    strawsTotal: z.number().int().min(1).max(1_000_000).nullable().optional(),
    motilityPostThaw: z.number().min(0).max(100).nullable().optional(),
    storageNote: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

export const changeReasonSchema = z.string().trim().min(10).max(500);

export type BullProposal = z.infer<typeof bullProposalSchema>;
export type BatchProposal = z.infer<typeof batchProposalSchema>;

/**
 * The write shapes below stay field-for-field copies of the Prisma inputs rather than
 * `Prisma.SemenBullUncheckedUpdateInput`, because the same object is used for create and for update.
 *
 * `toBullPatch` builds the payload from the parsed schema instead of hand-copying sixty fields. The soundness of
 * that comes from `BULL_PROPOSAL_KEYS_ARE_COLUMNS` below: if the schema ever grows a key that is not a column of
 * `SemenBull`, the typecheck fails here rather than at runtime.
 */
export type BullFields = Omit<
  Prisma.SemenBullUncheckedCreateInput,
  'id' | 'semenProviderId' | 'code' | 'createdAt' | 'updatedAt' | 'status'
> & { code?: string };

type NonColumnProposalKeys = Exclude<keyof BullProposal, keyof Prisma.SemenBullUncheckedCreateInput>;
const BULL_PROPOSAL_KEYS_ARE_COLUMNS: NonColumnProposalKeys extends never ? true : never = true;
void BULL_PROPOSAL_KEYS_ARE_COLUMNS;

const BULL_JSON_FIELDS = new Set<keyof BullProposal>(['pedigreeJson', 'geneticEvaluationJson']);

export interface BatchFields {
  batchNo?: string;
  bullId?: string | null;
  producedOn?: Date | null;
  expiresOn?: Date | null;
  strawsTotal?: number | null;
  motilityPostThaw?: number | null;
  storageNote?: string | null;
}

/**
 * Builds a Prisma write payload containing only the keys the caller actually supplied.
 *
 * The repo compiles with `exactOptionalPropertyTypes`, where `{ name: undefined }` is not the same as `{}` — and
 * Prisma would happily write `null` for a key the client never mentioned. So an absent key stays absent: the loop
 * skips `undefined` and copies everything else verbatim. A `null` on a JSON column becomes `Prisma.JsonNull`
 * because Prisma refuses a bare `null` there (it means "no change" in its own input type).
 */
export function toBullPatch(v: BullProposal): BullFields {
  const d: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    if (value === undefined) continue;
    d[key] = BULL_JSON_FIELDS.has(key as keyof BullProposal) && value === null ? Prisma.JsonNull : value;
  }
  return d as BullFields;
}

export function toBatchPatch(v: BatchProposal): BatchFields {
  const d: BatchFields = {};
  if (v.batchNo !== undefined) d.batchNo = v.batchNo;
  if (v.bullId !== undefined) d.bullId = v.bullId;
  if (v.producedOn !== undefined) d.producedOn = v.producedOn;
  if (v.expiresOn !== undefined) d.expiresOn = v.expiresOn;
  if (v.strawsTotal !== undefined) d.strawsTotal = v.strawsTotal;
  if (v.motilityPostThaw !== undefined) d.motilityPostThaw = v.motilityPostThaw;
  if (v.storageNote !== undefined) d.storageNote = v.storageNote;
  return d;
}

/** Field count of a patch, used for the "nothing to change" guard. */
export const patchKeys = (patch: object): string[] => Object.keys(patch);

const reviewBodySchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

/**
 * The stored shape of a technician decision, re-validated at approval time exactly like a bull or batch proposal:
 * a row that sat in the queue for a week is untrusted input when the reviewer finally opens it.
 *
 * There is no field payload — a suspension is a platform action, not an edit — so the only things to check are
 * that the request names a technician and a link, and that the kind is one the review can apply.
 */
export const technicianProposalSchema = z
  .object({
    linkId: z.string().trim().min(1).max(64),
    aiTechnicianId: z.string().trim().min(1).max(64),
    kind: z.enum(['SUSPEND', 'DELETE']),
    requestedByOrganizationId: z.string().trim().min(1).max(64),
  })
  .strict();

function toJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

/** Rejections carry the reason back to the company, so an approval can never be silent either. */
export async function submitChange(
  scope: SemenScope,
  input: {
    targetType: 'BULL' | 'BATCH';
    targetId: string;
    reviewKind: 'UPDATE' | 'CERTIFICATE';
    proposed: Record<string, unknown>;
    before: Record<string, unknown>;
    reason: string;
  },
  request?: Request,
): Promise<SvcOk<{ changeId: string }> | SvcFail> {
  const prisma = getPrisma();
  const target =
    input.targetType === 'BULL' ? await ownBull(scope, input.targetId) : await ownBatch(scope, input.targetId);
  if (!target) return semenNotFound(input.targetType === 'BULL' ? 'ষাঁড়' : 'ব্যাচ');
  if (Object.keys(input.proposed).length === 0) return fail(422, 'NOTHING_TO_CHANGE', 'পরিবর্তন করার কিছু নেই।');

  const pending = await prisma.semenChangeRequest.findFirst({
    where: {
      organizationId: scope.organizationId,
      targetType: input.targetType === 'BULL' ? SemenChangeTargetType.BULL : SemenChangeTargetType.BATCH,
      targetId: input.targetId,
      status: SemenChangeRequestStatus.PENDING,
    },
    select: { id: true },
  });
  if (pending) return fail(409, 'REQUEST_PENDING', 'এই রেকর্ডের একটি পরিবর্তন অনুমোদনের অপেক্ষায় আছে।');

  const row = await prisma.semenChangeRequest.create({
    data: {
      organizationId: scope.organizationId,
      targetType: input.targetType === 'BULL' ? SemenChangeTargetType.BULL : SemenChangeTargetType.BATCH,
      targetId: input.targetId,
      proposedJson: toJson(input.proposed),
      beforeJson: toJson(input.before),
      reviewKind: input.reviewKind,
      requestedByUserId: scope.actorUserId,
      reason: input.reason,
    },
    select: { id: true },
  });
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'changes',
    rowCount: 1,
    ...(request ? { request } : {}),
  });
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_CHANGE_REQUESTED',
    targetType: input.targetType === 'BULL' ? 'SemenBull' : 'SemenBatch',
    targetId: input.targetId,
    organizationId: scope.organizationId,
    reason: input.reason,
    after: input.proposed as Prisma.InputJsonValue,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { changeId: row.id } };
}

export interface ChangeRow {
  changeId: string;
  targetType: SemenChangeTargetType;
  targetId: string;
  reviewKind: string;
  reason: string;
  status: SemenChangeRequestStatus;
  proposed: unknown;
  before: unknown;
  createdAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
}

const shape = (c: {
  id: string;
  targetType: SemenChangeTargetType;
  targetId: string;
  reviewKind: string;
  reason: string;
  status: SemenChangeRequestStatus;
  proposedJson: Prisma.JsonValue;
  beforeJson: Prisma.JsonValue;
  createdAt: Date;
  reviewedAt: Date | null;
  reviewNote: string | null;
}): ChangeRow => ({
  changeId: c.id,
  targetType: c.targetType,
  targetId: c.targetId,
  reviewKind: c.reviewKind,
  reason: c.reason,
  status: c.status,
  proposed: c.proposedJson,
  before: c.beforeJson,
  createdAt: c.createdAt.toISOString(),
  reviewedAt: c.reviewedAt?.toISOString() ?? null,
  reviewNote: c.reviewNote,
});

export async function listMyChanges(
  scope: SemenScope,
  filters: { status?: SemenChangeRequestStatus } = {},
): Promise<ChangesOk<{ items: ChangeRow[]; pending: number }> | SemenFail> {
  const prisma = getPrisma();
  const where = { organizationId: scope.organizationId, ...(filters.status ? { status: filters.status } : {}) };
  const [rows, pending] = await Promise.all([
    prisma.semenChangeRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.semenChangeRequest.count({
      where: { organizationId: scope.organizationId, status: SemenChangeRequestStatus.PENDING },
    }),
  ]);
  return { ok: true, value: { items: rows.map(shape), pending } };
}

export type AdminQueueRow = ChangeRow & { organizationId: string; organizationNameEn: string };

/** Admin queue: proposed edits, newest first, with the organisation that asked. */
export async function listChangeQueue(filters: {
  organizationId?: string;
  status?: SemenChangeRequestStatus;
}): Promise<ChangesOk<{ items: AdminQueueRow[]; total: number }>> {
  const prisma = getPrisma();
  const where = {
    ...(filters.organizationId ? { organizationId: filters.organizationId } : {}),
    status: filters.status ?? SemenChangeRequestStatus.PENDING,
  };
  const [rows, total] = await Promise.all([
    prisma.semenChangeRequest.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: { organization: { select: { nameEn: true } } },
    }),
    prisma.semenChangeRequest.count({ where }),
  ]);
  return {
    ok: true,
    value: {
      items: rows.map((r) => ({ ...shape(r), organizationId: r.organizationId, organizationNameEn: r.organization.nameEn })),
      total,
    },
  };
}

/** The validated payload for one review decision, narrowed by target so the write cannot hit the wrong model. */
type ApprovalPayload =
  | { kind: 'BULL'; targetId: string; data: BullFields }
  | { kind: 'BATCH'; targetId: string; data: BatchFields }
  | { kind: 'TECHNICIAN'; linkId: string; technicianId: string; decision: 'SUSPEND' | 'DELETE' };

/**
 * Applies an approved proposal to the real row. Only reached from `reviewChange`, which re-validates the stored
 * JSON first: a row written weeks ago is untrusted input at read time, exactly like a fresh request body.
 *
 * A technician decision needs the reviewer, not just the payload: the links are ended on their behalf, and the
 * audit trail has to say who ended them.
 */
async function applyApproved(
  tx: Prisma.TransactionClient,
  payload: ApprovalPayload,
  actor: AdminActor,
  note: string | null,
): Promise<void> {
  if (payload.kind === 'BULL') {
    await tx.semenBull.update({ where: { id: payload.targetId }, data: payload.data });
    return;
  }
  if (payload.kind === 'BATCH') {
    await tx.semenBatch.update({ where: { id: payload.targetId }, data: payload.data });
    return;
  }
  await applyTechnicianDecision(tx, payload, actor, note);
}

/** Thrown when the technician behind an approved decision no longer exists. */
class TechnicianGone extends Error {}

/**
 * The one place a technician is actually suspended or removed.
 *
 * Both decisions lock the platform account (`User.status` and `providerStatus`), because a technician who cannot
 * sign in cannot be in a field drawing straws for anybody. Every live company link is ended in the same commit, so
 * no company is left holding a link to someone who can no longer work; the straws are left alone, since they are
 * physically in a fridge and are reclaimed through the return endpoint, not through a bookkeeping write.
 *
 * `DELETE` additionally puts the profile back to `REJECTED`, which is the state the mobile guard already refuses.
 * That makes removal different from suspension in the way that matters: a suspended technician can be switched back
 * on with an admin toggle, while a removed one has to go through approval again.
 */
async function applyTechnicianDecision(
  tx: Prisma.TransactionClient,
  payload: Extract<ApprovalPayload, { kind: 'TECHNICIAN' }>,
  actor: AdminActor,
  note: string | null,
): Promise<void> {
  const profile = await tx.aiTechnicianProfile.findUnique({
    where: { id: payload.technicianId },
    select: { id: true, userId: true },
  });
  if (!profile) throw new TechnicianGone();

  const verb = payload.decision === 'SUSPEND' ? 'suspension' : 'removal';
  const endedReason = `Platform ${verb}: ${note ?? 'approved by platform admin'}`.slice(0, 300);

  await tx.user.update({ where: { id: profile.userId }, data: { status: UserStatus.SUSPENDED } });
  await tx.aiTechnicianProfile.update({
    where: { id: profile.id },
    data:
      payload.decision === 'SUSPEND'
        ? { status: AiTechnicianStatus.SUSPENDED, providerStatus: ProviderStatus.SUSPENDED, adminNote: endedReason }
        : { status: AiTechnicianStatus.REJECTED, providerStatus: ProviderStatus.REJECTED, adminNote: endedReason },
  });
  await tx.companyTechnicianLink.updateMany({
    where: { aiTechnicianId: profile.id, endedAt: null },
    data: {
      status: CompanyLinkStatus.ENDED,
      endedAt: new Date(),
      endedBy: actor.id,
      endReason: endedReason,
    },
  });
}

const nothingToChange = (): SvcFail => fail(422, 'NOTHING_TO_CHANGE', 'পরিবর্তন করার কিছু নেই।');
const invalidProposal = (): SvcFail =>
  fail(422, 'INVALID_PROPOSAL', 'সংরক্ষিত পরিবর্তনটি আর বৈধ নয়; কোম্পানিকে আবার জমা দিতে বলুন।');

/** Carries "someone else reviewed this first" out of the transaction without swallowing a real error. */
class AlreadyReviewed extends Error {}

/** Validates a stored proposal against the same schema the submitter went through. */
function revalidate(change: {
  targetType: SemenChangeTargetType;
  targetId: string;
  reviewKind: string;
  proposedJson: Prisma.JsonValue;
}): { ok: true; payload: ApprovalPayload } | SvcFail {
  if (change.targetType === SemenChangeTargetType.BULL) {
    const parsed = bullProposalSchema.safeParse(change.proposedJson);
    if (!parsed.success) return invalidProposal();
    const data = toBullPatch(parsed.data);
    if (Object.keys(data).length === 0) return nothingToChange();
    return { ok: true, payload: { kind: 'BULL', targetId: change.targetId, data } };
  }
  if (change.targetType === SemenChangeTargetType.BATCH) {
    const parsed = batchProposalSchema.safeParse(change.proposedJson);
    if (!parsed.success) return invalidProposal();
    const data = toBatchPatch(parsed.data);
    if (Object.keys(data).length === 0) return nothingToChange();
    return { ok: true, payload: { kind: 'BATCH', targetId: change.targetId, data } };
  }
  if (change.targetType === SemenChangeTargetType.TECHNICIAN) {
    const parsed = technicianProposalSchema.safeParse(change.proposedJson);
    if (!parsed.success) return invalidProposal();
    // The stored kind and the review column must agree: an admin approving a row labelled SUSPEND must not end up
    // applying the stored DELETE because someone edited one of the two by hand.
    if (parsed.data.kind !== change.reviewKind) return invalidProposal();
    if (parsed.data.linkId !== change.targetId) return invalidProposal();
    return {
      ok: true,
      payload: {
        kind: 'TECHNICIAN',
        linkId: parsed.data.linkId,
        technicianId: parsed.data.aiTechnicianId,
        decision: parsed.data.kind,
      },
    };
  }
  // STOCK proposals are not accepted from the portal: stock moves through the ledger, never a field edit.
  return fail(422, 'UNSUPPORTED_TARGET', 'স্টক পরিবর্তন লেনদেনের মাধ্যমে করতে হবে।');
}

export async function reviewChange(
  actor: AdminActor,
  changeId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ status: SemenChangeRequestStatus }> | SvcFail> {
  const parsed = reviewBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid input');
  if (parsed.data.decision === 'REJECT' && !parsed.data.note) {
    return fail(422, 'REASON_REQUIRED', 'প্রত্যাখ্যানের কারণ লিখুন।');
  }
  const prisma = getPrisma();
  const change = await prisma.semenChangeRequest.findUnique({ where: { id: changeId } });
  if (!change) return fail(404, 'NOT_FOUND', 'Change request not found');
  if (change.status !== SemenChangeRequestStatus.PENDING) return fail(409, 'ALREADY_REVIEWED', 'এই অনুরোধটি আগেই নিষ্পত্তি হয়েছে।');

  const status =
    parsed.data.decision === 'APPROVE' ? SemenChangeRequestStatus.APPROVED : SemenChangeRequestStatus.REJECTED;

  let approved: ApprovalPayload | null = null;
  if (status === SemenChangeRequestStatus.APPROVED) {
    const checked = revalidate(change);
    if (!checked.ok) return checked;
    approved = checked.payload;
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Conditional update: two admins clicking at once must not both apply the change.
      const claimed = await tx.semenChangeRequest.updateMany({
        where: { id: changeId, status: SemenChangeRequestStatus.PENDING },
        data: {
          status,
          reviewedById: actor.id,
          reviewNote: parsed.data.note ?? null,
          reviewedAt: new Date(),
        },
      });
      if (claimed.count !== 1) throw new AlreadyReviewed();
      if (approved) await applyApproved(tx, approved, actor, parsed.data.note ?? null);
    });
  } catch (e) {
    // The row was claimed between the read above and this write: the other reviewer wins, this one is told so.
    if (e instanceof AlreadyReviewed) return fail(409, 'ALREADY_REVIEWED', 'এই অনুরোধটি আগেই নিষ্পত্তি হয়েছে।');
    if (e instanceof TechnicianGone) return fail(404, 'TECHNICIAN_NOT_FOUND', 'এই টেকনিশিয়ান আর নেই।');
    throw e;
  }

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: `SEMEN_CHANGE_${status}`,
    targetType:
      change.targetType === SemenChangeTargetType.BULL
        ? 'SemenBull'
        : change.targetType === SemenChangeTargetType.BATCH
          ? 'SemenBatch'
          : 'CompanyTechnicianLink',
    targetId: change.targetId,
    organizationId: change.organizationId,
    reason: parsed.data.note ?? change.reason,
    before: (change.beforeJson ?? {}),
    after: (change.proposedJson ?? {}),
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { status } };
}

/**
 * Creates the company's own bull. It is visible to the company at once but stays pending verification — or a
 * `DRAFT` when the caller asked for one, which is how the dossier editor saves a partially filled bull without
 * putting an empty row in the council's review queue.
 */
export async function createCompanyBull(
  scope: SemenScope,
  input: unknown,
  request?: Request,
  opts: { asDraft?: boolean } = {},
): Promise<SvcOk<{ bullId: string; status: SemenBullStatus }> | SvcFail> {
  const parsed = bullProposalSchema.extend({ code: z.string().trim().min(1).max(64) }).safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ষাঁড়ের তথ্য সঠিক নয়।');
  const { code, ...rest } = parsed.data;
  const status = opts.asDraft ? SemenBullStatus.DRAFT : SemenBullStatus.PENDING_VERIFICATION;
  const prisma = getPrisma();
  try {
    const row = await prisma.semenBull.create({
      data: {
        ...toBullPatch(rest),
        semenProviderId: scope.semenProviderId,
        code,
        status,
        dossierUpdatedAt: new Date(),
      },
      select: { id: true, status: true },
    });
    await recordAdminAudit({
      actorUserId: scope.actorUserId,
      actorRole: scope.actorRole,
      action: opts.asDraft ? 'SEMEN_BULL_DRAFT' : 'SEMEN_BULL_SUBMIT',
      targetType: 'SemenBull',
      targetId: row.id,
      organizationId: scope.organizationId,
      after: { code, status },
      ...(request ? { request } : {}),
    });
    return { ok: true, value: { bullId: row.id, status: row.status } };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return fail(409, 'BULL_CODE_TAKEN', 'এই কোডে আরেকটি ষাঁড় আছে।');
    }
    throw e;
  }
}

/** Creates the company's own batch. Same rule as the bull: pending until an admin approves it. */
export async function createCompanyBatch(
  scope: SemenScope,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ batchId: string; status: SemenBatchStatus }> | SvcFail> {
  const parsed = batchProposalSchema.extend({ batchNo: z.string().trim().min(1).max(64) }).safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ব্যাচের তথ্য সঠিক নয়।');
  const { batchNo, ...rest } = parsed.data;
  if (rest.bullId) {
    const bull = await ownBull(scope, rest.bullId);
    if (!bull) return semenNotFound('ষাঁড়');
  }
  const prisma = getPrisma();
  try {
    const row = await prisma.semenBatch.create({
      data: {
        ...toBatchPatch(rest),
        semenProviderId: scope.semenProviderId,
        batchNo,
        status: SemenBatchStatus.PENDING_VERIFICATION,
        origin: 'COMPANY',
        reportedByUserId: scope.actorUserId,
      },
      select: { id: true, status: true },
    });
    await recordAdminAudit({
      actorUserId: scope.actorUserId,
      actorRole: scope.actorRole,
      action: 'SEMEN_BATCH_SUBMIT',
      targetType: 'SemenBatch',
      targetId: row.id,
      organizationId: scope.organizationId,
      after: { batchNo },
      ...(request ? { request } : {}),
    });
    return { ok: true, value: { batchId: row.id, status: row.status } };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return fail(409, 'BATCH_NO_TAKEN', 'এই নম্বরে আরেকটি ব্যাচ আছে।');
    }
    throw e;
  }
}
