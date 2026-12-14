/**
 * Review of a SAVED ration against the current rules (pure, no database).
 *
 * A ration is a snapshot: when the engine's rules improve (more fibre, less concentrate ...) rations saved earlier keep their
 * old numbers. This tells the app whether a saved ration should be worked out again. It never changes anything by itself:
 * the farmer is asked, and the concentrate lock (ration-lock.ts) still decides when the swap is allowed.
 */

/** Bump when the ration rules change in a way that makes older rations worth recalculating. 2 = fibre-first tiers, concentrate kg guide. */
export const FEED_ENGINE_REV = 11;

export type ReviewSeverity = 'NONE' | 'SOFT' | 'HARD';

export interface RationReview {
  /** true when the farmer should be offered a recalculation. */
  stale: boolean;
  severity: ReviewSeverity;
  engineRev: number | null;
  currentEngineRev: number;
  reasonsBn: string[];
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export function reviewSavedRation(ration: unknown, requirement: unknown): RationReview {
  const r = obj(ration);
  const safety = obj(r.safety);
  const req = obj(requirement);
  const rev = num(r.engineRev);
  const rough = num(safety.roughagePercentDm);
  const conc = num(safety.concentratePercentDm);
  const roughMin = num(req.roughageMinPercentDm);
  const concMax = num(req.concentrateMaxPercentDm);
  const reasons: string[] = [];
  let hard = false;
  if (rough !== null && roughMin !== null && rough < roughMin - 0.5) {
    hard = true;
    reasons.push(`ঘাস-খড় মাত্র ${Math.round(rough)}% — এই গরুর জন্য কমপক্ষে ${Math.round(roughMin)}% দরকার`);
  }
  if (conc !== null && concMax !== null && conc > concMax + 0.5) {
    hard = true;
    reasons.push(`দানাদার ${Math.round(conc)}% — সীমা ${Math.round(concMax)}% পেরিয়েছে`);
  }
  const outdated = rev === null || rev < FEED_ENGINE_REV;
  if (outdated && !hard) reasons.push('এই রেশন আগের হিসাবের নিয়মে বানানো — এখন ঘাস-খড় বেশি রেখে দানাদার কমিয়ে হিসাব হয়');
  const severity: ReviewSeverity = hard ? 'HARD' : outdated ? 'SOFT' : 'NONE';
  return { stale: severity !== 'NONE', severity, engineRev: rev, currentEngineRev: FEED_ENGINE_REV, reasonsBn: reasons };
}
