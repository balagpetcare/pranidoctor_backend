/** Parsing and sanity checks for the vision model's weight answer. */

export type VisionWeight = {
  estimatedWeightKg: number;
  confidence: number;
  detectedColor: string | null;
  bodyCondition: "THIN" | "NORMAL" | "FAT" | null;
};

/** Plausible live weight (kg) per catalog species; anything outside is treated as a bad answer. */
const WEIGHT_RANGE_KG: Record<string, [number, number]> = {
  COW: [20, 1200],
  BUFFALO: [30, 1400],
  GOAT: [2, 150],
  SHEEP: [2, 200],
  DOG: [0.5, 100],
  CAT: [0.5, 12],
  RABBIT: [0.2, 10],
  PET_BIRD: [0.01, 10],
  OTHER_PET: [0.01, 500],
};

/** A photo is never as reliable as a scale or tape, so cap what a model can claim. */
const MAX_PHOTO_CONFIDENCE = 0.7;

export type VisionParse =
  | { ok: true; value: VisionWeight }
  | { ok: false; errorCode: "VISION_BAD_ANSWER" | "VISION_IMPLAUSIBLE" | "VISION_LOW_CONFIDENCE" };

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function parseVisionWeight(text: string, speciesCode: string, minConfidence: number): VisionParse {
  const j = extractJson(text) as Record<string, unknown> | null;
  const weight = Number(j?.estimatedWeightKg);
  const rawConf = Number(j?.confidence);
  if (!j || !Number.isFinite(weight) || !Number.isFinite(rawConf)) {
    return { ok: false, errorCode: "VISION_BAD_ANSWER" };
  }
  const range = WEIGHT_RANGE_KG[speciesCode] ?? [0.01, 1500];
  if (weight < range[0] || weight > range[1]) return { ok: false, errorCode: "VISION_IMPLAUSIBLE" };
  const confidence = Math.min(Math.max(rawConf, 0), MAX_PHOTO_CONFIDENCE);
  if (confidence < minConfidence) return { ok: false, errorCode: "VISION_LOW_CONFIDENCE" };
  const cond = typeof j.bodyCondition === "string" ? j.bodyCondition.toUpperCase() : null;
  return {
    ok: true,
    value: {
      estimatedWeightKg: Math.round(weight * 10) / 10,
      confidence,
      detectedColor: typeof j.detectedColor === "string" && j.detectedColor.trim() ? j.detectedColor.trim() : null,
      bodyCondition: cond === "THIN" || cond === "NORMAL" || cond === "FAT" ? cond : null,
    },
  };
}
