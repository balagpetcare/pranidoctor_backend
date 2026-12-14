/**
 * Weight estimate for the profile analysis, from what the owner supplied at registration.
 *
 * Only real data is used: a known weight, or tape figures (chest girth x body length).
 * When neither exists nothing is invented — the analysis ends as NEEDS_MEASUREMENT and the
 * profile asks for the tape figures. A photo-based model is a later, separate provider.
 */

export type MeasurementFacts = {
  source: "TAPE" | "KNOWN" | "ESTIMATE" | "AI";
  weightKg: number | null;
  heartGirthCm: number | null;
  bodyLengthCm: number | null;
};

export type AnalysisOutcome =
  | {
      status: "DONE";
      estimatedWeightKg: number;
      confidence: number;
      basis: string;
      nextSteps: string[];
    }
  | { status: "FAILED"; errorCode: "NEEDS_MEASUREMENT" | "TAPE_OUT_OF_RANGE"; nextSteps: string[] };

type Formula = { id: string; divisor: number; girth: [number, number]; length: [number, number]; confidence: number };

const CATTLE: Formula = { id: "CATTLE_METRIC_V1", divisor: 10800, girth: [80, 250], length: [100, 200], confidence: 0.8 };
const SMALL_RUMINANT: Formula = { id: "SMALL_RUMINANT_METRIC_V1", divisor: 12000, girth: [40, 120], length: [40, 100], confidence: 0.75 };
const GENERIC: Formula = { id: "GENERIC_METRIC_V1", divisor: 12000, girth: [20, 300], length: [20, 300], confidence: 0.5 };

export function formulaFor(speciesCode: string): Formula {
  if (speciesCode === "COW" || speciesCode === "BUFFALO") return CATTLE;
  if (speciesCode === "GOAT" || speciesCode === "SHEEP") return SMALL_RUMINANT;
  return GENERIC;
}

const NEEDS_TAPE = [
  "বুকের ঘের ও শরীরের দৈর্ঘ্য ফিতা দিয়ে মেপে প্রোফাইলে যোগ করুন",
  "জানা থাকলে প্রাণীর ওজন (কেজি) যোগ করুন",
];

export function decideAnalysis(speciesCode: string, m: MeasurementFacts | null): AnalysisOutcome {
  if (m?.weightKg != null && m.weightKg > 0) {
    return {
      status: "DONE",
      estimatedWeightKg: m.weightKg,
      confidence: m.source === "KNOWN" ? 1 : 0.5,
      basis: m.source === "KNOWN" ? "OWNER_KNOWN_WEIGHT" : "OWNER_ESTIMATE",
      nextSteps: [],
    };
  }
  if (m?.heartGirthCm && m.bodyLengthCm) {
    const f = formulaFor(speciesCode);
    const g = m.heartGirthCm;
    const l = m.bodyLengthCm;
    if (g < f.girth[0] || g > f.girth[1] || l < f.length[0] || l > f.length[1]) {
      return {
        status: "FAILED",
        errorCode: "TAPE_OUT_OF_RANGE",
        nextSteps: ["মাপগুলো আবার দেখে ঠিক করুন — মান স্বাভাবিক সীমার বাইরে"],
      };
    }
    return {
      status: "DONE",
      estimatedWeightKg: Math.round((g * g * l) / f.divisor * 10) / 10,
      confidence: f.confidence,
      basis: f.id,
      nextSteps: [],
    };
  }
  return { status: "FAILED", errorCode: "NEEDS_MEASUREMENT", nextSteps: NEEDS_TAPE };
}
