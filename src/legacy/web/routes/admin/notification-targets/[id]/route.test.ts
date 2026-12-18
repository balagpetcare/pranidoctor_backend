import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  notification: vi.fn(),
  track: vi.fn(),
  doctor: vi.fn(),
  offering: vi.fn(),
}));

vi.mock("@/lib/admin-auth/api-guard", () => ({ requireAdminApiActor: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  notification: { findFirst: mocks.notification },
  doctorTrack: { findUnique: mocks.track },
  doctorProfile: { findUnique: mocks.doctor },
  providerServiceOffering: { findUnique: mocks.offering },
} }));

import { GET } from "./route.js";

async function target() {
  const response = await GET(new Request("http://localhost/api/admin/notification-targets/n"), {
    params: Promise.resolve({ id: "n" }),
  });
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ ok: true, actor: { id: "admin" } });
});

describe("notification review destinations", () => {
  it("scopes the notification to the signed-in administrator", async () => {
    mocks.notification.mockResolvedValue(null);
    expect((await target()).status).toBe(404);
    expect(mocks.notification).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "n", userId: "admin" } }));
  });

  it("opens the submitted species directly", async () => {
    mocks.notification.mockResolvedValue({ metadataJson: {
      doctorReview: true, subject: "qualification", id: "track", doctorProfileId: "doctor", species: "cat",
    } });
    expect((await target()).body.data.href).toBe("/admin/doctors/doctor?section=practice#pet-species-cat");
  });

  it("resolves older track notifications", async () => {
    mocks.notification.mockResolvedValue({ metadataJson: { doctorReview: true, subject: "qualification", id: "track" } });
    mocks.track.mockResolvedValue({ doctorProfileId: "doctor", kind: "PET", petReviews: {
      dog: { status: "PENDING_VERIFICATION", submittedAt: "2026-12-18T00:00:00Z" },
    } });
    expect((await target()).body.data.href).toBe("/admin/doctors/doctor?section=practice#pet-species-dog");
  });

  it("opens the emergency review and the specific service", async () => {
    mocks.notification.mockResolvedValueOnce({ metadataJson: {
      doctorReview: true, subject: "qualification", id: "doctor", doctorProfileId: "doctor", reviewArea: "emergency",
    } });
    expect((await target()).body.data.href).toBe("/admin/doctors/doctor?section=practice#emergency-review");
    mocks.notification.mockResolvedValueOnce({ metadataJson: {
      providerServiceReview: true, subject: "service", offeringId: "service",
    } });
    mocks.offering.mockResolvedValue({ id: "service" });
    expect((await target()).body.data.href).toBe("/admin/services/service");
  });
});
