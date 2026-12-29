import {
  AiServiceRequestStatus,
  Prisma,
} from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";import {
  serializeAiServiceRecord,
  serializeAiServiceRequest,
  technicianCoversRequestLocation,
} from "@/lib/mobile-ai-services/ai-services-service";
import type { CompleteAiServiceRequestBody } from "@/lib/mobile-ai-technician/technician-ai-requests-schemas";
import { checkBatchForService, isSemenBatchRequired } from "@/lib/mobile-ai-technician/semen-batch-service";
import { AiEvent, notifyAiEvent } from "../../../../modules/service-flow/ai-notify.js";
import { directPairKey } from "../../../../modules/telemed/chat/direct-threads.js";
import { randomUUID } from "node:crypto";
import { syncHeatReminders } from "../../../../modules/farm-ops/heat-reminder.service.js";
import { applyMovementTx } from "../../../../modules/semen-stock/semen-stock.service.js";
import { SemenStockError } from "../../../../modules/semen-stock/semen-stock.errors.js";
import type { ListTechnicianAiRequestsQuery } from "@/lib/mobile-ai-technician/technician-ai-requests-schemas";

const technicianRequestInclude = {
  customer: {
    select: {
      id: true,
      customerProfile: { select: { displayName: true } },
    },
  },
  aiServiceRecord: true,
  animal: { select: { id: true, name: true } },
  service: {
    select: {
      id: true,
      title: true,
      animalType: true,
      breedOrSemenType: true,
      basePrice: true,
      semenPrice: true,
      aiServiceCharge: true,
      visitFee: true,
      emergencyFee: true,
      semenServiceTemplate: { select: { id: true, internalName: true } },
    },
  },
} satisfies Prisma.AiServiceRequestInclude;

type TechnicianRequestRow = Prisma.AiServiceRequestGetPayload<{
  include: typeof technicianRequestInclude;
}>;

/**
 * The farmer's name and the exact address reach the technician only after the technician has the job.
 *
 * Before acceptance the request is an offer to everyone covering the area, and a farm address is the farmer's home:
 * the technician sees union/upazila, the animal and the work asked for, and nothing that says who lives there. A
 * request assigned to one technician follows the same rule — being invited is not being accepted.
 */
const REVEALING_STATUSES: AiServiceRequestStatus[] = [
  AiServiceRequestStatus.ACCEPTED,
  AiServiceRequestStatus.ON_THE_WAY,
  AiServiceRequestStatus.ARRIVED,
  AiServiceRequestStatus.IN_PROGRESS,
  AiServiceRequestStatus.COMPLETED,
];

function serializeTechnicianRequest(
  row: TechnicianRequestRow,
  technicianProfileId: string,
) {
  const base = serializeAiServiceRequest(row);
  const revealed =
    row.technicianProfileId === technicianProfileId &&
    REVEALING_STATUSES.includes(row.status);
  return {
    ...base,
    addressDetail: revealed ? base.addressDetail : null,
    farmerDisplayName: revealed
      ? row.customer.customerProfile?.displayName?.trim() || null
      : null,
    animalName: row.animal?.name ?? null,
    /** The completed record's id, so the app can open it without a second lookup. */
    recordId: row.aiServiceRecord?.id ?? null,
    locationRevealed: revealed,
    service: row.service
      ? {
          id: row.service.id,
          title: row.service.title,
          animalType: row.service.animalType,
          breedOrSemenType: row.service.breedOrSemenType,
          basePrice: row.service.basePrice.toString(),
          semenPrice: row.service.semenPrice?.toString() ?? null,
          aiServiceCharge: row.service.aiServiceCharge?.toString() ?? null,
          visitFee: row.service.visitFee?.toString() ?? null,
          emergencyFee: row.service.emergencyFee?.toString() ?? null,
          templateName: row.service.semenServiceTemplate?.internalName ?? null,
        }
      : null,
  };
}

async function dismissedRequestIds(technicianProfileId: string): Promise<Set<string>> {
  const rows = await prisma.aiServiceRequestDismissal.findMany({
    where: { aiTechnicianId: technicianProfileId },
    select: { aiServiceRequestId: true },
  });
  return new Set(rows.map((row) => row.aiServiceRequestId));
}

function requestVisibleToTechnician(
  row: Pick<
    TechnicianRequestRow,
    "id" | "status" | "technicianProfileId" | "district" | "upazila" | "unionOrArea"
  >,
  technicianProfileId: string,
  dismissed: Set<string>,
): Promise<boolean> | boolean {
  if (row.technicianProfileId === technicianProfileId) return true;
  if (
    row.status === AiServiceRequestStatus.PENDING &&
    row.technicianProfileId == null
  ) {
    if (dismissed.has(row.id)) return false;
    return technicianCoversRequestLocation(
      technicianProfileId,
      row.district,
      row.upazila,
      row.unionOrArea,
    );
  }
  return false;
}

function prismaTabWhere(
  tab: ListTechnicianAiRequestsQuery["tab"],
  technicianProfileId: string,
): Prisma.AiServiceRequestWhereInput {
  const mineOrPool: Prisma.AiServiceRequestWhereInput = {
    OR: [
      { technicianProfileId },
      {
        technicianProfileId: null,
        status: AiServiceRequestStatus.PENDING,
      },
    ],
  };

  if (!tab || tab === "all") {
    return mineOrPool;
  }
  if (tab === "new") {
    return {
      AND: [mineOrPool, { status: AiServiceRequestStatus.PENDING }],
    };
  }
  if (tab === "accepted") {
    return {
      technicianProfileId,
      status: AiServiceRequestStatus.ACCEPTED,
    };
  }
  if (tab === "ongoing") {
    return {
      technicianProfileId,
      status: {
        in: [
          AiServiceRequestStatus.ON_THE_WAY,
          AiServiceRequestStatus.ARRIVED,
          AiServiceRequestStatus.IN_PROGRESS,
        ],
      },
    };
  }
  if (tab === "completed") {
    return {
      technicianProfileId,
      status: AiServiceRequestStatus.COMPLETED,
    };
  }
  if (tab === "cancelled") {
    return {
      technicianProfileId,
      status: {
        in: [
          AiServiceRequestStatus.DECLINED,
          AiServiceRequestStatus.CANCELLED,
        ],
      },
    };
  }
  return mineOrPool;
}

const MAX_LIST_SCAN = 400;

/**
 * How many requests sit behind each tab, for the numbers on the tab strip.
 *
 * Counted over the same visibility rule the list uses, so a request this technician declined from the open pool is not
 * counted against them. The scan is bounded: past [MAX_LIST_SCAN] the numbers are a floor, and `truncated` says so.
 */
export async function technicianTabCounts(technicianProfileId: string) {
  const [rows, dismissed] = await Promise.all([
    prisma.aiServiceRequest.findMany({
      where: {
        OR: [
          { technicianProfileId },
          { technicianProfileId: null, status: AiServiceRequestStatus.PENDING },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: MAX_LIST_SCAN,
      select: {
        id: true,
        status: true,
        technicianProfileId: true,
        district: true,
        upazila: true,
        unionOrArea: true,
      },
    }),
    dismissedRequestIds(technicianProfileId),
  ]);

  const counts = {
    all: 0,
    new: 0,
    accepted: 0,
    ongoing: 0,
    completed: 0,
    cancelled: 0,
  };
  for (const row of rows) {
    if (!(await requestVisibleToTechnician(row, technicianProfileId, dismissed))) continue;
    counts.all += 1;
    switch (row.status) {
      case AiServiceRequestStatus.PENDING:
        counts.new += 1;
        break;
      case AiServiceRequestStatus.ACCEPTED:
        counts.accepted += 1;
        break;
      case AiServiceRequestStatus.ON_THE_WAY:
      case AiServiceRequestStatus.ARRIVED:
      case AiServiceRequestStatus.IN_PROGRESS:
        counts.ongoing += 1;
        break;
      case AiServiceRequestStatus.COMPLETED:
        counts.completed += 1;
        break;
      case AiServiceRequestStatus.DECLINED:
      case AiServiceRequestStatus.CANCELLED:
        counts.cancelled += 1;
        break;
    }
  }
  return { ...counts, truncated: rows.length >= MAX_LIST_SCAN };
}

export async function listTechnicianAiServiceRequests(params: {
  technicianProfileId: string;
  query: ListTechnicianAiRequestsQuery;
}) {
  const limit = params.query.limit ?? 30;
  const offset = params.query.offset ?? 0;
  const tab = params.query.tab;

  const [rows, dismissed] = await Promise.all([
    prisma.aiServiceRequest.findMany({
      where: prismaTabWhere(tab, params.technicianProfileId),
      orderBy: { createdAt: "desc" },
      take: MAX_LIST_SCAN,
      include: technicianRequestInclude,
    }),
    dismissedRequestIds(params.technicianProfileId),
  ]);

  const visible: TechnicianRequestRow[] = [];
  for (const row of rows) {
    if (
      await requestVisibleToTechnician(row, params.technicianProfileId, dismissed)
    ) {
      visible.push(row);
    }
  }

  const paged = visible.slice(offset, offset + limit);

  return {
    items: paged.map((row) =>
      serializeTechnicianRequest(row, params.technicianProfileId),
    ),
    limit,
    offset,
    /** When results exceed scan window, counts may be incomplete. */
    truncated: visible.length >= MAX_LIST_SCAN,
    ...(params.query.withCounts
      ? { counts: await technicianTabCounts(params.technicianProfileId) }
      : {}),
  };
}

export async function getTechnicianAiServiceRequestById(params: {
  technicianProfileId: string;
  id: string;
}) {
  const row = await prisma.aiServiceRequest.findFirst({
    where: { id: params.id },
    include: technicianRequestInclude,
  });
  if (!row) return null;

  const dismissed = await dismissedRequestIds(params.technicianProfileId);
  if (
    !(await requestVisibleToTechnician(row, params.technicianProfileId, dismissed))
  ) {
    return null;
  }

  return serializeTechnicianRequest(row, params.technicianProfileId);
}

async function loadRequestForTechnician(params: {
  technicianProfileId: string;
  id: string;
}): Promise<TechnicianRequestRow | null> {
  const row = await prisma.aiServiceRequest.findFirst({
    where: { id: params.id },
    include: technicianRequestInclude,
  });
  if (!row) return null;

  const dismissed = await dismissedRequestIds(params.technicianProfileId);
  if (
    !(await requestVisibleToTechnician(row, params.technicianProfileId, dismissed))
  ) {
    return null;
  }
  return row;
}

/** Farmer-facing events for one request. Best effort: the caller is mid-transaction-critical path and must not fail. */
async function notifyFarmerOfRequest(
  row: { id: string; customerUserId: string },
  event:
    | typeof AiEvent.REQUEST_ACCEPTED
    | typeof AiEvent.REQUEST_ON_THE_WAY
    | typeof AiEvent.REQUEST_ARRIVED
    | typeof AiEvent.REQUEST_COMPLETED
    | typeof AiEvent.REQUEST_DECLINED,
  title: string,
  body: string,
): Promise<void> {
  await notifyAiEvent({
    userId: row.customerUserId,
    event,
    title,
    body,
    refs: { serviceRequestId: row.id },
  });
}

/**
 * Taking an open request has to be one statement, because two technicians can press accept in the same second.
 *
 * The claim is a conditional `updateMany`: the WHERE carries `status = PENDING` and "unassigned or mine", so the
 * database decides the winner and the loser's `count` is 0. A read-then-write pair would let both read PENDING and
 * the second write would silently overwrite the first technician's assignment.
 */
export async function acceptTechnicianAiServiceRequest(params: {
  technicianProfileId: string;
  id: string;
}) {
  const row = await loadRequestForTechnician(params);
  if (!row) return { ok: false as const, code: "NOT_FOUND" as const };

  if (row.technicianProfileId != null && row.technicianProfileId !== params.technicianProfileId) {
    return { ok: false as const, code: "FORBIDDEN" as const };
  }

  if (row.status !== AiServiceRequestStatus.PENDING) {
    if (row.status === AiServiceRequestStatus.ACCEPTED) {
      return { ok: false as const, code: "ALREADY_TAKEN" as const };
    }
    return { ok: false as const, code: "INVALID_STATUS" as const };
  }

  const covers = await technicianCoversRequestLocation(
    params.technicianProfileId,
    row.district,
    row.upazila,
    row.unionOrArea,
  );
  if (!covers) {
    return { ok: false as const, code: "AREA_MISMATCH" as const };
  }

  const claimed = await prisma.aiServiceRequest.updateMany({
    where: {
      id: row.id,
      status: AiServiceRequestStatus.PENDING,
      OR: [
        { technicianProfileId: null },
        { technicianProfileId: params.technicianProfileId },
      ],
    },
    data: {
      status: AiServiceRequestStatus.ACCEPTED,
      technicianProfileId: params.technicianProfileId,
    },
  });
  if (claimed.count === 0) {
    return { ok: false as const, code: "ALREADY_TAKEN" as const };
  }

  const updated = await prisma.aiServiceRequest.findUniqueOrThrow({
    where: { id: row.id },
    include: technicianRequestInclude,
  });

  await notifyFarmerOfRequest(
    updated,
    AiEvent.REQUEST_ACCEPTED,
    "আপনার অনুরোধ গৃহীত হয়েছে",
    "প্রজনন কর্মী আপনার সেবার অনুরোধ গ্রহণ করেছেন।",
  );

  return {
    ok: true as const,
    request: serializeTechnicianRequest(updated, params.technicianProfileId),
  };
}

/**
 * Declining means two different things and the two were being written as one.
 *
 * A request assigned to one technician is that technician's job: declining it is a decision on the request, and it
 * ends as DECLINED — which is also what the farmer is told. A request in the open pool belongs to nobody yet, so one
 * technician's decline is that technician's own answer: a `AiServiceRequestDismissal` row hides it from their list
 * and leaves it PENDING for everyone else covering the area.
 */
export async function declineTechnicianAiServiceRequest(params: {
  technicianProfileId: string;
  id: string;
  reason?: string | null;
}) {
  const row = await loadRequestForTechnician(params);
  if (!row) return { ok: false as const, code: "NOT_FOUND" as const };

  if (row.status !== AiServiceRequestStatus.PENDING) {
    return { ok: false as const, code: "INVALID_STATUS" as const };
  }

  const reason = params.reason?.trim() || null;

  if (row.technicianProfileId != null) {
    if (row.technicianProfileId !== params.technicianProfileId) {
      return { ok: false as const, code: "FORBIDDEN" as const };
    }
    const updated = await prisma.aiServiceRequest.update({
      where: { id: row.id },
      data: { status: AiServiceRequestStatus.DECLINED, declineReason: reason },
      include: technicianRequestInclude,
    });
    await notifyFarmerOfRequest(
      updated,
      AiEvent.REQUEST_DECLINED,
      "অনুরোধটি গ্রহণ করা হয়নি",
      reason
        ? `প্রজনন কর্মী অনুরোধটি গ্রহণ করেননি। কারণ: ${reason}`
        : "প্রজনন কর্মী অনুরোধটি গ্রহণ করেননি। অন্য কর্মী খুঁজে দেখুন।",
    );
    return {
      ok: true as const,
      dismissed: false as const,
      request: serializeTechnicianRequest(updated, params.technicianProfileId),
    };
  }

  await prisma.aiServiceRequestDismissal.upsert({
    where: {
      aiServiceRequestId_aiTechnicianId: {
        aiServiceRequestId: row.id,
        aiTechnicianId: params.technicianProfileId,
      },
    },
    create: {
      aiServiceRequestId: row.id,
      aiTechnicianId: params.technicianProfileId,
      reason,
    },
    update: { reason },
  });

  return {
    ok: true as const,
    dismissed: true as const,
    request: serializeTechnicianRequest(row, params.technicianProfileId),
  };
}

const statusOrder: AiServiceRequestStatus[] = [
  AiServiceRequestStatus.ACCEPTED,
  AiServiceRequestStatus.ON_THE_WAY,
  AiServiceRequestStatus.ARRIVED,
  AiServiceRequestStatus.IN_PROGRESS,
];

function canTransitionTo(
  current: AiServiceRequestStatus,
  next: AiServiceRequestStatus,
): boolean {
  const idx = statusOrder.indexOf(current);
  if (idx < 0) return false;
  const nextIdx = statusOrder.indexOf(next);
  if (nextIdx < 0) return false;
  return nextIdx === idx + 1;
}

const STATUS_NOTICE = {
  ON_THE_WAY: {
    event: AiEvent.REQUEST_ON_THE_WAY,
    title: "প্রজনন কর্মী রওনা দিয়েছেন",
    body: "আপনার সেবার জন্য প্রজনন কর্মী রওনা দিয়েছেন।",
  },
  ARRIVED: {
    event: AiEvent.REQUEST_ARRIVED,
    title: "প্রজনন কর্মী পৌঁছেছেন",
    body: "প্রজনন কর্মী আপনার খামারে পৌঁছেছেন।",
  },
} as const;

export async function updateTechnicianAiServiceRequestStatus(params: {
  technicianProfileId: string;
  id: string;
  status: "ON_THE_WAY" | "ARRIVED" | "IN_PROGRESS";
}) {
  const row = await loadRequestForTechnician(params);
  if (!row) return { ok: false as const, code: "NOT_FOUND" as const };

  if (row.technicianProfileId !== params.technicianProfileId) {
    return { ok: false as const, code: "FORBIDDEN" as const };
  }

  const nextStatus =
    params.status === "ON_THE_WAY"
      ? AiServiceRequestStatus.ON_THE_WAY
      : params.status === "ARRIVED"
        ? AiServiceRequestStatus.ARRIVED
        : AiServiceRequestStatus.IN_PROGRESS;

  if (!canTransitionTo(row.status, nextStatus)) {
    return { ok: false as const, code: "INVALID_TRANSITION" as const };
  }

  const moved = await prisma.aiServiceRequest.updateMany({
    where: { id: row.id, status: row.status, technicianProfileId: params.technicianProfileId },
    data: { status: nextStatus },
  });
  if (moved.count === 0) {
    return { ok: false as const, code: "INVALID_TRANSITION" as const };
  }

  const updated = await prisma.aiServiceRequest.findUniqueOrThrow({
    where: { id: row.id },
    include: technicianRequestInclude,
  });

  const notice = params.status === "IN_PROGRESS" ? null : STATUS_NOTICE[params.status];
  if (notice) {
    await notifyFarmerOfRequest(updated, notice.event, notice.title, notice.body);
  }

  return {
    ok: true as const,
    request: serializeTechnicianRequest(updated, params.technicianProfileId),
  };
}

function parseDecimalFee(
  input: CompleteAiServiceRequestBody["totalFee"],
): Prisma.Decimal | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;
  if (typeof input === "number") return new Prisma.Decimal(input);
  const n = Number(input);
  if (Number.isNaN(n)) return undefined;
  return new Prisma.Decimal(input);
}

/**
 * The straws a completed service consumed come off the technician's own shelf, so completing the service is a
 * stock movement, not just a row in the service log.
 *
 * Before this, an `AiServiceRecord` could be written with `semenBatchId` and `strawCount` and
 * `SemenStockMovement` never moved: the technician ledger only shifted when the technician separately called
 * `POST /mobile/ai-technician/company-stock/[lotId]/use`, so a technician who never made that second call kept
 * an untouched on-hand count the company read as truth. The movement is posted inside the completion
 * transaction, keyed on the new record id, so a retried completion cannot post twice and a half-completed
 * service cannot leave stock behind.
 *
 * Two cases deliberately post nothing:
 *   - no batch (straws recorded as free text), because there is no lot to attribute the draw to;
 *   - a batch the technician holds no live lot for — a self-reported batch, or one used without ever confirming
 *     a company issue. Inventing a lot would fabricate stock that no company ever issued.
 *
 * A null `strawCount` counts as one straw: that is the convention the company usage rollups already use
 * (`AiServiceRecord.strawCount ?? 1`), and the two must agree or the ledger and the report disagree.
 */
async function drawDownStraws(
  tx: Prisma.TransactionClient,
  input: {
    recordId: string;
    technicianUserId: string;
    technicianProfileId: string;
    batchId: string | null;
    batchNo: string | null;
    straws: number | null;
  },
): Promise<void> {
  if (!input.batchId || !input.technicianUserId) return;

  const lot = await tx.technicianSemenInventory.findFirst({
    where: {
      semenBatchId: input.batchId,
      isActive: true,
      aiTechnicianService: { aiTechnicianId: input.technicianProfileId },
    },
    orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  if (!lot) return;

  const quantity = input.straws ?? 1;
  await applyMovementTx(
    tx,
    {
      inventoryId: lot.id,
      type: "USED",
      quantity,
      reason: `AI service completed · batch ${input.batchNo ?? input.batchId}`,
      actorUserId: input.technicianUserId,
      actorRole: "AI_TECHNICIAN",
      referenceType: "SERVICE",
      referenceId: input.recordId,
      idempotencyKey: `service-used-${input.recordId}`,
    },
    { userId: input.technicianUserId, role: "AI_TECHNICIAN" },
  );
}

/** A ledger refusal is a service refusal: the technician cannot report using straws their shelf does not hold. */
function strawDrawDownFailure(error: unknown): "INSUFFICIENT_STOCK" | "STOCK_EXPIRED" | null {
  if (!(error instanceof SemenStockError)) return null;
  if (error.code === "INSUFFICIENT_AVAILABLE_STOCK") return "INSUFFICIENT_STOCK";
  if (error.code === "EXPIRED_BATCH") return "STOCK_EXPIRED";
  if (error.code === "INVENTORY_INACTIVE") return "INSUFFICIENT_STOCK";
  return null;
}

export async function completeTechnicianAiServiceRequest(params: {
  technicianProfileId: string;
  id: string;
  body: CompleteAiServiceRequestBody;
}) {
  const row = await loadRequestForTechnician(params);
  if (!row) return { ok: false as const, code: "NOT_FOUND" as const };

  if (row.technicianProfileId !== params.technicianProfileId) {
    return { ok: false as const, code: "FORBIDDEN" as const };
  }

  if (row.status !== AiServiceRequestStatus.IN_PROGRESS) {
    return { ok: false as const, code: "INVALID_STATUS" as const };
  }

  if (row.aiServiceRecord) {
    return { ok: false as const, code: "ALREADY_COMPLETED" as const };
  }

  const totalFee = parseDecimalFee(params.body.totalFee);
  if (totalFee === undefined && params.body.totalFee != null) {
    return { ok: false as const, code: "INVALID_FEE" as const };
  }

  const paymentStatus =
    params.body.paymentStatus ?? row.paymentStatus ?? undefined;

  const tech = await prisma.aiTechnicianProfile.findUnique({
    where: { id: params.technicianProfileId },
    select: { userId: true },
  });

  let batch: { id: string; semenProviderId: string; bullId: string | null; batchNo: string } | null = null;
  if (params.body.semenBatchId) {
    const check = await checkBatchForService(
      tech?.userId ?? "",
      params.body.semenBatchId,
      new Date(params.body.serviceDate),
    );
    if (!check.ok) return { ok: false as const, code: check.code };
    batch = check.batch;
  } else if (isSemenBatchRequired()) {
    return { ok: false as const, code: "BATCH_REQUIRED" as const };
  }

  let result: {
    record: Prisma.AiServiceRecordGetPayload<Record<string, never>>;
    updated: TechnicianRequestRow;
  };
  try {
    result = await prisma.$transaction(async (tx) => {
      const record = await tx.aiServiceRecord.create({
        data: {
          aiServiceRequestId: row.id,
          animalId: row.animalId,
          technicianProfileId: params.technicianProfileId,
          customerUserId: row.customerUserId,
          serviceDate: new Date(params.body.serviceDate),
          animalType: params.body.animalType,
          serviceNote: params.body.serviceNote.trim(),
          breedOrSemenType: params.body.breedOrSemenType?.trim() || null,
          semenBatch: batch?.batchNo ?? (params.body.semenBatch?.trim() || null),
          semenProviderId: batch?.semenProviderId ?? null,
          semenBatchId: batch?.id ?? null,
          semenBullId: batch?.bullId ?? null,
          strawId: params.body.strawId?.trim() || null,
          strawCount: params.body.strawCount ?? null,
          heatObservation: params.body.heatObservation?.trim() || null,
          inseminationTime: params.body.inseminationTime
            ? new Date(params.body.inseminationTime)
            : null,
          nextFollowUpDate: params.body.nextFollowUpDate
            ? new Date(params.body.nextFollowUpDate)
            : null,
          pregnancyCheckDate: params.body.pregnancyCheckDate
            ? new Date(params.body.pregnancyCheckDate)
            : null,
          totalFee: totalFee ?? null,
          paymentStatus: paymentStatus ?? undefined,
        },
      });

      await drawDownStraws(tx, {
        recordId: record.id,
        technicianUserId: tech?.userId ?? "",
        technicianProfileId: params.technicianProfileId,
        batchId: batch?.id ?? null,
        batchNo: batch?.batchNo ?? null,
        straws: params.body.strawCount ?? null,
      });

      const updated = await tx.aiServiceRequest.update({
        where: { id: row.id },
        data: {
          status: AiServiceRequestStatus.COMPLETED,
          paymentStatus: paymentStatus ?? undefined,
          ...(totalFee !== undefined ? { finalFee: totalFee } : {}),
        },
        include: technicianRequestInclude,
      });

      return { record, updated };
    });
  } catch (error) {
    const code = strawDrawDownFailure(error);
    if (code) return { ok: false as const, code };
    throw error;
  }

  await syncHeatReminders(result.record.id);

  await notifyFarmerOfRequest(
    result.updated,
    AiEvent.REQUEST_COMPLETED,
    "সেবা সম্পন্ন হয়েছে",
    "প্রজনন কর্মী সেবার রেকর্ড সম্পন্ন করেছেন। সেবার বিবরণ দেখতে পারবেন।",
  );

  return {
    ok: true as const,
    request: serializeTechnicianRequest(result.updated, params.technicianProfileId),
    record: serializeAiServiceRecord(result.record),
  };
}

/**
 * The chat thread between this technician and the farmer on a job they hold.
 *
 * The existing direct-thread chat is reused rather than a second messaging system: consent to talk is exactly the
 * accepted request, so the thread is created already accepted, and only while the request is one the technician owns.
 * The pair key means the same two people share one thread however many jobs they do together.
 */
export async function openChatForAiRequest(params: {
  technicianProfileId: string;
  requestId: string;
}): Promise<{ ok: true; threadId: string } | { ok: false; code: "NOT_FOUND" | "INVALID_STATUS" }> {
  const row = await prisma.aiServiceRequest.findFirst({
    where: { id: params.requestId, technicianProfileId: params.technicianProfileId },
    select: { id: true, status: true, customerUserId: true },
  });
  if (!row) return { ok: false, code: "NOT_FOUND" };
  if (!REVEALING_STATUSES.includes(row.status)) {
    return { ok: false, code: "INVALID_STATUS" };
  }

  const profile = await prisma.aiTechnicianProfile.findUnique({
    where: { id: params.technicianProfileId },
    select: { userId: true },
  });
  if (!profile) return { ok: false, code: "NOT_FOUND" };

  const pairKey = directPairKey(profile.userId, row.customerUserId);
  const existing = await prisma.telemedDirectThread.findUnique({
    where: { pairKey },
    select: { id: true, status: true },
  });
  if (existing) {
    if (existing.status !== "ACCEPTED") {
      await prisma.telemedDirectThread.updateMany({
        where: { id: existing.id },
        data: { status: "ACCEPTED" },
      });
    }
    return { ok: true, threadId: existing.id };
  }

  const created = await prisma.telemedDirectThread.create({
    data: {
      id: `dm_${randomUUID().replace(/-/g, "")}`,
      pairKey,
      requesterUserId: profile.userId,
      recipientUserId: row.customerUserId,
      status: "ACCEPTED",
    },
    select: { id: true },
  });
  return { ok: true, threadId: created.id };
}

export async function getAiServiceRecordForRequestViewer(params: {
  requestId: string;
  viewer:
    | { kind: "customer"; userId: string }
    | { kind: "technician"; technicianProfileId: string };
}) {
  const row = await prisma.aiServiceRequest.findFirst({
    where: { id: params.requestId },
    include: {
      aiServiceRecord: true,
      animal: { select: { id: true, name: true } },
      technicianProfile: { select: { id: true } },
    },
  });

  if (!row?.aiServiceRecord) return null;
  if (row.status !== AiServiceRequestStatus.COMPLETED) return null;

  if (params.viewer.kind === "customer") {
    if (row.customerUserId !== params.viewer.userId) return null;
  } else if (row.technicianProfile?.id !== params.viewer.technicianProfileId) {
    return null;
  }

  return serializeAiServiceRecord(row.aiServiceRecord);
}

const recordDetailInclude = {
  aiServiceRequest: {
    select: {
      id: true,
      status: true,
      district: true,
      upazila: true,
      unionOrArea: true,
      addressDetail: true,
      preferredTime: true,
      isEmergency: true,
      customer: { select: { customerProfile: { select: { displayName: true } } } },
      animal: { select: { id: true, name: true } },
    },
  },
  pregnancyChecks: { orderBy: { checkedOn: "desc" as const }, take: 10 },
  semenBatchRef: {
    select: {
      batchNo: true,
      expiresOn: true,
      bull: { select: { code: true, name: true, nameBn: true } },
    },
  },
} satisfies Prisma.AiServiceRecordInclude;

export type TechnicianRecordDetail = NonNullable<
  Awaited<ReturnType<typeof getTechnicianAiServiceRecordById>>
>;

/** One completed record, technician-scoped: another technician's record id is a null, i.e. a 404. */
export async function getTechnicianAiServiceRecordById(params: {
  technicianProfileId: string;
  recordId: string;
}) {
  const record = await prisma.aiServiceRecord.findFirst({
    where: { id: params.recordId, technicianProfileId: params.technicianProfileId },
    include: recordDetailInclude,
  });
  if (!record) return null;

  return {
    ...serializeAiServiceRecord(record),
    strawCount: record.strawCount,
    strawId: record.strawId,
    semenBatchId: record.semenBatchId,
    semenBatchNo: record.semenBatchRef?.batchNo ?? record.semenBatch,
    bullCode: record.semenBatchRef?.bull?.code ?? null,
    bullNameBn: record.semenBatchRef?.bull?.nameBn ?? null,
    bullNameEn: record.semenBatchRef?.bull?.name ?? null,
    batchExpiresOn: record.semenBatchRef?.expiresOn?.toISOString() ?? null,
    request: {
      id: record.aiServiceRequest.id,
      status: record.aiServiceRequest.status,
      district: record.aiServiceRequest.district,
      upazila: record.aiServiceRequest.upazila,
      unionOrArea: record.aiServiceRequest.unionOrArea,
      addressDetail: record.aiServiceRequest.addressDetail,
      preferredTime: record.aiServiceRequest.preferredTime,
      isEmergency: record.aiServiceRequest.isEmergency,
      farmerDisplayName:
        record.aiServiceRequest.customer.customerProfile?.displayName?.trim() || null,
      animalName: record.aiServiceRequest.animal?.name ?? null,
    },
    pregnancyChecks: record.pregnancyChecks.map((check) => ({
      id: check.id,
      checkedOn: check.checkedOn.toISOString(),
      result: check.result,
      checkedBy: check.checkedBy,
      note: check.note,
      recordedAt: check.createdAt.toISOString(),
    })),
  };
}

export type FollowUpBucket = "overdue" | "today" | "upcoming" | "done" | "all";

const DHAKA_OFFSET_MS = 6 * 3600_000;

/** Asia/Dhaka day boundary as an instant. The database stores UTC; the technician's day starts at 06:00 UTC. */
function dhakaDayStart(at: Date): Date {
  const local = new Date(at.getTime() + DHAKA_OFFSET_MS);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - DHAKA_OFFSET_MS,
  );
}

/**
 * Pregnancy follow-ups from the technician's own completed records.
 *
 * A record only appears here when the technician entered a check date — there is no verified setting that says when
 * a cow should be checked, so nothing is calculated. `done` means a check exists; everything else is bucketed by
 * that date against the current Dhaka day.
 */
export async function listTechnicianPregnancyFollowUps(params: {
  technicianProfileId: string;
  bucket?: FollowUpBucket;
  limit?: number;
  offset?: number;
}) {
  const limit = Math.min(Math.max(params.limit ?? 30, 1), 100);
  const offset = Math.max(params.offset ?? 0, 0);
  const bucket = params.bucket ?? "all";
  const dayStart = dhakaDayStart(new Date());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const where: Prisma.AiServiceRecordWhereInput = {
    technicianProfileId: params.technicianProfileId,
    ...(bucket === "done"
      ? { pregnancyChecks: { some: {} } }
      : {
          pregnancyCheckDate: { not: null },
          pregnancyChecks: { none: {} },
          ...(bucket === "overdue" ? { pregnancyCheckDate: { lt: dayStart } } : {}),
          ...(bucket === "today"
            ? { pregnancyCheckDate: { gte: dayStart, lt: dayEnd } }
            : {}),
          ...(bucket === "upcoming" ? { pregnancyCheckDate: { gte: dayEnd } } : {}),
        }),
  };

  const [total, rows] = await Promise.all([
    prisma.aiServiceRecord.count({ where }),
    prisma.aiServiceRecord.findMany({
      where,
      orderBy: [{ pregnancyCheckDate: "asc" }, { createdAt: "desc" }],
      take: limit,
      skip: offset,
      include: {
        animal: { select: { id: true, name: true } },
        aiServiceRequest: {
          select: {
            id: true,
            district: true,
            upazila: true,
            customer: { select: { customerProfile: { select: { displayName: true } } } },
          },
        },
        pregnancyChecks: { orderBy: { checkedOn: "desc" }, take: 1 },
        semenBatchRef: { select: { bull: { select: { code: true, name: true, nameBn: true } } } },
      },
    }),
  ]);

  return {
    items: rows.map((row) => {
      const latest = row.pregnancyChecks[0];
      return {
        recordId: row.id,
        requestId: row.aiServiceRequestId,
        animalName: row.animal?.name ?? null,
        animalType: row.animalType,
        farmerDisplayName:
          row.aiServiceRequest.customer.customerProfile?.displayName?.trim() || null,
        district: row.aiServiceRequest.district,
        upazila: row.aiServiceRequest.upazila,
        bullCode: row.semenBatchRef?.bull?.code ?? null,
        bullNameBn: row.semenBatchRef?.bull?.nameBn ?? null,
        bullNameEn: row.semenBatchRef?.bull?.name ?? null,
        serviceDate: row.serviceDate.toISOString(),
        pregnancyCheckDate: row.pregnancyCheckDate?.toISOString() ?? null,
        result: latest?.result ?? null,
        checkedOn: latest?.checkedOn.toISOString() ?? null,
      };
    }),
    limit,
    offset,
    total,
    counts: await followUpCounts(params.technicianProfileId, dayStart, dayEnd),
  };
}

async function followUpCounts(
  technicianProfileId: string,
  dayStart: Date,
  dayEnd: Date,
): Promise<{ overdue: number; today: number; upcoming: number; done: number }> {
  const base: Prisma.AiServiceRecordWhereInput = {
    technicianProfileId,
    pregnancyCheckDate: { not: null },
    pregnancyChecks: { none: {} },
  };
  const [overdue, today, upcoming, done] = await Promise.all([
    prisma.aiServiceRecord.count({ where: { ...base, pregnancyCheckDate: { lt: dayStart } } }),
    prisma.aiServiceRecord.count({
      where: { ...base, pregnancyCheckDate: { gte: dayStart, lt: dayEnd } },
    }),
    prisma.aiServiceRecord.count({ where: { ...base, pregnancyCheckDate: { gte: dayEnd } } }),
    prisma.aiServiceRecord.count({
      where: { technicianProfileId, pregnancyChecks: { some: {} } },
    }),
  ]);
  return { overdue, today, upcoming, done };
}
