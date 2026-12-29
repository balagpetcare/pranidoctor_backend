import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

import { assertTechnicianCanUseTemplates } from "./semen-template-catalog-service";

import { applyMovementTx } from "../../../../modules/semen-stock/semen-stock.service.js";
import { SemenStockError } from "../../../../modules/semen-stock/semen-stock.errors.js";

function serializeLot(row: {
  id: string;
  aiTechnicianServiceId: string;
  semenBatchId: string | null;
  currentQuantity: number;
  reservedQuantity: number;
  usedQuantity: number;
  minStockAlert: number | null;
  batchNumber: string | null;
  expiryDate: Date | null;
  sourceNote: string | null;
  storageNote: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    aiTechnicianServiceId: row.aiTechnicianServiceId,
    semenBatchId: row.semenBatchId,
    currentQuantity: row.currentQuantity,
    reservedQuantity: row.reservedQuantity,
    usedQuantity: row.usedQuantity,
    minStockAlert: row.minStockAlert,
    batchNumber: row.batchNumber,
    expiryDate: row.expiryDate?.toISOString() ?? null,
    sourceNote: row.sourceNote,
    storageNote: row.storageNote,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function getOwnedSemenService(userId: string, serviceId: string) {
  const gate = await assertTechnicianCanUseTemplates(userId);
  if (gate.ok !== true) return gate;
  const svc = await prisma.aiTechnicianService.findFirst({
    where: { id: serviceId, aiTechnicianId: gate.profileId },
    select: { id: true, semenServiceTemplateId: true },
  });
  if (!svc) return { ok: "NOT_FOUND" as const };
  if (!svc.semenServiceTemplateId) return { ok: "NOT_SEMEN_SERVICE" as const };
  return { ok: true as const, profileId: gate.profileId, service: svc };
}

export async function listSemenInventoryLots(userId: string, serviceId: string) {
  const r = await getOwnedSemenService(userId, serviceId);
  if (r.ok !== true) return r;
  const rows = await prisma.technicianSemenInventory.findMany({
    where: { aiTechnicianServiceId: serviceId },
    orderBy: [{ createdAt: "desc" }],
  });
  return { ok: true as const, lots: rows.map(serializeLot) };
}

export type CreateInventoryLotBody = {
  currentQuantity: number;
  reservedQuantity?: number;
  usedQuantity?: number;
  /** The company batch this lot holds. Without it the lot cannot be counted against a bull. */
  semenBatchId?: string | null;
  minStockAlert?: number | null;
  batchNumber?: string | null;
  expiryDate?: string | null;
  sourceNote?: string | null;
  storageNote?: string | null;
};

function validateQuantities(p: {
  currentQuantity: number;
  reservedQuantity: number;
  usedQuantity: number;
}) {
  if (p.currentQuantity < 0 || p.reservedQuantity < 0 || p.usedQuantity < 0) return false;
  if (p.reservedQuantity > p.currentQuantity) return false;
  return true;
}

/** The lot and the ledger are one record now: a refused movement refuses the lot. */
function movementFailure(error: unknown): { ok: "STOCK_REFUSED"; code: string; message: string } | null {
  return error instanceof SemenStockError
    ? { ok: "STOCK_REFUSED", code: error.code, message: error.message }
    : null;
}

/**
 * A technician's shelf is opened by writing a lot **and** the movements that put straws on it.
 *
 * This used to insert the row with whatever counts the caller sent and write no `SemenStockMovement` at all,
 * which made `TechnicianSemenInventory` a second, unledgered truth: the company's "straw movement by bull" read
 * a balance no movement explained, and a later ledger write on the same lot silently disagreed with it. Now the
 * row is created empty and every number in the request becomes a movement:
 *
 *   currentQuantity + usedQuantity  → one RECEIVED, the total that ever arrived;
 *   usedQuantity                    → one USED, which is what makes `usedQuantity` climb;
 *   reservedQuantity                → one RESERVED, which the release/use paths already understand.
 *
 * The three keys are derived from the new lot id, so a retried create cannot post a second receipt.
 */
export async function createSemenInventoryLot(
  userId: string,
  serviceId: string,
  body: CreateInventoryLotBody,
) {
  const r = await getOwnedSemenService(userId, serviceId);
  if (r.ok !== true) return r;
  const reserved = body.reservedQuantity ?? 0;
  const used = body.usedQuantity ?? 0;
  if (!validateQuantities({ currentQuantity: body.currentQuantity, reservedQuantity: reserved, usedQuantity: used })) {
    return { ok: "INVALID_STOCK" as const };
  }
  const semenBatchId = body.semenBatchId?.trim() || null;
  if (semenBatchId) {
    const batch = await prisma.semenBatch.findUnique({ where: { id: semenBatchId }, select: { id: true } });
    if (!batch) return { ok: "BATCH_NOT_FOUND" as const };
  }

  const actor = { userId, role: "AI_TECHNICIAN" };
  const note = body.sourceNote?.trim() || "technician-reported lot";

  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.technicianSemenInventory.create({
        data: {
          aiTechnicianServiceId: serviceId,
          semenBatchId,
          currentQuantity: 0,
          reservedQuantity: 0,
          usedQuantity: 0,
          minStockAlert: body.minStockAlert ?? null,
          batchNumber: body.batchNumber?.trim() || null,
          expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
          sourceNote: body.sourceNote?.trim() || null,
          storageNote: body.storageNote?.trim() || null,
          isActive: true,
        },
      });
      const move = (type: "RECEIVED" | "USED" | "RESERVED", quantity: number) =>
        applyMovementTx(
          tx,
          {
            inventoryId: created.id,
            type,
            quantity,
            reason: note,
            actorUserId: userId,
            actorRole: "AI_TECHNICIAN",
            referenceType: "MANUAL",
            referenceId: created.id,
            idempotencyKey: `lot-${created.id}-${type.toLowerCase()}`,
          },
          actor,
        );
      const arrived = body.currentQuantity + used;
      if (arrived > 0) await move("RECEIVED", arrived);
      if (used > 0) await move("USED", used);
      if (reserved > 0) await move("RESERVED", reserved);
      return tx.technicianSemenInventory.findUniqueOrThrow({ where: { id: created.id } });
    });
    return { ok: true as const, lot: serializeLot(row) };
  } catch (error) {
    const refused = movementFailure(error);
    if (refused) return refused;
    throw error;
  }
}

export type PatchInventoryLotBody = Partial<CreateInventoryLotBody> & {
  isActive?: boolean;
};

/**
 * Metadata only. Quantities move through the ledger — `currentQuantity` and `usedQuantity` in this body are
 * refused with `USE_LEDGER` rather than written, because a direct write here is the double-counting path this
 * endpoint used to be. A change to `reservedQuantity` is a real reserve/release, so it is translated into the
 * matching movement instead of being refused.
 */
export async function patchSemenInventoryLot(
  userId: string,
  serviceId: string,
  lotId: string,
  body: PatchInventoryLotBody,
) {
  const r = await getOwnedSemenService(userId, serviceId);
  if (r.ok !== true) return r;
  const existing = await prisma.technicianSemenInventory.findFirst({
    where: { id: lotId, aiTechnicianServiceId: serviceId },
  });
  if (!existing) return { ok: "NOT_FOUND" as const };

  if (body.currentQuantity !== undefined || body.usedQuantity !== undefined) {
    return { ok: "USE_LEDGER" as const };
  }
  if (body.semenBatchId !== undefined && (body.semenBatchId?.trim() || null) !== existing.semenBatchId) {
    return { ok: "BATCH_IMMUTABLE" as const };
  }

  const data: Prisma.TechnicianSemenInventoryUpdateInput = {};
  if (body.minStockAlert !== undefined) data.minStockAlert = body.minStockAlert;
  if (body.batchNumber !== undefined) data.batchNumber = body.batchNumber?.trim() || null;
  if (body.expiryDate !== undefined) {
    data.expiryDate = body.expiryDate ? new Date(body.expiryDate) : null;
  }
  if (body.sourceNote !== undefined) data.sourceNote = body.sourceNote?.trim() || null;
  if (body.storageNote !== undefined) data.storageNote = body.storageNote?.trim() || null;
  if (body.isActive !== undefined) data.isActive = body.isActive;

  const target = body.reservedQuantity;
  if (target !== undefined && target !== existing.reservedQuantity) {
    if (!validateQuantities({ currentQuantity: existing.currentQuantity, reservedQuantity: target, usedQuantity: existing.usedQuantity })) {
      return { ok: "INVALID_STOCK" as const };
    }
    const delta = target - existing.reservedQuantity;
    const type = delta > 0 ? "RESERVED" : "RELEASED";
    try {
      await prisma.$transaction(async (tx) => {
        if (Object.keys(data).length > 0) {
          await tx.technicianSemenInventory.update({ where: { id: lotId }, data });
        }
        await applyMovementTx(
          tx,
          {
            inventoryId: lotId,
            type,
            quantity: Math.abs(delta),
            reason: body.sourceNote?.trim() || "technician reserve change",
            actorUserId: userId,
            actorRole: "AI_TECHNICIAN",
            referenceType: "MANUAL",
            referenceId: lotId,
            idempotencyKey: `lot-${lotId}-reserve-${existing.reservedQuantity}-${target}`,
          },
          { userId, role: "AI_TECHNICIAN" },
        );
      });
    } catch (error) {
      const refused = movementFailure(error);
      if (refused) return refused;
      throw error;
    }
    const row = await prisma.technicianSemenInventory.findUniqueOrThrow({ where: { id: lotId } });
    return { ok: true as const, lot: serializeLot(row) };
  }

  const row = await prisma.technicianSemenInventory.update({ where: { id: lotId }, data });
  return { ok: true as const, lot: serializeLot(row) };
}

export async function aggregateStockForService(serviceId: string) {
  const rows = await prisma.technicianSemenInventory.findMany({
    where: { aiTechnicianServiceId: serviceId, isActive: true },
    select: {
      currentQuantity: true,
      reservedQuantity: true,
      minStockAlert: true,
    },
  });
  let totalAvailable = 0;
  let lowStock = false;
  for (const r of rows) {
    const avail = r.currentQuantity - r.reservedQuantity;
    totalAvailable += Math.max(0, avail);
    if (r.minStockAlert != null && avail <= r.minStockAlert) lowStock = true;
  }
  return {
    totalAvailable,
    lotsCount: rows.length,
    lowStock,
  };
}
