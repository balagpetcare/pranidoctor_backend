/**
 * Use-case layer of the dedicated weight system. Storage is behind `WeightStore` so the rules run in tests without a database.
 * Every engine (feed, Qurbani, vaccine, deworming, medicine) gets the animal's weight through `requireCurrentWeight`.
 */
import {
  averageDailyGain,
  currentWeight,
  estimateFromTape,
  planRecord,
  tapeFormulaFor,
  validateTape,
  validityDaysFor,
  adjustBounds,
  type CurrentWeight,
  type GainResult,
  type PlanFailure,
  type RecordInput,
  type TapeEstimate,
  type WeightConfig,
  type WeightPoint,
  type WeightPurpose,
  type WeightSource,
} from '../core/index.js';

export interface WeightAnimal {
  id: string;
  speciesCode: string;
}

export interface LastTape {
  heartGirthCm: number;
  bodyLengthCm: number;
  measuredAt: Date;
}

export interface NewWeightRow {
  source: WeightSource;
  weightKg: number;
  heartGirthCm: number | null;
  bodyLengthCm: number | null;
  note: string | null;
  measuredAt: Date;
}

export interface WeightStore {
  getConfig(): Promise<WeightConfig>;
  /** Null when the animal is not the customer's (or does not exist / is deleted). */
  getOwnedAnimal(customerId: string, animalId: string): Promise<WeightAnimal | null>;
  getAnimal(animalId: string): Promise<WeightAnimal | null>;
  /** Confirmed weights only (TAPE / KNOWN / AI with a weight), newest first. */
  listConfirmed(animalId: string, limit: number): Promise<WeightPoint[]>;
  lastTape(animalId: string): Promise<LastTape | null>;
  create(animalId: string, row: NewWeightRow): Promise<WeightPoint>;
}

export const HISTORY_LIMIT = 120;

export interface WeightView {
  animalId: string;
  purpose: WeightPurpose;
  current:
    | { status: 'MISSING'; validDays: number }
    | { status: 'OK' | 'STALE'; validDays: number; kg: number; source: WeightSource; measuredAt: string; ageDays: number; daysLeft: number };
  gain: GainResult | null;
  /** Oldest → newest, for the chart. */
  history: Array<{ id: string; kg: number; source: WeightSource; measuredAt: string }>;
  lastTape: { heartGirthCm: number; bodyLengthCm: number; measuredAt: string } | null;
  rules: {
    tapeSupported: boolean;
    errorPercent: number;
    adjustLimitPercent: number;
    girthRangeCm: [number, number];
    lengthRangeCm: [number, number];
    knownWeightRangeKg: [number, number];
    validityDays: { fattening: number; other: number };
  };
}

function toCurrent(c: CurrentWeight): WeightView['current'] {
  if (c.status === 'MISSING') return c;
  return { status: c.status, validDays: c.validDays, kg: c.kg, source: c.source, measuredAt: c.measuredAt.toISOString(), ageDays: c.ageDays, daysLeft: c.daysLeft };
}

export type ServiceFailure = { ok: false; httpStatus: number; code: string; messageBn: string; extra?: Record<string, unknown> };
const fail = (httpStatus: number, code: string, messageBn: string, extra?: Record<string, unknown>): ServiceFailure => ({ ok: false, httpStatus, code, messageBn, ...(extra ? { extra } : {}) });
const NOT_FOUND = fail(404, 'ANIMAL_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');

export async function getWeightView(store: WeightStore, customerId: string, animalId: string, purpose: WeightPurpose, now: Date): Promise<{ ok: true; data: WeightView } | ServiceFailure> {
  const animal = await store.getOwnedAnimal(customerId, animalId);
  if (!animal) return NOT_FOUND;
  const [cfg, desc, lastTape] = await Promise.all([store.getConfig(), store.listConfirmed(animalId, HISTORY_LIMIT), store.lastTape(animalId)]);
  const asc = [...desc].reverse();
  const formula = tapeFormulaFor(animal.speciesCode, cfg);
  return {
    ok: true,
    data: {
      animalId,
      purpose,
      current: toCurrent(currentWeight(desc, now, purpose, cfg)),
      gain: averageDailyGain(desc, now, cfg),
      history: asc.map((p) => ({ id: p.id, kg: p.kg, source: p.source, measuredAt: p.measuredAt.toISOString() })),
      lastTape: lastTape ? { heartGirthCm: lastTape.heartGirthCm, bodyLengthCm: lastTape.bodyLengthCm, measuredAt: lastTape.measuredAt.toISOString() } : null,
      rules: {
        tapeSupported: formula !== null,
        errorPercent: cfg.errorPercent,
        adjustLimitPercent: cfg.adjustLimitPercent,
        girthRangeCm: formula?.girth ?? cfg.girthRangeCm,
        lengthRangeCm: formula?.length ?? cfg.lengthRangeCm,
        knownWeightRangeKg: cfg.knownWeightRangeKg,
        validityDays: cfg.validityDays,
      },
    },
  };
}

export interface TapePreview extends TapeEstimate {
  adjustMinKg: number;
  adjustMaxKg: number;
}

export async function previewTape(store: WeightStore, customerId: string, animalId: string, heartGirthCm: number, bodyLengthCm: number): Promise<{ ok: true; data: TapePreview } | ServiceFailure> {
  const animal = await store.getOwnedAnimal(customerId, animalId);
  if (!animal) return NOT_FOUND;
  const cfg = await store.getConfig();
  const f = tapeFormulaFor(animal.speciesCode, cfg);
  if (!f) return fail(422, 'TAPE_NOT_SUPPORTED', 'এই প্রাণীর জন্য ফিতার মাপ থেকে ওজন হিসাব করা যায় না। জানা ওজন দিন।');
  const problems = validateTape(heartGirthCm, bodyLengthCm, f);
  if (problems.length > 0) return fail(422, 'INVALID_INPUT', problems.join(' · '), { problems });
  const e = estimateFromTape(heartGirthCm, bodyLengthCm, f, cfg.errorPercent);
  const b = adjustBounds(e.kg, cfg);
  return { ok: true, data: { ...e, adjustMinKg: b.minKg, adjustMaxKg: b.maxKg } };
}

function failureToHttp(f: PlanFailure): ServiceFailure {
  switch (f.code) {
    case 'WEIGHT_JUMP':
      return fail(409, 'WEIGHT_JUMP', f.messageBn, { jump: f.jump });
    case 'WEIGHT_OUT_OF_BAND':
      return fail(422, 'WEIGHT_OUT_OF_BAND', f.messageBn, { minKg: f.minKg, maxKg: f.maxKg, tapeKg: f.tapeKg });
    case 'TAPE_NOT_SUPPORTED':
      return fail(422, 'TAPE_NOT_SUPPORTED', f.messageBn);
    default:
      return fail(422, 'INVALID_INPUT', f.messageBn, { problems: f.problems });
  }
}

/** Confirms a weight: tape (+ the farmer's adjustment inside the limit) or a known weight. Always adds a new row — history is never overwritten. */
export async function recordWeight(store: WeightStore, customerId: string, animalId: string, input: RecordInput, now: Date): Promise<{ ok: true; data: WeightView } | ServiceFailure> {
  const animal = await store.getOwnedAnimal(customerId, animalId);
  if (!animal) return NOT_FOUND;
  const [cfg, recent] = await Promise.all([store.getConfig(), store.listConfirmed(animalId, 1)]);
  const planned = planRecord(input, animal.speciesCode, recent[0] ?? null, now, cfg);
  if (!planned.ok) return failureToHttp(planned.failure);
  const r = planned.record;
  await store.create(animalId, {
    source: r.source,
    weightKg: r.weightKg,
    heartGirthCm: r.heartGirthCm,
    bodyLengthCm: r.bodyLengthCm,
    note: r.tapeKg !== null && r.tapeKg !== r.weightKg ? `tape-estimate:${r.tapeKg}` : null,
    measuredAt: now,
  });
  return getWeightView(store, customerId, animalId, 'GENERAL', now);
}

// ---------- the gate every other engine uses ----------

export type RequiredWeight =
  | { ok: true; kg: number; source: WeightSource; measuredAt: Date; ageDays: number; daysLeft: number; validDays: number }
  | { ok: false; code: 'WEIGHT_REQUIRED' | 'WEIGHT_STALE'; messageBn: string; animalId: string; validDays: number; lastKg: number | null; ageDays: number | null };

/** Authorisation is the caller's job (the engines already check ownership). No weight, or an old one → a clear failure, never a guess. */
export async function requireCurrentWeight(store: WeightStore, animalId: string, purpose: WeightPurpose, now: Date): Promise<RequiredWeight> {
  const [cfg, pts] = await Promise.all([store.getConfig(), store.listConfirmed(animalId, 20)]);
  const c = currentWeight(pts, now, purpose, cfg);
  if (c.status === 'MISSING') {
    return { ok: false, code: 'WEIGHT_REQUIRED', messageBn: 'আগে প্রাণীর ওজন মাপুন। ওজন ছাড়া এই হিসাব করা যায় না।', animalId, validDays: c.validDays, lastKg: null, ageDays: null };
  }
  if (c.status === 'STALE') {
    return { ok: false, code: 'WEIGHT_STALE', messageBn: `শেষ ওজন ${c.ageDays} দিন আগের (${c.kg} কেজি)। ${c.validDays} দিনের বেশি পুরনো ওজনে হিসাব হয় না, আবার মেপে নিন।`, animalId, validDays: c.validDays, lastKg: c.kg, ageDays: c.ageDays };
  }
  return { ok: true, kg: c.kg, source: c.source, measuredAt: c.measuredAt, ageDays: c.ageDays, daysLeft: c.daysLeft, validDays: validityDaysFor(purpose, cfg) };
}

export interface GatedWeight {
  kg: number;
  source: WeightSource;
  measuredAt: Date;
  ageDays: number;
  daysLeft: number;
  validDays: number;
}

/**
 * For customer-facing engines: the animal must be the customer's, and its weight must be confirmed and still valid for the purpose.
 * Failures carry an HTTP status (404 unknown animal, 409 weight needed / too old) and Bengali text the app shows as-is.
 */
export async function gateWeight(store: WeightStore, customerId: string, animalId: string, purpose: WeightPurpose, now: Date): Promise<{ ok: true; weight: GatedWeight } | ServiceFailure> {
  const animal = await store.getOwnedAnimal(customerId, animalId);
  if (!animal) return NOT_FOUND;
  const w = await requireCurrentWeight(store, animalId, purpose, now);
  if (w.ok) return { ok: true, weight: { kg: w.kg, source: w.source, measuredAt: w.measuredAt, ageDays: w.ageDays, daysLeft: w.daysLeft, validDays: w.validDays } };
  return fail(409, w.code, w.messageBn, { animalId: w.animalId, validDays: w.validDays, lastKg: w.lastKg, ageDays: w.ageDays });
}
