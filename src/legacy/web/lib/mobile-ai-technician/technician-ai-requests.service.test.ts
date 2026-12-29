/**
 * The five things a technician screen must never get wrong, tested at the service level:
 *
 *   1. two technicians pressing accept at the same second — exactly one wins;
 *   2. one technician declining an open request leaves it for the others;
 *   3. no farmer name and no farm address before the technician holds the job;
 *   4. a completed service takes the straw off the shelf once, not twice;
 *   5. another technician's request, record or lot is a 404.
 *
 * Prisma is mocked table by table so the race in (1) is reproducible: the second `updateMany` reports `count: 0`,
 * which is exactly what Postgres does when another transaction got the row first.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => {
  const m: any = {
    aiServiceRequest: {
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    aiServiceRequestDismissal: { findMany: vi.fn(), upsert: vi.fn() },
    aiServiceRecord: { create: vi.fn(), findFirst: vi.fn() },
    aiTechnicianProfile: { findUnique: vi.fn() },
    technicianSemenInventory: { findFirst: vi.fn() },
    aiPregnancyCheck: { findMany: vi.fn() },
    telemedDirectThread: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  };
  m.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(m));
  return m;
});

const helpers = vi.hoisted(() => ({
  notifyAiEvent: vi.fn(async () => true),
  covers: vi.fn(async () => true),
  serializeRequest: vi.fn((row: any) => ({
    id: row.id,
    status: row.status,
    district: row.district,
    upazila: row.upazila,
    unionOrArea: row.unionOrArea,
    addressDetail: row.addressDetail ?? null,
    estimatedFee: null,
    animalType: row.animalType ?? "CATTLE",
  })),
  serializeRecord: vi.fn((row: any) => ({ id: row.id })),
  applyMovementTx: vi.fn(async () => ({ balanceAfter: 1 })),
  checkBatchForService: vi.fn(async () => ({
    ok: true,
    batch: { id: "batch-1", semenProviderId: "prov-1", bullId: null, batchNo: "B-1" },
  })),
  isSemenBatchRequired: vi.fn(() => false),
  syncHeatReminders: vi.fn(async () => ({ created: 0 })),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/mobile-ai-services/ai-services-service", () => ({
  serializeAiServiceRequest: helpers.serializeRequest,
  serializeAiServiceRecord: helpers.serializeRecord,
  technicianCoversRequestLocation: helpers.covers,
}));
vi.mock("@/lib/mobile-ai-technician/semen-batch-service", () => ({
  checkBatchForService: helpers.checkBatchForService,
  isSemenBatchRequired: helpers.isSemenBatchRequired,
}));
vi.mock("../../../../modules/service-flow/ai-notify.js", () => ({
  AiEvent: { REQUEST_ACCEPTED: "AI_REQUEST_ACCEPTED", REQUEST_DECLINED: "AI_REQUEST_DECLINED", REQUEST_COMPLETED: "AI_REQUEST_COMPLETED" },
  notifyAiEvent: helpers.notifyAiEvent,
}));
vi.mock("../../../../modules/telemed/chat/direct-threads.js", () => ({ directPairKey: (a: string, b: string) => [a, b].sort().join(":") }));
vi.mock("../../../../modules/farm-ops/heat-reminder.service.js", () => ({ syncHeatReminders: helpers.syncHeatReminders }));
vi.mock("../../../../modules/semen-stock/semen-stock.service.js", () => ({ applyMovementTx: helpers.applyMovementTx }));

import {
  acceptTechnicianAiServiceRequest,
  completeTechnicianAiServiceRequest,
  declineTechnicianAiServiceRequest,
  getTechnicianAiServiceRequestById,
  getTechnicianAiServiceRecordById,
  listTechnicianAiServiceRequests,
} from "./technician-ai-requests-service";

const ME = "tech-me";
const OTHER = "tech-other";

function requestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "req-1",
    status: "PENDING",
    technicianProfileId: null,
    customerUserId: "farmer-1",
    district: "ঢাকা",
    upazila: "সাভার",
    unionOrArea: "বিরুলিয়া",
    addressDetail: "বাড়ি ১২, রাস্তা ৩",
    animalId: "animal-1",
    animalType: "CATTLE",
    paymentStatus: "UNPAID",
    isEmergency: false,
    createdAt: new Date("2026-12-23T04:00:00Z"),
    preferredTime: null,
    finalFee: null,
    declineReason: null,
    customer: { id: "farmer-1", customerProfile: { displayName: "রহিম মিয়া" } },
    animal: { id: "animal-1", name: "লালী" },
    aiServiceRecord: null,
    service: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  helpers.covers.mockResolvedValue(true);
  helpers.notifyAiEvent.mockResolvedValue(true);
  helpers.applyMovementTx.mockResolvedValue({ balanceAfter: 1 });
  prismaMock.aiServiceRequestDismissal.findMany.mockResolvedValue([]);
  prismaMock.aiServiceRequestDismissal.upsert.mockResolvedValue({ id: "dismissal-1" });
  prismaMock.aiServiceRequest.findMany.mockResolvedValue([]);
  prismaMock.aiTechnicianProfile.findUnique.mockResolvedValue({ userId: "tech-user" });
  prismaMock.technicianSemenInventory.findFirst.mockResolvedValue({ id: "inv-1" });
});

describe("two technicians accept at once", () => {
  it("lets the database pick the winner and tells the loser the job is taken", async () => {
    // Both read the same PENDING row — that is what makes the race real.
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(requestRow());
    prismaMock.aiServiceRequest.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    prismaMock.aiServiceRequest.findUniqueOrThrow.mockResolvedValue(
      requestRow({ status: "ACCEPTED", technicianProfileId: ME }),
    );

    const [first, second] = await Promise.all([
      acceptTechnicianAiServiceRequest({ technicianProfileId: ME, id: "req-1" }),
      acceptTechnicianAiServiceRequest({ technicianProfileId: OTHER, id: "req-1" }),
    ]);

    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, code: "ALREADY_TAKEN" });
    // The claim is conditional, not a read-then-write pair: the WHERE carries the status it expects to find.
    expect(prismaMock.aiServiceRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "req-1", status: "PENDING" }),
        data: expect.objectContaining({ status: "ACCEPTED" }),
      }),
    );
  });
});

describe("declining", () => {
  it("hides an open request from the technician who declined and keeps it PENDING for the rest", async () => {
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(requestRow());

    const result = await declineTechnicianAiServiceRequest({ technicianProfileId: ME, id: "req-1", reason: "দূরে" });

    expect(result).toEqual(expect.objectContaining({ ok: true, dismissed: true }));
    expect(prismaMock.aiServiceRequestDismissal.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ aiServiceRequestId: "req-1", aiTechnicianId: ME, reason: "দূরে" }),
      }),
    );
    // Nothing on the request itself changed: another technician can still take it.
    expect(prismaMock.aiServiceRequest.update).not.toHaveBeenCalled();

    // And the other technician's list still contains it.
    prismaMock.aiServiceRequest.findMany.mockResolvedValue([requestRow()]);
    prismaMock.aiServiceRequestDismissal.findMany.mockResolvedValue([]);
    const list = await listTechnicianAiServiceRequests({ technicianProfileId: OTHER, query: {} });
    expect(list.items.map((row: { id: string }) => row.id)).toEqual(["req-1"]);

    // While the one who declined no longer sees it.
    prismaMock.aiServiceRequestDismissal.findMany.mockResolvedValue([{ aiServiceRequestId: "req-1" }]);
    const own = await listTechnicianAiServiceRequests({ technicianProfileId: ME, query: {} });
    expect(own.items).toEqual([]);
  });

  it("ends an assigned request as DECLINED, because that one is the technician's own job", async () => {
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(requestRow({ technicianProfileId: ME }));
    prismaMock.aiServiceRequest.update.mockResolvedValue(requestRow({ status: "DECLINED", technicianProfileId: ME }));

    const result = await declineTechnicianAiServiceRequest({ technicianProfileId: ME, id: "req-1" });

    expect(result).toEqual(expect.objectContaining({ ok: true, dismissed: false }));
    expect(prismaMock.aiServiceRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "DECLINED" }) }),
    );
  });
});

describe("privacy before acceptance", () => {
  it("withholds the farmer's name and the farm address on an open request", async () => {
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(requestRow());

    const row = await getTechnicianAiServiceRequestById({ technicianProfileId: ME, id: "req-1" });

    expect(row).not.toBeNull();
    expect(row!.addressDetail).toBeNull();
    expect(row!.farmerDisplayName).toBeNull();
    expect(row!.locationRevealed).toBe(false);
    expect(row!.upazila).toBe("সাভার");
  });

  it("withholds them on a request assigned to this technician but not yet accepted", async () => {
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(requestRow({ technicianProfileId: ME }));

    const row = await getTechnicianAiServiceRequestById({ technicianProfileId: ME, id: "req-1" });

    expect(row!.farmerDisplayName).toBeNull();
    expect(row!.addressDetail).toBeNull();
  });

  it("reveals them once the technician holds the job", async () => {
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(
      requestRow({ technicianProfileId: ME, status: "ACCEPTED" }),
    );

    const row = await getTechnicianAiServiceRequestById({ technicianProfileId: ME, id: "req-1" });

    expect(row!.farmerDisplayName).toBe("রহিম মিয়া");
    expect(row!.addressDetail).toBe("বাড়ি ১২, রাস্তা ৩");
    expect(row!.locationRevealed).toBe(true);
  });
});

describe("completing a service", () => {
  const body = {
    serviceDate: "2026-12-23T05:00:00.000Z",
    animalType: "CATTLE",
    serviceNote: "স্বাভাবিক",
    semenBatchId: "batch-1",
    strawCount: 2,
    totalFee: 1200,
  };

  it("takes the straw off the shelf once, under one idempotency key", async () => {
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(
      requestRow({ technicianProfileId: ME, status: "IN_PROGRESS" }),
    );
    prismaMock.aiServiceRecord.create.mockResolvedValue({ id: "rec-1" });
    prismaMock.aiServiceRequest.update.mockResolvedValue(
      requestRow({ technicianProfileId: ME, status: "COMPLETED", aiServiceRecord: { id: "rec-1" } }),
    );

    const result = await completeTechnicianAiServiceRequest({ technicianProfileId: ME, id: "req-1", body });

    expect(result.ok).toBe(true);
    expect(helpers.applyMovementTx).toHaveBeenCalledTimes(1);
    expect(helpers.applyMovementTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: "USED", quantity: 2, idempotencyKey: "service-used-rec-1" }),
      expect.anything(),
    );
  });

  it("refuses a second completion instead of drawing the shelf down again", async () => {
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(
      requestRow({ technicianProfileId: ME, status: "IN_PROGRESS", aiServiceRecord: { id: "rec-1" } }),
    );

    const result = await completeTechnicianAiServiceRequest({ technicianProfileId: ME, id: "req-1", body });

    expect(result).toEqual({ ok: false, code: "ALREADY_COMPLETED" });
    expect(helpers.applyMovementTx).not.toHaveBeenCalled();
  });
});

describe("another technician's data", () => {
  it("is not found, whether it is a record", async () => {
    prismaMock.aiServiceRecord.findFirst.mockResolvedValue(null);
    expect(await getTechnicianAiServiceRecordById({ technicianProfileId: OTHER, recordId: "rec-1" })).toBeNull();
    expect(prismaMock.aiServiceRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ technicianProfileId: OTHER }) }),
    );
  });

  it("is not found, whether it is an assigned request", async () => {
    prismaMock.aiServiceRequest.findFirst.mockResolvedValue(requestRow({ status: "ACCEPTED", technicianProfileId: OTHER }));
    expect(await getTechnicianAiServiceRequestById({ technicianProfileId: ME, id: "req-1" })).toBeNull();
  });
});
