/**
 * Semen batches a technician can pick when completing an insemination.
 * A batch the technician reports is usable at once but stays PENDING_VERIFICATION: it never counts in the
 * official analytics shown to companies until an admin approves it.
 */
import { z } from "zod";

import { prisma } from "@/lib/prisma";

export const SEMEN_BATCH_REQUIRED_ENV = "AI_SEMEN_BATCH_REQUIRED";

export function isSemenBatchRequired(): boolean {
  const v = process.env[SEMEN_BATCH_REQUIRED_ENV]?.trim().toLowerCase();
  return v === "1" || v === "true";
}

export const reportSemenBatchBodySchema = z
  .object({
    semenProviderId: z.string().trim().min(1),
    batchNo: z.string().trim().min(1).max(64),
    bullCode: z.string().trim().min(1).max(64).optional(),
    producedOn: z.string().datetime().optional(),
    expiresOn: z.string().datetime().optional(),
  })
  .strict();

function serialize(b: {
  id: string;
  semenProviderId: string;
  batchNo: string;
  status: string;
  expiresOn: Date | null;
  bull: { id: string; code: string; name: string | null } | null;
}) {
  return {
    id: b.id,
    semenProviderId: b.semenProviderId,
    batchNo: b.batchNo,
    status: b.status,
    expiresOn: b.expiresOn?.toISOString() ?? null,
    bull: b.bull ? { id: b.bull.id, code: b.bull.code, name: b.bull.name } : null,
  };
}

/** Approved batches of a provider, plus the ones this technician reported themselves. */
export async function listBatchesForTechnician(userId: string, semenProviderId?: string) {
  const rows = await prisma.semenBatch.findMany({
    where: {
      ...(semenProviderId ? { semenProviderId } : {}),
      OR: [{ status: "APPROVED" }, { status: "PENDING_VERIFICATION", reportedByUserId: userId }],
      AND: [{ OR: [{ expiresOn: null }, { expiresOn: { gte: new Date() } }] }],
    },
    orderBy: [{ createdAt: "desc" }],
    take: 200,
    include: { bull: { select: { id: true, code: true, name: true } }, semenProvider: { select: { name: true, nameBn: true } } },
  });
  return rows.map((b) => ({ ...serialize(b), providerName: b.semenProvider.nameBn ?? b.semenProvider.name }));
}

/** Active providers a technician can report a new batch under. */
export async function listProvidersForBatchReport() {
  const rows = await prisma.semenProvider.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    take: 200,
    select: { id: true, name: true, nameBn: true },
  });
  return rows.map((p) => ({ id: p.id, name: p.nameBn ?? p.name }));
}

export async function reportSemenBatch(userId: string, input: z.infer<typeof reportSemenBatchBodySchema>) {
  const provider = await prisma.semenProvider.findUnique({ where: { id: input.semenProviderId }, select: { id: true, isActive: true } });
  if (!provider || !provider.isActive) return { ok: false as const, code: "PROVIDER_NOT_FOUND" as const };
  const existing = await prisma.semenBatch.findUnique({
    where: { semenProviderId_batchNo: { semenProviderId: input.semenProviderId, batchNo: input.batchNo } },
    include: { bull: { select: { id: true, code: true, name: true } } },
  });
  if (existing) {
    if (existing.status === "REJECTED" || existing.status === "WITHDRAWN") return { ok: false as const, code: "BATCH_REJECTED" as const };
    return { ok: true as const, batch: serialize(existing), created: false };
  }
  let bullId: string | null = null;
  if (input.bullCode) {
    const bull = await prisma.semenBull.upsert({
      where: { semenProviderId_code: { semenProviderId: input.semenProviderId, code: input.bullCode } },
      create: { semenProviderId: input.semenProviderId, code: input.bullCode },
      update: {},
    });
    bullId = bull.id;
  }
  const created = await prisma.semenBatch.create({
    data: {
      semenProviderId: input.semenProviderId,
      batchNo: input.batchNo,
      bullId,
      producedOn: input.producedOn ? new Date(input.producedOn) : null,
      expiresOn: input.expiresOn ? new Date(input.expiresOn) : null,
      origin: "TECHNICIAN_REPORTED",
      reportedByUserId: userId,
    },
    include: { bull: { select: { id: true, code: true, name: true } } },
  });
  return { ok: true as const, batch: serialize(created), created: true };
}

export type BatchCheck =
  | { ok: true; batch: { id: string; semenProviderId: string; bullId: string | null; batchNo: string } }
  | { ok: false; code: "BATCH_NOT_FOUND" | "BATCH_NOT_USABLE" | "BATCH_EXPIRED" | "BATCH_PROVIDER_MISMATCH" };

/** Pure rule: which batch states may be used on a service. */
export function batchUsable(
  b: { status: string; expiresOn: Date | null; reportedByUserId: string | null },
  userId: string,
  serviceDate: Date,
): "OK" | "BATCH_NOT_USABLE" | "BATCH_EXPIRED" {
  const okState = b.status === "APPROVED" || (b.status === "PENDING_VERIFICATION" && b.reportedByUserId === userId);
  if (!okState) return "BATCH_NOT_USABLE";
  if (b.expiresOn && b.expiresOn.getTime() < serviceDate.getTime()) return "BATCH_EXPIRED";
  return "OK";
}

export async function checkBatchForService(userId: string, batchId: string, serviceDate: Date, providerId?: string | null): Promise<BatchCheck> {
  const b = await prisma.semenBatch.findUnique({ where: { id: batchId } });
  if (!b) return { ok: false, code: "BATCH_NOT_FOUND" };
  if (providerId && b.semenProviderId !== providerId) return { ok: false, code: "BATCH_PROVIDER_MISMATCH" };
  const u = batchUsable(b, userId, serviceDate);
  if (u !== "OK") return { ok: false, code: u };
  return { ok: true, batch: { id: b.id, semenProviderId: b.semenProviderId, bullId: b.bullId, batchNo: b.batchNo } };
}

export const pregnancyCheckBodySchema = z
  .object({
    checkedOn: z.string().datetime(),
    result: z.enum(["CONFIRMED", "NOT_PREGNANT", "UNKNOWN"]),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** Records the follow-up result of an insemination the technician performed. UNKNOWN is kept, not dropped. */
export async function recordPregnancyCheck(
  technicianProfileId: string,
  userId: string,
  recordId: string,
  input: z.infer<typeof pregnancyCheckBodySchema>,
) {
  const rec = await prisma.aiServiceRecord.findFirst({
    where: { id: recordId, technicianProfileId },
    select: { id: true, serviceDate: true },
  });
  if (!rec) return { ok: false as const, code: "NOT_FOUND" as const };
  const checkedOn = new Date(input.checkedOn);
  if (checkedOn.getTime() < rec.serviceDate.getTime()) return { ok: false as const, code: "BEFORE_SERVICE" as const };
  const row = await prisma.aiPregnancyCheck.create({
    data: {
      aiServiceRecordId: rec.id,
      checkedOn,
      result: input.result,
      checkedBy: "TECHNICIAN",
      note: input.note ?? null,
      recordedByUserId: userId,
    },
  });
  return { ok: true as const, id: row.id };
}
