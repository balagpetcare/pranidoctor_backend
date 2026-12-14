/**
 * "Milk calf" (দুধের বাছুর): a calf that still lives on milk + starter and is NOT fed from the group's dry-feed mix.
 * Pure rules, no DB. The milk / starter amounts themselves come from core/preweaning.ts (computePreWeaning).
 *
 * Why a separate rule: the requirement tables (ICAR) assume milk for young calves. A dry-feed ration cannot meet them — in tests the
 * protein need of a 40 kg calf is 41 % of the dry matter and of a 60 kg calf 29 %, while the best feeds give ~32 %; from ~80 kg it
 * is solvable. The engine itself says "calves under 3 months depend on milk and starter".
 *
 * Weaning facts used (collected 2026-12; the vet confirms — the numbers are DRAFT, the active requirement set stays the owner's):
 *  - wean by starter intake, not by age alone: ≥1 kg/day of a >22 % protein starter for 3 days in a row (AHDB); some programmes 1.4 kg (USDA);
 *  - usual age 6–10 weeks (Teagasc), minimum 6 weeks; Indian crossbred trials fed milk up to 13 weeks at lower cost per kg gain;
 *  - taper the milk over 7–14 days; give clean water from day 3; keep the calf in the same pen a week after weaning.
 * The engine's own defaults (earliest day 56, usual day 70, starter threshold 0.6 kg) sit inside that range, except the starter
 * threshold, which is below the 1 kg the sources use — flagged for the vet in the project doc, not changed here.
 */

/** A calf younger than this (months) is a milk calf. */
export const MILK_CALF_UNDER_MONTHS = 3;
/** A calf lighter than this (kg) is a milk calf whatever its age (dry feed alone cannot meet its protein / energy need). */
export const MILK_CALF_UNDER_KG = 75;
/** Weight guess when none is recorded: crossbred birth weight + usual gain on milk + starter. DRAFT, always shown as an estimate. */
export const CALF_BIRTH_WEIGHT_KG = 25;
export const CALF_GAIN_KG_PER_DAY = 0.4;
const DAYS_PER_MONTH = 30.4375;

export interface MilkCalfFacts {
  /** null = date of birth not known */
  ageDays: number | null;
  /** null = no weight recorded */
  weightKg: number | null;
}

export function ageDaysFromBirth(dateOfBirth: Date | null | undefined, now: Date = new Date()): number | null {
  if (!dateOfBirth) return null;
  const d = Math.floor((now.getTime() - dateOfBirth.getTime()) / 86_400_000);
  return Number.isFinite(d) ? Math.max(0, d) : null;
}

/** true when the calf belongs in the milk-calf section. Unknown age AND unknown weight → false (it stays where it was; the weight gate asks for a weight). */
export function isMilkCalf(f: MilkCalfFacts): boolean {
  if (f.ageDays !== null && Math.floor(f.ageDays / DAYS_PER_MONTH) < MILK_CALF_UNDER_MONTHS) return true;
  if (f.weightKg !== null && f.weightKg > 0 && f.weightKg < MILK_CALF_UNDER_KG) return true;
  return false;
}

/** Estimated body weight from age (kg), bounded to what the milk plan accepts (10–150). */
export function estimateCalfWeightKg(ageDays: number): number {
  const w = CALF_BIRTH_WEIGHT_KG + CALF_GAIN_KG_PER_DAY * Math.max(0, ageDays);
  return Math.min(150, Math.max(10, Math.round(w * 10) / 10));
}
