import { describe, expect, it } from "vitest";

import { parseVisionWeight } from "./vision-result.js";

describe("parseVisionWeight", () => {
  it("reads JSON wrapped in prose and caps confidence", () => {
    const r = parseVisionWeight('Sure: {"estimatedWeightKg": 310.26, "confidence": 0.95, "detectedColor": "black", "bodyCondition": "normal"}', "COW", 0.4);
    expect(r).toEqual({ ok: true, value: { estimatedWeightKg: 310.3, confidence: 0.7, detectedColor: "black", bodyCondition: "NORMAL" } });
  });

  it("rejects an answer that is not JSON", () => {
    expect(parseVisionWeight("I cannot tell", "COW", 0.4)).toEqual({ ok: false, errorCode: "VISION_BAD_ANSWER" });
  });

  it("rejects a weight impossible for the species", () => {
    expect(parseVisionWeight('{"estimatedWeightKg": 400, "confidence": 0.6}', "CAT", 0.4)).toEqual({ ok: false, errorCode: "VISION_IMPLAUSIBLE" });
  });

  it("rejects a guess below the admin minimum confidence", () => {
    expect(parseVisionWeight('{"estimatedWeightKg": 25, "confidence": 0.2}', "GOAT", 0.4)).toEqual({ ok: false, errorCode: "VISION_LOW_CONFIDENCE" });
  });
});
