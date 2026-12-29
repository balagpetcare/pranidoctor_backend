/**
 * Deworming drug-class rotation (pure, no I/O).
 *
 * An admin authors one ordered cycle of drug classes per (target, species family) — e.g.
 * Benzimidazole -> Macrocyclic lactone -> Levamisole -> (back to Benzimidazole). Each time a dose
 * is recorded for an animal, the engine looks at that animal's own dosing history and works out
 * which step comes next, wrapping back to step 1 after the last step. If the animal's last
 * recorded class is not part of this plan (no history yet, or the plan changed since), rotation
 * starts fresh at step 1.
 *
 * This module only picks the next CLASS. Whether a safe, verified, in-stock product actually
 * exists in that class for this animal (pregnant / lactating / calf, etc.) is decided elsewhere
 * (the existing sponsor + repro-safety eligibility checks) — the caller walks the cycle one class
 * at a time and skips a class with no eligible product, per the deworm rotation plan documentation.
 */
import type { DateKey } from '../vaccination/flock-age.rules.js';

export interface RotationHistoryEvent {
  administeredOnKey: DateKey;
  drugClass: string | null;
}

export interface RotationStep {
  stepNo: number;
  drugClass: string;
}

/**
 * Works out the next step in the cycle for this animal.
 * - No steps authored -> null (caller falls back to the current, non-rotated behaviour).
 * - No history, or the most recent dose's class is not part of this plan -> step 1.
 * - Otherwise -> the step right after the most recently matched one, wrapping to step 1 after the last step.
 */
export function nextRotationStep(history: RotationHistoryEvent[], steps: RotationStep[]): RotationStep | null {
  if (steps.length === 0) return null;
  const ordered = [...steps].sort((a, b) => a.stepNo - b.stepNo);
  // `ordered` is non-empty (checked above), so index 0 always exists.
  const first = ordered[0]!;

  const dated = history
    .filter((h) => h.drugClass !== null)
    .sort((a, b) => (a.administeredOnKey < b.administeredOnKey ? -1 : a.administeredOnKey > b.administeredOnKey ? 1 : 0));
  const lastClass = dated[dated.length - 1]?.drugClass ?? null;

  if (lastClass === null) return first;

  const lastIndex = ordered.findIndex((s) => s.drugClass === lastClass);
  if (lastIndex === -1) return first;

  const nextIndex = (lastIndex + 1) % ordered.length;
  // nextIndex is always a valid index into the (non-empty) ordered array.
  return ordered[nextIndex]!;
}

/**
 * The full cycle starting at `from`, in walk order (used by the caller to try each class in turn
 * until one has an eligible product, without looping forever).
 */
export function rotationWalkOrder(steps: RotationStep[], from: RotationStep): RotationStep[] {
  const ordered = [...steps].sort((a, b) => a.stepNo - b.stepNo);
  const startIndex = ordered.findIndex((s) => s.stepNo === from.stepNo);
  if (startIndex === -1) return ordered;
  return [...ordered.slice(startIndex), ...ordered.slice(0, startIndex)];
}
