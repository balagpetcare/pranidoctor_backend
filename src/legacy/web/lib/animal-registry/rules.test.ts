import { describe, expect, it } from "vitest";

import { ageMonthsFromDob, checkPhotoSet, dobFromAgeMonths, speciesAllowedInFarm, splitCurrentAndHistory } from "./rules.js";

const LARGE = { requiredAngles: ["LEFT", "RIGHT", "FRONT", "REAR"] as const, minPhotos: 4 };
const PET = { requiredAngles: [] as const, minPhotos: 1 };

describe("checkPhotoSet", () => {
  it("accepts four sides for a large animal, extra top/bottom allowed", () => {
    const photos = ["LEFT", "RIGHT", "FRONT", "REAR", "TOP"].map((angle) => ({ angle })) as never;
    expect(checkPhotoSet(LARGE, photos)).toEqual({ ok: true });
  });

  it("reports the missing angle for a large animal", () => {
    const photos = ["LEFT", "RIGHT", "FRONT", "OTHER"].map((angle) => ({ angle })) as never;
    const r = checkPhotoSet(LARGE, photos);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("PHOTOS_MISSING_ANGLE");
      expect(r.missingAngles).toEqual(["REAR"]);
    }
  });

  it("rejects a large animal with two photos", () => {
    const r = checkPhotoSet(LARGE, [{ angle: "LEFT" }, { angle: "RIGHT" }]);
    expect(r.ok).toBe(false);
  });

  it("a pet needs only one photo of any angle", () => {
    expect(checkPhotoSet(PET, [{ angle: "LEFT" }])).toEqual({ ok: true });
    const none = checkPhotoSet(PET, []);
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.code).toBe("PHOTOS_TOO_FEW");
  });
});

describe("speciesAllowedInFarm", () => {
  it("allows matching large species only", () => {
    expect(speciesAllowedInFarm({ kind: "LARGE", farmTypeCodes: ["GOAT"] }, "GOAT")).toBe(true);
    expect(speciesAllowedInFarm({ kind: "LARGE", farmTypeCodes: ["GOAT"] }, "CATTLE")).toBe(false);
    expect(speciesAllowedInFarm({ kind: "PET", farmTypeCodes: [] }, "CATTLE")).toBe(false);
  });
});

describe("age helpers", () => {
  it("round-trips an age in months", () => {
    const now = new Date(Date.UTC(2026, 10, 14));
    const dob = dobFromAgeMonths(26, now);
    expect(ageMonthsFromDob(dob, now)).toBe(26);
  });
});

describe("splitCurrentAndHistory", () => {
  const at = (d: string) => new Date(`2026-${d}T00:00:00Z`);
  it("keeps the newest photo per angle as current and the rest as history", () => {
    const photos = [
      { id: "a", angle: "RIGHT", createdAt: at("10-01") },
      { id: "b", angle: "LEFT", createdAt: at("10-01") },
      { id: "c", angle: "LEFT", createdAt: at("11-01") },
      { id: "d", angle: "LEFT", createdAt: at("10-15") },
    ];
    const r = splitCurrentAndHistory(photos);
    expect(r.current.map((p) => p.id)).toEqual(["c", "a"]);
    expect(r.history.map((p) => p.id)).toEqual(["d", "b"]);
  });
});
