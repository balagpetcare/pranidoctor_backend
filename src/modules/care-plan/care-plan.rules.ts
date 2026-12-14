/**
 * Care plan ("করণীয়") — pure rules.
 *
 * The care plan is a READ-ONLY projection. Each engine (vaccination, deworming, feed) stays the owner of its own
 * data; this module only turns what the engines already expose to the owner into one list of dated tasks and a
 * per-engine "setup" card. No clinical number is created here.
 *
 * Safety rules (same stance as the engines):
 *  - Only owner-visible output is used: vaccination/deworming items exist for the owner only after a vet authorized
 *    the plan, so every task from those engines is `approved`.
 *  - "No tasks" is never presented as "all fine". The setup cards say when an engine is not running yet and why.
 */
import { addDays, diffDays, type DateKey } from '../vaccination/flock-age.rules.js';
import { MEAL_DRAFT, MEAL_KEYS } from '../feed-formulation/core/meals.js';
import { ROUGHAGE_CLASSES } from '../feed-formulation/core/types.js';

/** Product setting (owner decision 2026-11-14): re-weigh / re-photograph about every 15 days. Not a clinical value. */
export const WEIGH_INTERVAL_DAYS = 15;
/** The recurring feed task is generated for today and the next two days only (keeps the list short). */
export const FEED_TASK_DAYS = 3;

export type CareTaskKind = 'VACCINE' | 'DEWORM' | 'FEED' | 'WEIGH';
export type CareTaskState = 'OVERDUE' | 'DUE' | 'UPCOMING' | 'DONE';
export type CareAction = 'OPEN_VACCINE_PLAN' | 'OPEN_DEWORM_PLAN' | 'OPEN_DEWORM_DOSE' | 'OPEN_FEED_PLAN' | 'OPEN_MEASURE';

export interface CareTask {
  /** Stable id: `<KIND>:<source id>[:<date>]`. */
  id: string;
  kind: CareTaskKind;
  titleBn: string;
  detailBn: string | null;
  /** Extra "check the label" reminders (pregnancy / milk withdrawal) from the engine. */
  noteBn: string[];
  dueKey: DateKey;
  windowEndKey: DateKey | null;
  state: CareTaskState;
  /** True when a vet authorized the plan this task comes from. */
  approved: boolean;
  action: CareAction;
  /** Deworming: the medicine suggested for this dose (first eligible brand), e.g. "Almex Vet — Square". Set by the service, never by the rules. */
  productHintBn?: string;
  /** Deworming: the one-line card — medicine, amount for this animal's weight, how to give it. Set by the service. */
  doseCard?: { nameEn: string; companyBn: string | null; amountBn: string | null; weightKg: number | null; routeBn: string };
  /** Vaccine tasks: the vet-chosen vaccine, or the available brands (brand first, generic below). Set by the service. */
  vaccineProducts?: { chosen: boolean; items: { brandBn: string; genericBn: string; companyBn: string | null; imageUrl: string | null }[] };
  /** Feed tasks: the day's ration split by sitting (name on the left, amount on the right in the app). */
  feedMeals?: FeedMealView[];
  /** Feed tasks: whole-day amount per item (kg), so the app can show "সারাদিনের মোট". */
  feedDay?: { nameBn: string; kg: number }[];
  /** Changeover days: the full ration that starts once the changeover ends, so the farmer sees the real target. */
  feedTarget?: { fromDay: number; startKey: string; lines: { nameBn: string; kg: number }[]; meals: FeedMealView[] };
}

/** One sitting for the farmer: a time window and the items with their amounts. */
export interface FeedMealView {
  key: string;
  labelBn: string;
  fromBn: string;
  toBn: string;
  items: { nameBn: string; kg: number; kgBn: string }[];
}

export type CareBucketKey = 'OVERDUE' | 'TODAY' | 'TOMORROW' | 'DAY_AFTER' | 'THIS_WEEK' | 'THIS_MONTH' | 'NEXT_3_MONTHS';
export const BUCKET_ORDER: readonly CareBucketKey[] = ['OVERDUE', 'TODAY', 'TOMORROW', 'DAY_AFTER', 'THIS_WEEK', 'THIS_MONTH', 'NEXT_3_MONTHS'];

export interface CareBucket {
  key: CareBucketKey;
  tasks: CareTask[];
}

// ── Bengali number text ──────────────────────────────────────────────────────

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
export const toBn = (value: number | string): string => String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);

/** 2 → "২", 2.5 → "২.৫", 2.04 → "২" (one decimal, trailing zero dropped). */
export function formatKgBn(kg: number): string {
  const r = Math.round(kg * 10) / 10;
  return toBn(Number.isInteger(r) ? String(r) : r.toFixed(1));
}

// ── Engine item → task ───────────────────────────────────────────────────────

export interface VaccineItemInput {
  id: string;
  diseaseNameBn: string;
  doseNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  state: CareTaskState;
  instructionsBn: string | null;
  vaccineProducts?: CareTask['vaccineProducts'];
  /** False for a system-released plan no vet has authorized. Default true. */
  approved?: boolean;
}

export function vaccineTask(i: VaccineItemInput): CareTask {
  return {
    id: `VACCINE:${i.id}`,
    kind: 'VACCINE',
    titleBn: i.doseNo ? `${i.diseaseNameBn} টিকা — ডোজ ${toBn(i.doseNo)}` : `${i.diseaseNameBn} টিকা`,
    detailBn: i.instructionsBn,
    noteBn: [],
    dueKey: i.plannedOnKey,
    windowEndKey: i.windowEndKey,
    state: i.state,
    approved: i.approved ?? true,
    action: 'OPEN_VACCINE_PLAN',
    ...(i.vaccineProducts && i.vaccineProducts.items.length > 0 ? { vaccineProducts: i.vaccineProducts } : {}),
  };
}

export interface DewormItemInput {
  id: string;
  targetNameBn: string;
  treatmentNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  state: CareTaskState;
  instructionsBn: string | null;
  needsWeight: boolean;
  labelChecksBn: string[];
  /** False when the item comes from the system's draft that no vet has authorized yet. Default true. */
  approved?: boolean;
}

export function dewormTask(i: DewormItemInput): CareTask {
  return {
    id: `DEWORM:${i.id}`,
    kind: 'DEWORM',
    titleBn: i.treatmentNo && i.treatmentNo > 1 ? `কৃমির ওষুধ খাওয়ান (${toBn(i.treatmentNo)}ম বার)` : 'কৃমির ওষুধ খাওয়ান',
    detailBn: i.needsWeight ? 'ওষুধের মাত্রা ঠিক করতে আগে ওজন নিন।' : i.instructionsBn,
    noteBn: i.labelChecksBn,
    dueKey: i.plannedOnKey,
    windowEndKey: i.windowEndKey,
    state: i.state,
    approved: i.approved ?? true,
    action: i.needsWeight ? 'OPEN_MEASURE' : 'OPEN_DEWORM_DOSE',
  };
}

// ── Feed (recurring daily task from the active ration plan) ──────────────────

export interface ActiveFeedPlanInput {
  id: string;
  costBdtPerDay: number;
  /** `FormulationResult` JSON as stored on the plan; read defensively. */
  ration: unknown;
  /** Day the plan became active; with `ration.previous` it drives the gradual changeover. */
  validFromKey?: DateKey | null;
}

export const CHANGEOVER_DAYS = 7;

interface QtyLine { code?: string; klass?: string; nameBn: string; asFedKg: number }

function readLines(v: unknown): QtyLine[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((l) => l as { code?: unknown; klass?: unknown; nameBn?: unknown; asFedKg?: unknown })
    .filter((l) => typeof l.nameBn === 'string' && typeof l.asFedKg === 'number' && l.asFedKg > 0)
    .map((l) => ({
      ...(typeof l.code === 'string' ? { code: l.code } : {}),
      ...(typeof l.klass === 'string' ? { klass: l.klass } : {}),
      nameBn: l.nameBn as string,
      asFedKg: l.asFedKg as number,
    }));
}

/** A feed the animal already eats at about the same amount (within this share) needs no step-up. */
export const SAME_AMOUNT_TOLERANCE = 0.1;

function keyOfLine(l: QtyLine): string { return l.code ?? l.nameBn; }

/** True when the new line is a feed the animal already gets at (about) the same daily amount. */
function isSameAsBefore(prev: QtyLine | undefined, next: QtyLine): boolean {
  if (!prev || prev.asFedKg <= 0) return false;
  return Math.abs(next.asFedKg - prev.asFedKg) / prev.asFedKg <= SAME_AMOUNT_TOLERANCE;
}

/**
 * Does moving from `oldLines` to `newLines` need a gradual changeover at all? Only a NEW feed, a clearly bigger or
 * smaller amount, or a dropped feed does. When every feed is what the animal already eats (same amount), the new ration
 * starts in full on day 1.
 */
export function changeoverNeeded(oldLines: QtyLine[], newLines: QtyLine[]): boolean {
  const prev = new Map(oldLines.map((l) => [keyOfLine(l), l]));
  const next = new Set(newLines.map(keyOfLine));
  if (oldLines.some((l) => !next.has(keyOfLine(l)))) return true;
  return newLines.some((l) => !isSameAsBefore(prev.get(keyOfLine(l)), l));
}

/**
 * Does the stored ration still need the gradual changeover? A first ration steps the concentrate up; a later one steps only
 * what is new or clearly different from the ration before it (see changeoverNeeded).
 */
export function rationNeedsChangeover(ration: unknown): boolean {
  const r = ration as { lines?: unknown; previous?: { lines?: unknown } } | null;
  const next = readLines(r?.lines);
  if (next.length === 0) return false;
  const prev = readLines(r?.previous?.lines);
  if (prev.length === 0) {
    const isRough = (l: QtyLine): boolean => l.klass !== undefined && (ROUGHAGE_CLASSES as readonly string[]).includes(l.klass);
    return next.some(isRough) && next.some((l) => l.klass !== undefined && !isRough(l));
  }
  return changeoverNeeded(prev, next);
}

/**
 * Daily quantities for changeover day `dayIndex` (0-based): new share = (dayIndex+1)/CHANGEOVER_DAYS, the rest is the
 * old ration. A feed the animal already eats at the same amount is NOT stepped - it stays at the new amount from day 1.
 */
export function blendRations(oldLines: QtyLine[], newLines: QtyLine[], dayIndex: number): QtyLine[] {
  const f = Math.min(1, (dayIndex + 1) / CHANGEOVER_DAYS);
  const prev = new Map(oldLines.map((l) => [keyOfLine(l), l]));
  const map = new Map<string, QtyLine>();
  for (const l of oldLines) map.set(keyOfLine(l), { ...l, asFedKg: l.asFedKg * (1 - f) });
  for (const l of newLines) {
    const k = keyOfLine(l);
    if (isSameAsBefore(prev.get(k), l)) { map.set(k, { ...l }); continue; }
    const cur = map.get(k);
    if (cur) cur.asFedKg += l.asFedKg * f;
    else map.set(k, { ...l, asFedKg: l.asFedKg * f });
  }
  return [...map.values()].filter((l) => l.asFedKg > 0.005);
}

/** "06:00" -> "৬:০০", "14:00" -> "২:০০" (12-hour clock, as farmers read it). */
export function time12Bn(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return toBn(hhmm);
  const h24 = Number(m[1]);
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${toBn(h)}:${toBn(m[2] ?? '00')}`;
}

/**
 * Splits a whole day's quantities into the morning / noon / evening sittings with the same draft shares the ration
 * page uses (green: 40/20/40, straw: 30/30/40, concentrate: even). A line without a known class is split evenly.
 * Roughage is listed before concentrate. Only re-arranges the given amounts - no new nutrient numbers.
 */
export function splitDayIntoMeals(lines: QtyLine[]): FeedMealView[] {
  return MEAL_KEYS.map((key) => {
    const w = MEAL_DRAFT.windows[key];
    const rows = lines
      .map((l) => {
        const k = l.klass;
        const isRough = k !== undefined && (ROUGHAGE_CLASSES as readonly string[]).includes(k);
        const share = k === undefined ? 1 / 3 : !isRough ? MEAL_DRAFT.concentrateShare[key] : k === 'DRY_ROUGHAGE' ? MEAL_DRAFT.dryShare[key] : MEAL_DRAFT.greenShare[key];
        return { nameBn: l.nameBn, kg: l.asFedKg * share, isRough };
      })
      .filter((r) => r.kg >= 0.05)
      .sort((a, b) => Number(b.isRough) - Number(a.isRough));
    return {
      key,
      labelBn: w.labelBn,
      fromBn: toBn(w.from),
      toBn: toBn(w.to),
      items: rows.map((r) => ({ nameBn: r.nameBn, kg: Math.round(r.kg * 1000) / 1000, kgBn: formatKgBn(r.kg) })),
    };
  }).filter((m) => m.items.length > 0);
}

/** "ঘাস ৫ কেজি · ভুসি ২ কেজি" from the stored ration lines; null when the ration has no usable lines. */
export function rationSummaryBn(ration: unknown): string | null {
  const lines = (ration as { lines?: unknown } | null)?.lines;
  if (!Array.isArray(lines)) return null;
  const parts: string[] = [];
  for (const l of lines) {
    const row = l as { nameBn?: unknown; asFedKg?: unknown };
    if (typeof row.nameBn !== 'string' || typeof row.asFedKg !== 'number' || !(row.asFedKg > 0)) continue;
    parts.push(`${row.nameBn} ${formatKgBn(row.asFedKg)} কেজি`);
  }
  return parts.length ? parts.join(' · ') : null;
}

interface StoredMeal {
  key: string;
  labelBn: string;
  from: string;
  to: string;
  items: { nameBn: string; asFedKg: number }[];
  tipsBn: string[];
}

const MEAL_OF_BN: Record<string, string> = { MORNING: 'সকালের', NOON: 'দুপুরের', EVENING: 'সন্ধ্যার' };

/** The morning / noon / evening split stored with the plan (newer plans only); [] when absent or malformed. */
export function storedMeals(ration: unknown): StoredMeal[] {
  const meals = (ration as { meals?: { meals?: unknown } | null } | null)?.meals?.meals;
  if (!Array.isArray(meals)) return [];
  const out: StoredMeal[] = [];
  for (const m of meals) {
    const row = m as { key?: unknown; labelBn?: unknown; from?: unknown; to?: unknown; items?: unknown; tipsBn?: unknown };
    if (typeof row.key !== 'string' || typeof row.labelBn !== 'string' || typeof row.from !== 'string' || typeof row.to !== 'string' || !Array.isArray(row.items)) continue;
    const items = row.items
      .map((i) => i as { nameBn?: unknown; asFedKg?: unknown })
      .filter((i): i is { nameBn: string; asFedKg: number } => typeof i.nameBn === 'string' && typeof i.asFedKg === 'number' && i.asFedKg > 0);
    if (items.length === 0) continue;
    const tips = Array.isArray(row.tipsBn) ? row.tipsBn.filter((t): t is string => typeof t === 'string') : [];
    out.push({ key: row.key, labelBn: row.labelBn, from: row.from, to: row.to, items, tipsBn: tips });
  }
  return out;
}

export function feedTasks(plan: ActiveFeedPlanInput, today: DateKey, days: number = FEED_TASK_DAYS): CareTask[] {
  let prevLines = readLines((plan.ration as { previous?: { lines?: unknown } } | null)?.previous?.lines);
  const newLines = readLines((plan.ration as { lines?: unknown } | null)?.lines);
  // First ration of an animal (nothing before it): roughage is full from day 1 and the concentrate steps up over the
  // first CHANGEOVER_DAYS days, so a big grain load does not hit an empty rumen all at once (acidosis / bloat).
  let firstStart = false;
  if (plan.validFromKey && prevLines.length === 0 && newLines.length > 0) {
    const isRough = (l: QtyLine): boolean => l.klass !== undefined && (ROUGHAGE_CLASSES as readonly string[]).includes(l.klass);
    const rough = newLines.filter(isRough);
    if (rough.length > 0 && newLines.some((l) => l.klass !== undefined && !isRough(l))) {
      prevLines = rough;
      firstStart = true;
    }
  }
  if (plan.validFromKey && prevLines.length > 0 && newLines.length > 0 && changeoverNeeded(prevLines, newLines)) {
    // Gradual changeover: old -> new over CHANGEOVER_DAYS (a sudden switch can cause acidosis / bloat).
    const out: CareTask[] = [];
    let anyChangeover = false;
    for (let n = 0; n < days; n += 1) {
      const key = addDays(today, n);
      if (!key) continue;
      const idx = diffDays(plan.validFromKey, key);
      if (idx === null || idx < 0 || idx >= CHANGEOVER_DAYS) continue;
      anyChangeover = true;
      const share = Math.round(((idx + 1) / CHANGEOVER_DAYS) * 100);
      const blended = blendRations(prevLines, newLines, idx);
      out.push({
        id: `FEED:${plan.id}:${key}:CHANGEOVER`,
        kind: 'FEED',
        titleBn: firstStart ? `রেশনের ${toBn(idx + 1)}ম দিন — দানাদার ধাপে ধাপে বাড়ছে` : `রেশন বদলের ${toBn(idx + 1)}য় দিন (${toBn(CHANGEOVER_DAYS)} দিনের মধ্যে)`,
        detailBn: firstStart ? `দানাদার পুরো মাত্রার ${toBn(share)}% — ৩ বেলায় ভাগ করে দিন, ঘাস-খড় পুরোটা দিন` : `নতুন ${toBn(share)}% + পুরোনো ${toBn(100 - share)}% — ৩ বেলায় ভাগ করে দিন`,
        feedMeals: splitDayIntoMeals(blended),
        feedDay: blended.map((l) => ({ nameBn: l.nameBn, kg: Math.round(l.asFedKg * 1000) / 1000 })),
        feedTarget: {
          fromDay: CHANGEOVER_DAYS + 1,
          startKey: addDays(plan.validFromKey, CHANGEOVER_DAYS) ?? key,
          lines: newLines.map((l) => ({ nameBn: l.nameBn, kg: Math.round(l.asFedKg * 1000) / 1000 })),
          meals: splitDayIntoMeals(newLines),
        },
        noteBn: [firstStart ? 'প্রথম ৭ দিনে হঠাৎ বেশি দানাদার দিলে পেট ফুলে যেতে পারে — তাই অল্প থেকে শুরু' : 'হঠাৎ খাবার বদলালে অ্যাসিডোসিস ও পেট ফাঁপার ঝুঁকি থাকে'],
        dueKey: key,
        windowEndKey: null,
        state: n === 0 ? 'DUE' : 'UPCOMING',
        approved: false,
        action: 'OPEN_FEED_PLAN',
      });
    }
    if (anyChangeover) {
      // days after the changeover window fall through to the normal tasks below
      const lastKey = addDays(today, days - 1);
      const lastIdx = lastKey ? diffDays(plan.validFromKey, lastKey) : null;
      if (lastIdx === null || lastIdx < CHANGEOVER_DAYS) return out;
      const normal = feedTasks({ id: plan.id, costBdtPerDay: plan.costBdtPerDay, ration: { ...(plan.ration as object), previous: undefined } }, today, days);
      const have = new Set(out.map((t) => t.dueKey));
      return [...out, ...normal.filter((t) => !have.has(t.dueKey))];
    }
  }
  const meals = storedMeals(plan.ration);
  if (meals.length > 0) {
    const mealTasks: CareTask[] = [];
    for (let n = 0; n < days; n += 1) {
      const key = addDays(today, n);
      if (!key) continue;
      for (const m of meals) {
        const when = `${time12Bn(m.from)}–${time12Bn(m.to)}`;
        mealTasks.push({
          id: `FEED:${plan.id}:${key}:${m.key}`,
          kind: 'FEED',
          titleBn: `${MEAL_OF_BN[m.key] ?? m.labelBn} খাবার (${when})`,
          detailBn: [m.items.map((i) => `${i.nameBn} ${formatKgBn(i.asFedKg)} কেজি`).join(' · '), m.tipsBn[0]].filter(Boolean).join(' — '),
          feedMeals: [{ key: m.key, labelBn: m.labelBn, fromBn: toBn(m.from), toBn: toBn(m.to), items: m.items.map((i) => ({ nameBn: i.nameBn, kg: Math.round(i.asFedKg * 1000) / 1000, kgBn: formatKgBn(i.asFedKg) })) }],
          feedDay: newLines.map((l) => ({ nameBn: l.nameBn, kg: Math.round(l.asFedKg * 1000) / 1000 })),
          noteBn: [],
          dueKey: key,
          windowEndKey: null,
          state: n === 0 ? 'DUE' : 'UPCOMING',
          approved: false,
          action: 'OPEN_FEED_PLAN',
        });
      }
    }
    return mealTasks;
  }
  const summary = rationSummaryBn(plan.ration);
  const cost = Number.isFinite(plan.costBdtPerDay) ? `দৈনিক খরচ প্রায় ৳${toBn(Math.round(plan.costBdtPerDay))}` : null;
  const out: CareTask[] = [];
  for (let n = 0; n < days; n += 1) {
    const key = addDays(today, n);
    if (!key) continue;
    out.push({
      id: `FEED:${plan.id}:${key}`,
      kind: 'FEED',
      titleBn: n === 0 ? 'আজকের খাবার' : 'দৈনিক খাবার',
      detailBn: [summary, cost].filter(Boolean).join(' — ') || null,
      noteBn: [],
      dueKey: key,
      windowEndKey: null,
      state: n === 0 ? 'DUE' : 'UPCOMING',
      approved: false,
      action: 'OPEN_FEED_PLAN',
    });
  }
  return out;
}

// ── Weighing / photo refresh ─────────────────────────────────────────────────

/** `lastMeasuredKey` = day of the latest weight/size record (any source); null = never measured. */
export function weighTask(animalId: string, lastMeasuredKey: DateKey | null, today: DateKey, intervalDays: number = WEIGH_INTERVAL_DAYS): CareTask {
  if (!lastMeasuredKey) {
    return {
      id: `WEIGH:${animalId}:first`,
      kind: 'WEIGH',
      titleBn: 'প্রথম ওজন বা ফিতার মাপ নিন',
      detailBn: 'ওজন জানলে খাবার ও ওষুধের হিসাব সঠিক হয়।',
      noteBn: [],
      dueKey: today,
      windowEndKey: null,
      state: 'DUE',
      approved: false,
      action: 'OPEN_MEASURE',
    };
  }
  const next = addDays(lastMeasuredKey, intervalDays) ?? today;
  const d = diffDays(today, next) ?? 0;
  return {
    id: `WEIGH:${animalId}:${next}`,
    kind: 'WEIGH',
    titleBn: 'ওজন ও ছবি হালনাগাদ করুন',
    detailBn: 'ফিতা দিয়ে মাপ নিন এবং নতুন ছবি তুলুন।',
    noteBn: [],
    dueKey: next,
    windowEndKey: null,
    state: d < 0 ? 'OVERDUE' : d === 0 ? 'DUE' : 'UPCOMING',
    approved: false,
    action: 'OPEN_MEASURE',
  };
}

// ── Day buckets ──────────────────────────────────────────────────────────────

export function bucketOf(task: Pick<CareTask, 'dueKey' | 'state'>, today: DateKey): CareBucketKey | null {
  if (task.state === 'DONE') return null;
  const d = diffDays(today, task.dueKey);
  if (d === null) return null;
  if (task.state === 'OVERDUE' || d < 0) return 'OVERDUE';
  if (d === 0) return 'TODAY';
  if (d === 1) return 'TOMORROW';
  if (d === 2) return 'DAY_AFTER';
  if (d <= 7) return 'THIS_WEEK';
  if (d <= 30) return 'THIS_MONTH';
  if (d <= 90) return 'NEXT_3_MONTHS';
  return null;
}

const KIND_ORDER: Record<CareTaskKind, number> = { VACCINE: 0, DEWORM: 1, WEIGH: 2, FEED: 3 };

/** Start of a feed sitting in minutes after midnight, so a day's sittings list সকাল → দুপুর → সন্ধ্যা (0 for non-sitting tasks). */
function sittingStartMin(t: CareTask): number {
  const from = t.feedMeals?.length === 1 ? t.feedMeals[0]?.fromBn : undefined;
  if (!from) return 0;
  const ascii = from.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
  const m = /^(\d{1,2}):(\d{2})$/.exec(ascii.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** Non-empty buckets in fixed order; inside a bucket: earliest first, then health tasks before routine ones. */
export function buildBuckets(tasks: readonly CareTask[], today: DateKey): CareBucket[] {
  const map = new Map<CareBucketKey, CareTask[]>();
  for (const t of tasks) {
    const key = bucketOf(t, today);
    if (!key) continue;
    const list = map.get(key) ?? [];
    list.push(t);
    map.set(key, list);
  }
  const out: CareBucket[] = [];
  for (const key of BUCKET_ORDER) {
    const list = map.get(key);
    if (!list?.length) continue;
    list.sort((a, b) => a.dueKey.localeCompare(b.dueKey) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || sittingStartMin(a) - sittingStartMin(b) || a.id.localeCompare(b.id));
    out.push({ key, tasks: list });
  }
  return out;
}

// ── Engine setup cards ───────────────────────────────────────────────────────

export type SetupEngine = 'VACCINE' | 'DEWORM' | 'FEED';
/**
 * NEEDS_ANSWERS — the owner must answer something first.
 * WAITING_VET   — all answers given; a vet has not authorized a plan yet (nothing is shown as a task).
 * NOT_STARTED   — nothing missing, owner can start the engine now (feed).
 * ACTIVE        — running; tasks come from it.
 * UNAVAILABLE   — cannot run yet for a reason outside the owner's hands (no approved data / unsupported).
 */
export type SetupStatus = 'NEEDS_ANSWERS' | 'WAITING_VET' | 'NOT_STARTED' | 'ACTIVE' | 'UNAVAILABLE';

/** Machine-readable reasons, so the app never has to match Bengali text. */
export type SetupMissing = 'GROUP' | 'HISTORY' | 'LACTATION' | 'WEIGHT';

export interface EngineSetupCard {
  engine: SetupEngine;
  status: SetupStatus;
  titleBn: string;
  /** Short Bengali names of what is still missing (only for NEEDS_ANSWERS). */
  missingBn: string[];
  /** Same items as `missingBn`, as codes. */
  missing: SetupMissing[];
  hintBn: string;
}

export interface OwnerPlanFlags {
  available: boolean;
  reviewPending: boolean;
  needsHistoryAnswer: boolean;
  needsGroupSelection: boolean;
  needsLactationAnswer: boolean;
  /** Items shown come from a vet-authorized plan. Default true; false = the system's draft. */
  vetApproved?: boolean;
}

const ENGINE_TITLE: Record<SetupEngine, string> = { VACCINE: 'টিকা পরিকল্পনা', DEWORM: 'কৃমিনাশক পরিকল্পনা', FEED: 'খাবারের পরিকল্পনা' };

export function planEngineSetup(engine: 'VACCINE' | 'DEWORM', flags: OwnerPlanFlags): EngineSetupCard {
  const missingBn: string[] = [];
  const missing: SetupMissing[] = [];
  if (flags.needsGroupSelection) {
    missingBn.push('গরুর ধরন (দুগ্ধ/মাংস)');
    missing.push('GROUP');
  }
  if (flags.needsHistoryAnswer) {
    missingBn.push(engine === 'VACCINE' ? 'আগের টিকার তথ্য' : 'আগের কৃমিনাশকের তথ্য');
    missing.push('HISTORY');
  }
  if (flags.needsLactationAnswer) {
    missingBn.push('এখন দুধ দিচ্ছে কি না');
    missing.push('LACTATION');
  }
  const titleBn = ENGINE_TITLE[engine];
  if (missingBn.length > 0) {
    return { engine, status: 'NEEDS_ANSWERS', titleBn, missingBn, missing, hintBn: 'কয়েকটি প্রশ্নের উত্তর দিলে পরিকল্পনা চালু হবে।' };
  }
  if (flags.available) {
    const approved = flags.vetApproved ?? true;
    return { engine, status: 'ACTIVE', titleBn, missingBn: [], missing: [], hintBn: approved ? 'ডাক্তার-অনুমোদিত পরিকল্পনা চালু আছে।' : 'সাধারণ নির্দেশিকা চালু আছে — ডাক্তার এখনো অনুমোদন করেননি।' };
  }
  return {
    engine,
    status: 'WAITING_VET',
    titleBn,
    missingBn: [],
    missing: [],
    hintBn: flags.reviewPending ? 'ডাক্তার পরিকল্পনা দেখছেন; অনুমোদনের পর এখানে কাজ আসবে।' : engine === 'VACCINE' ? 'এই প্রাণীর টিকার সূচি এখনো তৈরি হয়নি।' : 'ডাক্তার আপনার গরুর পরিকল্পনা অনুমোদন করলে এখানে কাজ আসবে।',
  };
}

export interface FeedSetupInput {
  hasActivePlan: boolean;
  hasWeight: boolean;
  /** An approved nutrient-requirement set exists (otherwise the feed engine cannot produce any ration). */
  requirementSetActive: boolean;
}

export function feedEngineSetup(i: FeedSetupInput): EngineSetupCard {
  const titleBn = ENGINE_TITLE.FEED;
  if (i.hasActivePlan) return { engine: 'FEED', status: 'ACTIVE', titleBn, missingBn: [], missing: [], hintBn: 'আপনার বেছে নেওয়া খাবারের পরিকল্পনা চালু আছে।' };
  if (!i.requirementSetActive) {
    return { engine: 'FEED', status: 'UNAVAILABLE', titleBn, missingBn: [], missing: [], hintBn: 'খাবারের হিসাব এখনো ডাক্তারের অনুমোদনের অপেক্ষায় আছে।' };
  }
  if (!i.hasWeight) {
    return { engine: 'FEED', status: 'NEEDS_ANSWERS', titleBn, missingBn: ['ওজন বা ফিতার মাপ'], missing: ['WEIGHT'], hintBn: 'ওজন দিলে খাবারের পরিকল্পনা বানানো যাবে।' };
  }
  return { engine: 'FEED', status: 'NOT_STARTED', titleBn, missingBn: [], missing: [], hintBn: 'আপনার খাবারের তালিকা ও দাম দিন, সিস্টেম কম খরচের পরিকল্পনা দেবে।' };
}

/** Setup order shown on the profile: vaccination and deworming together first, then feed (owner decision 2026-11-14). */
export const SETUP_ORDER: readonly SetupEngine[] = ['VACCINE', 'DEWORM', 'FEED'];
