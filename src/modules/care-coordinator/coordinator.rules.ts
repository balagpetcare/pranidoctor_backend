/**
 * Care coordinator ("সমন্বয় ইঞ্জিন") — pure rules.
 *
 * Engines (vaccination, deworming, feed, weigh…) send PROPOSALS, never raw advice to the farmer. The coordinator
 * looks at the animal's context and the policy table and returns one DECISION per proposal:
 *   PUBLISH — show to the farmer on `publishDueKey` (may be later than proposed when the daily load cap applies)
 *   HOLD    — do not show (needs vet review, animal is sick/pregnant, vet blocked it, …) — reason codes say why
 *
 * Principles: fail-closed (health tasks are held unless every gate passes), UNKNOWN is never treated as safe for a
 * gate that needs a known value, a vet block can never be overridden, and no clinical number lives here — every
 * number is a POLICY value (data, default product settings).
 */
import { addDays, type DateKey } from '../vaccination/flock-age.rules.js';

export type ProposalEngine = 'VACCINE' | 'DEWORM' | 'FEED' | 'WEIGH';
/** RISK_FREE tasks never touch the animal's body medically (weigh, photo, feed routine, hygiene). */
export type ProposalCategory = 'RISK_FREE' | 'HEALTH';

export interface Proposal {
  id: string;
  engine: ProposalEngine;
  category: ProposalCategory;
  dueKey: DateKey;
  windowEndKey: DateKey | null;
  /** True when a vet authorized the plan this proposal comes from. */
  vetAuthorized: boolean;
  /** A vet (or the vet engine) explicitly blocked this kind of task for this animal. Cannot be overridden. */
  vetBlocked?: boolean;
}

export interface AnimalContext {
  speciesCode: string;
  ageDays: number | null;
  sex: 'MALE' | 'FEMALE' | 'UNKNOWN';
  pregnant: boolean | null;
  lactating: boolean | null;
  healthStatus: 'UNKNOWN' | 'WELL' | 'WATCH' | 'SICK';
}

/** Policy table. Values are data: product settings or values a veterinarian fills in — not hard-coded medicine. */
export interface CoordinatorPolicy {
  /** Max HEALTH tasks shown on one day (keeps the farmer's list short). */
  maxHealthTasksPerDay: number;
  /** Tasks may be pushed this many days later at most when the cap is full; beyond that they are held. */
  maxDeferDays: number;
  /** Minimum gap between two HEALTH tasks of different engines, by "FROM>TO" key. Empty until a vet sets it. */
  minGapDays: Partial<Record<`${ProposalEngine}>${ProposalEngine}`, number>>;
  /** Animals younger than this (days) are "special state" and need vet review. null = rule off until a vet sets it. */
  specialStateMaxAgeDays: number | null;
  /** HEALTH tasks for special-state animals (pregnant / very young / sick) are held for vet review. */
  holdSpecialStates: boolean;
  /**
   * Engines whose tasks are shown even before a vet authorizes the plan (labelled "not vet-approved" in the app).
   * Product decision, not clinical: deworming and vaccination start from a system draft; the engine still
   * keeps anything risky (unknown history, conflicts, pregnancy/lactation deferrals) out of the draft.
   */
  unapprovedPublishEngines: readonly ProposalEngine[];
  /** Engines whose tasks are shown only while the latest fresh daily report says the animal is well (never guessed). */
  requireWellEngines: readonly ProposalEngine[];
  /**
   * Engines whose due/overdue tasks are shown one at a time: only the oldest is published, the rest wait their turn
   * and appear once it is done. Future-dated tasks are not affected (they are already spaced by the plan).
   */
  oneAtATimeEngines: readonly ProposalEngine[];
}

export const DEFAULT_POLICY: CoordinatorPolicy = {
  maxHealthTasksPerDay: 2,
  maxDeferDays: 14,
  minGapDays: {},
  specialStateMaxAgeDays: null,
  holdSpecialStates: true,
  unapprovedPublishEngines: ['DEWORM', 'VACCINE'],
  requireWellEngines: ['VACCINE'],
  oneAtATimeEngines: ['VACCINE'],
};

export type HoldReason =
  | 'VET_BLOCK'
  | 'NOT_VET_AUTHORIZED'
  | 'SICK_ANIMAL'
  | 'WATCH_ANIMAL'
  | 'NOT_CONFIRMED_WELL'
  | 'WAITING_TURN'
  | 'PREGNANT_ANIMAL'
  | 'YOUNG_ANIMAL'
  | 'NO_FREE_DAY'
  | 'WINDOW_EXCEEDED';

export interface Decision {
  proposalId: string;
  verdict: 'PUBLISH' | 'HOLD';
  /** Day to show the task; equals the proposal's dueKey unless deferred. null when held. */
  publishDueKey: DateKey | null;
  reasons: HoldReason[];
  /** True when the date was moved because of the daily cap / spacing rule. */
  deferred: boolean;
}

const ENGINE_PRIORITY: Record<ProposalEngine, number> = { VACCINE: 0, DEWORM: 1, FEED: 2, WEIGH: 3 };

function gateReasons(p: Proposal, ctx: AnimalContext, policy: CoordinatorPolicy): HoldReason[] {
  const reasons: HoldReason[] = [];
  if (p.vetBlocked) reasons.push('VET_BLOCK');
  if (!p.vetAuthorized && !policy.unapprovedPublishEngines.includes(p.engine)) reasons.push('NOT_VET_AUTHORIZED');
  // No fresh "well" report → not proven healthy → hold (SICK/WATCH get their own, more specific reason below).
  if (policy.requireWellEngines.includes(p.engine) && ctx.healthStatus === 'UNKNOWN') reasons.push('NOT_CONFIRMED_WELL');
  if (policy.holdSpecialStates) {
    if (ctx.healthStatus === 'SICK') reasons.push('SICK_ANIMAL');
    // Reported off-feed / unwell: no vaccination or deworming until the owner reports the animal well again.
    if (ctx.healthStatus === 'WATCH') reasons.push('WATCH_ANIMAL');
    if (ctx.pregnant === true) reasons.push('PREGNANT_ANIMAL');
    if (policy.specialStateMaxAgeDays !== null && ctx.ageDays !== null && ctx.ageDays < policy.specialStateMaxAgeDays) reasons.push('YOUNG_ANIMAL');
  }
  return reasons;
}

function gapOk(engine: ProposalEngine, day: DateKey, placed: ReadonlyArray<{ engine: ProposalEngine; day: DateKey }>, policy: CoordinatorPolicy): boolean {
  for (const q of placed) {
    if (q.engine === engine) continue;
    const gap = Math.max(policy.minGapDays[`${q.engine}>${engine}`] ?? 0, policy.minGapDays[`${engine}>${q.engine}`] ?? 0);
    if (gap <= 0) continue;
    const from = addDays(q.day, -gap + 1);
    const to = addDays(q.day, gap - 1);
    if (from === null || to === null) return false; // bad date: fail closed
    if (day >= from && day <= to) return false;
  }
  return true;
}

export function coordinate(proposals: readonly Proposal[], ctx: AnimalContext, today: DateKey, policy: CoordinatorPolicy = DEFAULT_POLICY): Decision[] {
  const out = new Map<string, Decision>();
  let health: Proposal[] = [];

  for (const p of proposals) {
    if (p.category === 'RISK_FREE') {
      out.set(p.id, { proposalId: p.id, verdict: 'PUBLISH', publishDueKey: p.dueKey, reasons: [], deferred: false });
      continue;
    }
    const reasons = gateReasons(p, ctx, policy);
    if (reasons.length > 0) out.set(p.id, { proposalId: p.id, verdict: 'HOLD', publishDueKey: null, reasons, deferred: false });
    else health.push(p);
  }

  // One at a time: of the due/overdue tasks of such an engine, only the oldest is shown now.
  const waiting = new Set<string>();
  for (const engine of policy.oneAtATimeEngines) {
    const due = health.filter((p) => p.engine === engine && p.dueKey <= today).sort((a, b) => a.dueKey.localeCompare(b.dueKey) || a.id.localeCompare(b.id));
    for (const p of due.slice(1)) {
      out.set(p.id, { proposalId: p.id, verdict: 'HOLD', publishDueKey: null, reasons: ['WAITING_TURN'], deferred: false });
      waiting.add(p.id);
    }
  }
  health = health.filter((p) => !waiting.has(p.id));

  // Overdue tasks are shown as they are (never pushed later) and keep their place; they do not use up today's cap.
  const placed: Array<{ engine: ProposalEngine; day: DateKey }> = [];
  const perDay = new Map<DateKey, number>();
  const overdue = health.filter((p) => p.dueKey < today);
  for (const p of overdue) {
    out.set(p.id, { proposalId: p.id, verdict: 'PUBLISH', publishDueKey: p.dueKey, reasons: [], deferred: false });
    placed.push({ engine: p.engine, day: p.dueKey });
  }

  const rest = health
    .filter((p) => p.dueKey >= today)
    .sort((a, b) => (a.dueKey === b.dueKey ? ENGINE_PRIORITY[a.engine] - ENGINE_PRIORITY[b.engine] || a.id.localeCompare(b.id) : a.dueKey.localeCompare(b.dueKey)));

  for (const p of rest) {
    let chosen: DateKey | null = null;
    for (let shift = 0; shift <= policy.maxDeferDays; shift++) {
      const day = addDays(p.dueKey, shift);
      if (day === null) break;
      if (p.windowEndKey && day > p.windowEndKey) break;
      if ((perDay.get(day) ?? 0) >= policy.maxHealthTasksPerDay) continue;
      if (!gapOk(p.engine, day, placed, policy)) continue;
      chosen = day;
      break;
    }
    if (chosen === null) {
      const windowCut = p.windowEndKey !== null;
      out.set(p.id, { proposalId: p.id, verdict: 'HOLD', publishDueKey: null, reasons: [windowCut ? 'WINDOW_EXCEEDED' : 'NO_FREE_DAY'], deferred: false });
      continue;
    }
    perDay.set(chosen, (perDay.get(chosen) ?? 0) + 1);
    placed.push({ engine: p.engine, day: chosen });
    out.set(p.id, { proposalId: p.id, verdict: 'PUBLISH', publishDueKey: chosen, reasons: [], deferred: chosen !== p.dueKey });
  }

  return proposals.map((p) => out.get(p.id) as Decision);
}
