import { describe, expect, it } from "vitest";

import { decideAnalysis } from "./analysis-estimate.js";

describe("decideAnalysis", () => {
  it("uses a known weight as-is", () => {
    const r = decideAnalysis("COW", { source: "KNOWN", weightKg: 320, heartGirthCm: null, bodyLengthCm: null });
    expect(r).toMatchObject({ status: "DONE", estimatedWeightKg: 320, confidence: 1 });
  });

  it("estimates cattle weight from tape figures", () => {
    const r = decideAnalysis("COW", { source: "TAPE", weightKg: null, heartGirthCm: 160, bodyLengthCm: 140 });
    expect(r.status).toBe("DONE");
    if (r.status === "DONE") expect(r.estimatedWeightKg).toBeCloseTo((160 * 160 * 140) / 10800, 0);
  });

  it("rejects tape figures outside the species range", () => {
    const r = decideAnalysis("GOAT", { source: "TAPE", weightKg: null, heartGirthCm: 300, bodyLengthCm: 60 });
    expect(r).toMatchObject({ status: "FAILED", errorCode: "TAPE_OUT_OF_RANGE" });
  });

  it("invents nothing when there is no measurement", () => {
    expect(decideAnalysis("DOG", null)).toMatchObject({ status: "FAILED", errorCode: "NEEDS_MEASUREMENT" });
  });
});
