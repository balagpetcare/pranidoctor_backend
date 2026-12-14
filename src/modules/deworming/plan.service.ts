/**
 * Deworming plans: engine output → DRAFT plan → vet review → AUTHORIZED. Owners only ever see AUTHORIZED
 * plans. AI never writes here; the deterministic engine is the single source of dates.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { diffDays, keyFromDbDate, todayKey, type DateKey } from '../vaccination/flock-age.rules.js';
import { loadNewAnimalPolicy } from '../care-plan/new-animal.service.js';
import { loadSubject, type Actor } from '../vaccination/history.service.js';
import type { SubjectKind } from '../vaccination/subject.adapter.js';

import {
  DEWORM_BLOCKER_LABEL_BN,
  DEWORM_REASON_LABEL_BN,
  dewormAuthorizationBlockers,
  dewormPlanItemStatusFor,
  findDewormEngineItem,
  toOwnerDewormItemView,
  validateOverride,
  type OwnerDewormItemView,
  startNotInPast,
  type PlanItemStatus,
} from './deworm.plan.rules.js';
import { DEWORM_ENGINE_VERSION, runDewormEngine, type DewormEngineItem, type DewormEngineOutput } from './deworming.engine.js';
import { loadDeclaration, loadEngineEvents, loadLatestWeight, recordEvent, type DewormEventView, type RecordDewormEventInput } from './history.service.js';
import { syncDewormPlanReminders } from './reminder.service.js';
import { assertProductUsable } from './product.service.js';
import { loadDewormEngineRules } from './rule.service.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

export interface DewormPlanItemView {
  id: string;
  targetCode: string;
  targetNameBn: string;
  treatmentNo: number | null;
  plannedOnKey: DateKey;
  windowEndKey: DateKey | null;
  engineStatus: string;
  status: PlanItemStatus;
  vetNoteBn: string | null;
  overrideReason: string | null;
  productId: string | null;
  /** Brand chosen by the vet (display only). */
  productBrandNameEn: string | null;
  reasonsBn: string[];
  basedOnUnverified: boolean;
}

export interface DewormPlanView {
  id: string;
  versionNo: number;
  status: 'DRAFT' | 'AUTHORIZED' | 'SUPERSEDED' | 'CANCELLED';
  evaluatedOnKey: DateKey;
  engineVersion: string;
  vetNoteBn: string | null;
  authorizedAt: Date | null;
  /** Rules that apply but are not routine (e.g. broiler: treat on indication) — shown to the vet only. */
  notRoutineBn: string[];
  /** Subject state at planning time; the vet app needs it to ask for product suggestions. */
  subject: { groupCode: string | null; reproductiveState: string; lactationState: string };
  items: DewormPlanItemView[];
}

type PlanRow = NonNullable<Awaited<ReturnType<typeof loadPlanRow>>>;

async function loadPlanRow(planId: string) {
  return getPrisma().dewormPlan.findUnique({
    where: { id: planId },
    include: { items: { orderBy: [{ plannedOn: 'asc' }, { createdAt: 'asc' }], include: { target: { select: { code: true, nameBn: true } }, product: { select: { brandNameEn: true } } } } },
  });
}

function toPlanView(p: PlanRow): DewormPlanView {
  const snap = (p.snapshotJson ?? {}) as { engine?: DewormEngineOutput; subject?: { groupCode?: string | null; reproductiveState?: string; lactationState?: string } };
  const engineItems = snap.engine?.items ?? [];
  return {
    id: p.id,
    versionNo: p.versionNo,
    status: p.status,
    evaluatedOnKey: keyFromDbDate(p.evaluatedOn),
    engineVersion: p.engineVersion,
    vetNoteBn: p.vetNoteBn,
    authorizedAt: p.authorizedAt,
    notRoutineBn: engineItems.filter((e) => e.status === 'NOT_ROUTINE').map((e) => `${e.ruleCode}: ${DEWORM_REASON_LABEL_BN.ON_INDICATION_ONLY}`),
    subject: { groupCode: snap.subject?.groupCode ?? null, reproductiveState: snap.subject?.reproductiveState ?? 'UNKNOWN', lactationState: snap.subject?.lactationState ?? 'UNKNOWN' },
    items: p.items.map((i) => {
      const e = findDewormEngineItem(engineItems, i.ruleVersionId, i.target.code, i.treatmentNo);
      return {
        id: i.id,
        targetCode: i.target.code,
        targetNameBn: i.target.nameBn,
        treatmentNo: i.treatmentNo,
        plannedOnKey: keyFromDbDate(i.plannedOn),
        windowEndKey: i.windowEndOn ? keyFromDbDate(i.windowEndOn) : null,
        engineStatus: i.engineStatus,
        status: i.status,
        vetNoteBn: i.vetNoteBn,
        overrideReason: i.overrideReason,
        productId: i.productId,
        productBrandNameEn: i.product?.brandNameEn ?? null,
        reasonsBn: (e?.reasons ?? []).map((r) => DEWORM_REASON_LABEL_BN[r]),
        basedOnUnverified: e?.basedOnUnverified ?? false,
      };
    }),
  };
}

// ── generate ─────────────────────────────────────────────────────────────────

/** Runs the engine and stores a new DRAFT plan. Earlier unauthorized drafts are cancelled. */
export async function generatePlan(customerId: string, kind: SubjectKind, subjectId: string, actorUserId: string | null, now: Date = new Date()): Promise<FlowResult<DewormPlanView>> {
  const loaded = await loadSubject(customerId, kind, subjectId, now);
  if (!loaded.ok) return loaded;
  const { subject } = loaded.data;
  const today = todayKey(now);

  const [declaration, events, rules, weight] = await Promise.all([loadDeclaration(kind, subjectId), loadEngineEvents(kind, subjectId), loadDewormEngineRules(today), loadLatestWeight(kind, subjectId)]);
  const policy = await loadNewAnimalPolicy();
  const out = runDewormEngine({ subject, historyDeclaration: declaration, events, rules, latestWeight: weight, asOfKey: today, newAnimalWaitDays: policy.enabled ? policy.dewormWaitDays : 0 });
  if (out.blocker === 'GROUP_NOT_RESOLVED') return fail(409, 'GROUP_NOT_RESOLVED', 'আগে এই প্রাণী/ফ্লকের ধরন (গ্রুপ) নির্বাচন করুন।');
  if (out.blocker === 'SCHEDULE_UNAVAILABLE') return fail(409, 'SCHEDULE_UNAVAILABLE', 'এই প্রজাতির জন্য কৃমিনাশকের সময়সূচি এখনো চালু নয়।');

  const prisma = getPrisma();
  const targets = await prisma.dewormTarget.findMany({ where: { code: { in: [...new Set(out.items.map((i) => i.targetCode))] } }, select: { id: true, code: true } });
  const targetId = new Map(targets.map((t) => [t.code, t.id]));

  type Draft = { engine: DewormEngineItem; status: PlanItemStatus; targetId: string };
  const drafts: Draft[] = [];
  for (const e of out.items) {
    const status = dewormPlanItemStatusFor(e.status);
    const tid = targetId.get(e.targetCode);
    if (status && tid) drafts.push({ engine: e, status, targetId: tid });
  }

  const last = await prisma.dewormPlan.findFirst({ where: { subjectKind: kind, subjectId }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } });
  const plan = await prisma.$transaction(async (tx) => {
    await tx.dewormPlan.updateMany({ where: { subjectKind: kind, subjectId, status: 'DRAFT' }, data: { status: 'CANCELLED' } });
    return tx.dewormPlan.create({
      data: {
        customerId,
        subjectKind: kind,
        subjectId,
        versionNo: (last?.versionNo ?? 0) + 1,
        status: 'DRAFT',
        evaluatedOn: toDbDate(today),
        engineVersion: DEWORM_ENGINE_VERSION,
        createdByUserId: actorUserId,
        snapshotJson: {
          engine: out,
          declaration,
          weight,
          subject: { groupCode: subject.groupCode, ageDays: subject.ageDays, sex: subject.sex, reproductiveState: subject.reproductiveState, lactationState: subject.lactationState, ageSource: subject.ageSource, issues: subject.issues },
          ruleVersionIds: [...new Set(out.items.map((i) => i.ruleVersionId).filter((x): x is string => !!x))],
        } as unknown as object,
        items: {
          create: drafts.map((d) => ({
            targetId: d.targetId,
            ruleVersionId: d.engine.ruleVersionId,
            treatmentNo: d.engine.treatmentNo,
            plannedOn: toDbDate((d.engine.dueOnKey ?? today) as DateKey),
            windowEndOn: d.engine.windowEndKey ? toDbDate(d.engine.windowEndKey) : null,
            engineStatus: d.engine.status,
            status: d.status,
          })),
        },
      },
    });
  });
  const row = await loadPlanRow(plan.id);
  return ok(toPlanView(row as PlanRow));
}

// ── vet review ───────────────────────────────────────────────────────────────

export type DewormReviewAction =
  | { type: 'SET_DATE'; plannedOnKey: DateKey; windowEndKey?: DateKey | null; treatmentNo?: number | null; reason: string }
  | { type: 'REMOVE'; reason: string }
  | { type: 'SET_PRODUCT'; productId: string | null }
  | { type: 'NOTE'; vetNoteBn: string | null };

export async function reviewItem(planId: string, itemId: string, action: DewormReviewAction): Promise<FlowResult<DewormPlanView>> {
  const prisma = getPrisma();
  const plan = await loadPlanRow(planId);
  if (!plan) return fail(404, 'PLAN_NOT_FOUND', 'প্ল্যান পাওয়া যায়নি।');
  if (plan.status !== 'DRAFT') return fail(409, 'PLAN_NOT_DRAFT', 'অনুমোদিত প্ল্যান সম্পাদনা করা যায় না; নতুন প্ল্যান তৈরি করুন।');
  const item = plan.items.find((i) => i.id === itemId);
  if (!item) return fail(404, 'ITEM_NOT_FOUND', 'আইটেম পাওয়া যায়নি।');

  if (action.type === 'SET_DATE') {
    const bad = validateOverride({ plannedOnKey: action.plannedOnKey, windowEndKey: action.windowEndKey ?? null, reason: action.reason });
    if (bad) return fail(400, 'OVERRIDE_INVALID', bad);
    await prisma.dewormPlanItem.update({
      where: { id: itemId },
      data: {
        plannedOn: toDbDate(action.plannedOnKey),
        windowEndOn: action.windowEndKey ? toDbDate(action.windowEndKey) : null,
        ...(action.treatmentNo !== undefined ? { treatmentNo: action.treatmentNo } : {}),
        status: 'PLANNED',
        overrideReason: action.reason.trim(),
      },
    });
  } else if (action.type === 'REMOVE') {
    if (!action.reason || action.reason.trim().length < 3) return fail(400, 'REASON_REQUIRED', 'বাদ দেওয়ার কারণ লিখুন।');
    await prisma.dewormPlanItem.update({ where: { id: itemId }, data: { status: 'REMOVED', overrideReason: action.reason.trim() } });
  } else if (action.type === 'SET_PRODUCT') {
    if (action.productId) {
      const snap = (plan.snapshotJson ?? {}) as { subject?: { groupCode?: string | null; reproductiveState?: string; lactationState?: string } };
      const rs = snap.subject?.reproductiveState;
      const ls = snap.subject?.lactationState;
      const animal = {
        reproductiveState: (rs === 'PREGNANT' || rs === 'NOT_PREGNANT' || rs === 'NOT_APPLICABLE' ? rs : 'UNKNOWN') as 'PREGNANT' | 'NOT_PREGNANT' | 'NOT_APPLICABLE' | 'UNKNOWN',
        lactationState: (ls === 'LACTATING' || ls === 'NOT_LACTATING' || ls === 'NOT_APPLICABLE' ? ls : 'UNKNOWN') as 'LACTATING' | 'NOT_LACTATING' | 'NOT_APPLICABLE' | 'UNKNOWN',
      };
      const usable = await assertProductUsable(action.productId, item.target.code, snap.subject?.groupCode ?? null, animal);
      if (!usable.ok) return usable;
    }
    await prisma.dewormPlanItem.update({ where: { id: itemId }, data: { productId: action.productId } });
  } else {
    await prisma.dewormPlanItem.update({ where: { id: itemId }, data: { vetNoteBn: action.vetNoteBn?.trim() || null } });
  }
  return ok(toPlanView((await loadPlanRow(planId)) as PlanRow));
}

export async function authorizePlan(planId: string, vetUserId: string, vetNoteBn: string | null = null, now: Date = new Date()): Promise<FlowResult<DewormPlanView>> {
  const prisma = getPrisma();
  const plan = await loadPlanRow(planId);
  if (!plan) return fail(404, 'PLAN_NOT_FOUND', 'প্ল্যান পাওয়া যায়নি।');
  if (plan.status !== 'DRAFT') return fail(409, 'PLAN_NOT_DRAFT', 'শুধু ড্রাফট প্ল্যান অনুমোদন করা যায়।');

  const blockers = dewormAuthorizationBlockers(plan.items.map((i) => ({ engineStatus: i.engineStatus, status: i.status })));
  if (blockers.length > 0) return fail(409, 'PLAN_HAS_BLOCKERS', `অনুমোদনের আগে সমাধান করুন: ${blockers.map((b) => DEWORM_BLOCKER_LABEL_BN[b]).join('; ')}।`);

  const previous = await prisma.dewormPlan.findMany({ where: { subjectKind: plan.subjectKind, subjectId: plan.subjectId, status: 'AUTHORIZED' }, select: { id: true } });
  await prisma.$transaction([
    prisma.dewormPlan.updateMany({ where: { id: { in: previous.map((p) => p.id) } }, data: { status: 'SUPERSEDED' } }),
    prisma.dewormPlan.update({ where: { id: planId }, data: { status: 'AUTHORIZED', authorizedByUserId: vetUserId, authorizedAt: now, vetNoteBn: vetNoteBn?.trim() || null } }),
  ]);
  for (const p of previous) await syncDewormPlanReminders(p.id, now);
  await syncDewormPlanReminders(planId, now);
  return ok(toPlanView((await loadPlanRow(planId)) as PlanRow));
}

export async function getPlanForVet(planId: string): Promise<FlowResult<DewormPlanView>> {
  const row = await loadPlanRow(planId);
  return row ? ok(toPlanView(row)) : fail(404, 'PLAN_NOT_FOUND', 'প্ল্যান পাওয়া যায়নি।');
}

export async function latestPlanForVet(kind: SubjectKind, subjectId: string): Promise<DewormPlanView | null> {
  const p = await getPrisma().dewormPlan.findFirst({ where: { subjectKind: kind, subjectId, status: { in: ['DRAFT', 'AUTHORIZED'] } }, orderBy: { versionNo: 'desc' }, select: { id: true } });
  if (!p) return null;
  const row = await loadPlanRow(p.id);
  return row ? toPlanView(row) : null;
}

// ── owner view ───────────────────────────────────────────────────────────────

export interface OwnerDewormPlanView {
  /** True when there are items to show: a vet-authorized plan, or the system's draft (see vetApproved). */
  available: boolean;
  /** False when the items come from the system's draft that no vet has authorized yet — must be labelled so. */
  vetApproved: boolean;
  /** A new plan is waiting for vet review (contents are not shown). */
  reviewPending: boolean;
  needsHistoryAnswer: boolean;
  needsGroupSelection: boolean;
  /** Female individual animal whose milking status has not been answered yet (answered in the vaccination setup). */
  needsLactationAnswer: boolean;
  authorizedAt: Date | null;
  vetNoteBn: string | null;
  /** Latest known body weight (kg) the engine used; null = none on file. */
  weight: { kg: number; measuredOnKey: string } | null;
  items: OwnerDewormItemView[];
}

export async function getOwnerPlan(customerId: string, kind: SubjectKind, subjectId: string, now: Date = new Date()): Promise<FlowResult<OwnerDewormPlanView>> {
  const loaded = await loadSubject(customerId, kind, subjectId, now);
  if (!loaded.ok) return loaded;
  const { subject } = loaded.data;
  const prisma = getPrisma();
  const today = todayKey(now);
  const declaration = await loadDeclaration(kind, subjectId);

  const base = {
    needsGroupSelection: subject.groupResolution === 'NEEDS_SELECTION',
    needsHistoryAnswer: declaration === null,
    needsLactationAnswer: subject.unit === 'ANIMAL' && subject.sex !== 'MALE' && subject.lactationState === 'UNKNOWN',
  };
  const include = { items: { orderBy: { plannedOn: 'asc' as const }, include: { target: { select: { code: true, nameBn: true } } } } };
  const [authorized, pending] = await Promise.all([
    prisma.dewormPlan.findFirst({ where: { customerId, subjectKind: kind, subjectId, status: 'AUTHORIZED' }, orderBy: { versionNo: 'desc' }, include }),
    prisma.dewormPlan.count({ where: { customerId, subjectKind: kind, subjectId, status: 'DRAFT' } }),
  ]);

  // No vet-authorized plan: show the system's draft, clearly labelled. Created on first need, refreshed when old and untouched.
  let draft = authorized ? null : await prisma.dewormPlan.findFirst({ where: { customerId, subjectKind: kind, subjectId, status: 'DRAFT' }, orderBy: { versionNo: 'desc' }, include });
  if (!authorized && !base.needsGroupSelection && !base.needsHistoryAnswer) {
    const untouched = draft !== null && draft.createdByUserId === null && draft.vetNoteBn === null && draft.items.every((i) => i.vetNoteBn === null);
    const draftAgeDays = draft ? diffDays(keyFromDbDate(draft.evaluatedOn), today) : 0;
    // A draft is also out of date when the animal's weight changed after it was made (e.g. "weigh first" was shown, then the owner weighed).
    const latestWeight = untouched ? await loadLatestWeight(kind, subjectId) : null;
    const snapWeight = ((draft?.snapshotJson ?? {}) as { weight?: { kg?: number; measuredOnKey?: string } | null }).weight ?? null;
    const weightChanged = untouched && ((latestWeight?.kg ?? null) !== (snapWeight?.kg ?? null) || (latestWeight?.measuredOnKey ?? null) !== (snapWeight?.measuredOnKey ?? null));
    const stale = untouched && ((draftAgeDays ?? 0) >= SYSTEM_DRAFT_MAX_AGE_DAYS || weightChanged);
    if (draft === null || stale) {
      const g = await generatePlan(customerId, kind, subjectId, null, now);
      if (g.ok) draft = await prisma.dewormPlan.findFirst({ where: { id: g.data.id }, include });
    }
  }

  const shown = authorized ?? draft;
  if (!shown) return ok({ available: false, vetApproved: false, reviewPending: pending > 0, authorizedAt: null, vetNoteBn: null, weight: null, items: [], ...base });

  const snap = (shown.snapshotJson ?? {}) as { engine?: DewormEngineOutput; weight?: { kg?: number; measuredOnKey?: string } | null };
  const weight = typeof snap.weight?.kg === 'number' && snap.weight.kg > 0 && typeof snap.weight.measuredOnKey === 'string' ? { kg: snap.weight.kg, measuredOnKey: snap.weight.measuredOnKey } : null;
  const items: OwnerDewormItemView[] = [];
  for (const i of shown.items) {
    const e = findDewormEngineItem(snap.engine?.items ?? [], i.ruleVersionId, i.target.code, i.treatmentNo);
    // A system draft is a guideline from today: it never starts in the past. A vet-authorized plan keeps its dates.
    const dates = authorized === null && i.status === 'PLANNED'
      ? startNotInPast({ plannedOnKey: keyFromDbDate(i.plannedOn), windowEndKey: i.windowEndOn ? keyFromDbDate(i.windowEndOn) : null }, today)
      : { plannedOnKey: keyFromDbDate(i.plannedOn), windowEndKey: i.windowEndOn ? keyFromDbDate(i.windowEndOn) : null };
    const view = toOwnerDewormItemView(
      {
        id: i.id,
        targetCode: i.target.code,
        targetNameBn: i.target.nameBn,
        treatmentNo: i.treatmentNo,
        plannedOnKey: dates.plannedOnKey,
        windowEndKey: dates.windowEndKey,
        status: i.status,
        vetNoteBn: i.vetNoteBn,
        instructionsBn: e?.instructionsBn ?? null,
        engineReasons: e?.reasons ?? [],
      },
      today,
    );
    if (view) items.push(view);
  }
  return ok({ available: true, vetApproved: authorized !== null, reviewPending: pending > 0, authorizedAt: authorized?.authorizedAt ?? null, vetNoteBn: shown.vetNoteBn, weight, items, ...base });
}

/** A system draft older than this (and untouched by any vet) is regenerated, so the shown schedule keeps up with age and rules. */
const SYSTEM_DRAFT_MAX_AGE_DAYS = 7;

// ── history ↔ plan sync ──────────────────────────────────────────────────────

/** A recorded deworming completes the earliest PLANNED item of the same target in the AUTHORIZED plan. */
export async function afterEventRecorded(ev: { id: string; subjectKind: SubjectKind; subjectId: string; targetId: string }, now: Date = new Date()): Promise<void> {
  const prisma = getPrisma();
  const plan = await prisma.dewormPlan.findFirst({ where: { subjectKind: ev.subjectKind, subjectId: ev.subjectId, status: 'AUTHORIZED' }, orderBy: { versionNo: 'desc' }, include: { items: true } });
  if (!plan) return;
  const match = plan.items.filter((i) => i.targetId === ev.targetId && i.status === 'PLANNED').sort((a, b) => a.plannedOn.getTime() - b.plannedOn.getTime())[0];
  if (!match) return;
  await prisma.dewormPlanItem.update({ where: { id: match.id }, data: { status: 'COMPLETED', completedEventId: ev.id } });
  await syncDewormPlanReminders(plan.id, now);
}

/** A rejected / deleted record re-opens any item it had completed. */
export async function afterEventRemoved(eventId: string, now: Date = new Date()): Promise<void> {
  const prisma = getPrisma();
  const items = await prisma.dewormPlanItem.findMany({ where: { completedEventId: eventId }, select: { id: true, planId: true } });
  if (items.length === 0) return;
  await prisma.dewormPlanItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { status: 'PLANNED', completedEventId: null } });
  for (const planId of new Set(items.map((i) => i.planId))) await syncDewormPlanReminders(planId, now);
}

/** Record + keep plan/reminders in step. HTTP handlers should call this, not recordEvent directly. */
export async function recordEventAndSync(customerId: string, kind: SubjectKind, subjectId: string, input: RecordDewormEventInput, actor: Actor, now: Date = new Date()): Promise<FlowResult<DewormEventView>> {
  const r = await recordEvent(customerId, kind, subjectId, input, actor, now);
  if (!r.ok) return r;
  await afterEventRecorded({ id: r.data.id, subjectKind: kind, subjectId, targetId: r.data.targetId }, now);
  const { targetId: _omit, ...view } = r.data;
  return ok(view);
}
