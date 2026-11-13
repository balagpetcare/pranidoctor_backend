/**
 * Plans: engine output → DRAFT plan → vet review → AUTHORIZED. Owners only ever see AUTHORIZED
 * plans (sponsor-free). AI never writes here; the deterministic engine is the single source.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import { groupIntoVisits, type CoAdminRuleRow } from './coadmin.rules.js';
import { ENGINE_VERSION, runEngine, type EngineItem, type EngineOutput } from './engine.js';
import { keyFromDbDate, todayKey, type DateKey } from './flock-age.rules.js';
import { loadDeclaration, loadEngineEvents, loadSubject, recordEvent, type Actor, type EventView, type RecordEventInput } from './history.service.js';
import {
  REASON_LABEL_BN,
  authorizationBlockers,
  findEngineItem,
  planItemStatusFor,
  toOwnerItemView,
  validateOverride,
  type OwnerItemView,
  type PlanItemStatus,
} from './plan.rules.js';
import { assertProductUsable, suggestProducts } from './product.service.js';
import { toProductView, type ProductView } from './product.rules.js';
import { syncPlanReminders } from './reminder.service.js';
import { loadEngineRules } from './rule.service.js';
import type { SubjectKind } from './subject.adapter.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

export interface PlanItemView {
  id: string;
  diseaseCode: string;
  diseaseNameBn: string;
  doseNo: number | null;
  plannedOnKey: DateKey;
  windowEndKey: DateKey | null;
  engineStatus: string;
  status: PlanItemStatus;
  visitKey: string | null;
  productId: string | null;
  vetNoteBn: string | null;
  overrideReason: string | null;
  reasonsBn: string[];
  basedOnUnverified: boolean;
}

export interface PlanView {
  id: string;
  versionNo: number;
  status: 'DRAFT' | 'AUTHORIZED' | 'SUPERSEDED' | 'CANCELLED';
  evaluatedOnKey: DateKey;
  engineVersion: string;
  vetNoteBn: string | null;
  authorizedAt: Date | null;
  items: PlanItemView[];
}

type PlanRow = NonNullable<Awaited<ReturnType<typeof loadPlanRow>>>;

async function loadPlanRow(planId: string) {
  return getPrisma().vaccinationPlan.findUnique({
    where: { id: planId },
    include: { items: { orderBy: [{ plannedOn: 'asc' }, { createdAt: 'asc' }], include: { disease: { select: { code: true, nameBn: true } } } } },
  });
}

function toPlanView(p: PlanRow): PlanView {
  const snap = (p.snapshotJson ?? {}) as { engine?: EngineOutput };
  const engineItems = snap.engine?.items ?? [];
  return {
    id: p.id,
    versionNo: p.versionNo,
    status: p.status,
    evaluatedOnKey: keyFromDbDate(p.evaluatedOn),
    engineVersion: p.engineVersion,
    vetNoteBn: p.vetNoteBn,
    authorizedAt: p.authorizedAt,
    items: p.items.map((i) => {
      const e = findEngineItem(engineItems, i.disease.code, i.doseNo);
      return {
        id: i.id,
        diseaseCode: i.disease.code,
        diseaseNameBn: i.disease.nameBn,
        doseNo: i.doseNo,
        plannedOnKey: keyFromDbDate(i.plannedOn),
        windowEndKey: i.windowEndOn ? keyFromDbDate(i.windowEndOn) : null,
        engineStatus: i.engineStatus,
        status: i.status,
        visitKey: i.visitKey,
        productId: i.productId,
        vetNoteBn: i.vetNoteBn,
        overrideReason: i.overrideReason,
        reasonsBn: (e?.reasons ?? []).map((r) => REASON_LABEL_BN[r]),
        basedOnUnverified: e?.basedOnUnverified ?? false,
      };
    }),
  };
}

async function loadCoAdminRules(): Promise<CoAdminRuleRow[]> {
  const rows = await getPrisma().vaccineCoAdminRule.findMany({
    where: { status: 'PUBLISHED' },
    include: { diseaseA: { select: { code: true } }, diseaseB: { select: { code: true } } },
  });
  return rows.map((r) => ({ diseaseCodeA: r.diseaseA.code, diseaseCodeB: r.diseaseB.code, groupCode: r.groupCode, state: r.state, conditionsBn: r.conditionsBn }));
}

// ── generate ─────────────────────────────────────────────────────────────────

/** Runs the engine and stores a new DRAFT plan. Earlier unauthorized drafts are cancelled. */
export async function generatePlan(customerId: string, kind: SubjectKind, subjectId: string, actorUserId: string, now: Date = new Date()): Promise<FlowResult<PlanView>> {
  const loaded = await loadSubject(customerId, kind, subjectId, now);
  if (!loaded.ok) return loaded;
  const { subject } = loaded.data;
  const today = todayKey(now);

  const [declaration, events, rules, coAdmin] = await Promise.all([loadDeclaration(kind, subjectId), loadEngineEvents(kind, subjectId), loadEngineRules(today), loadCoAdminRules()]);
  const out = runEngine({ subject, historyDeclaration: declaration, events, rules, asOfKey: today });
  if (out.blocker === 'GROUP_NOT_RESOLVED') return fail(409, 'GROUP_NOT_RESOLVED', 'আগে এই প্রাণী/ফ্লকের ধরন (গ্রুপ) নির্বাচন করুন।');
  if (out.blocker === 'SCHEDULE_UNAVAILABLE') return fail(409, 'SCHEDULE_UNAVAILABLE', 'এই প্রজাতির জন্য টিকার সময়সূচি এখনো চালু নয়।');

  const prisma = getPrisma();
  const diseases = await prisma.vaccineDisease.findMany({ where: { code: { in: [...new Set(out.items.map((i) => i.diseaseCode))] } }, select: { id: true, code: true } });
  const diseaseId = new Map(diseases.map((d) => [d.code, d.id]));

  type Draft = { engine: EngineItem; status: PlanItemStatus; diseaseId: string };
  const drafts: Draft[] = [];
  for (const e of out.items) {
    const status = planItemStatusFor(e.status);
    const did = diseaseId.get(e.diseaseCode);
    if (status && did) drafts.push({ engine: e, status, diseaseId: did });
  }

  const planned = drafts.filter((d) => d.status === 'PLANNED' && d.engine.dueOnKey);
  const visits = groupIntoVisits(
    planned.map((d, idx) => ({ key: String(idx), diseaseCode: d.engine.diseaseCode, dueOnKey: d.engine.dueOnKey as string })),
    coAdmin,
    subject.groupCode as string,
  );
  const visitOf = new Map<string, string>();
  for (const v of visits) for (const k of v.itemKeys) visitOf.set(k, v.visitKey);

  const last = await prisma.vaccinationPlan.findFirst({ where: { subjectKind: kind, subjectId }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } });
  const plan = await prisma.$transaction(async (tx) => {
    await tx.vaccinationPlan.updateMany({ where: { subjectKind: kind, subjectId, status: 'DRAFT' }, data: { status: 'CANCELLED' } });
    return tx.vaccinationPlan.create({
      data: {
        customerId,
        subjectKind: kind,
        subjectId,
        versionNo: (last?.versionNo ?? 0) + 1,
        status: 'DRAFT',
        evaluatedOn: toDbDate(today),
        engineVersion: ENGINE_VERSION,
        createdByUserId: actorUserId,
        snapshotJson: {
          engine: out,
          declaration,
          subject: { groupCode: subject.groupCode, ageDays: subject.ageDays, sex: subject.sex, reproductiveState: subject.reproductiveState, lactationState: subject.lactationState, ageSource: subject.ageSource, issues: subject.issues },
          ruleVersionIds: [...new Set(out.items.map((i) => i.ruleVersionId).filter((x): x is string => !!x))],
        } as unknown as object,
        items: {
          create: drafts.map((d) => {
            const plannedIdx = planned.indexOf(d);
            return {
              diseaseId: d.diseaseId,
              ruleVersionId: d.engine.ruleVersionId,
              doseNo: d.engine.doseNo,
              plannedOn: toDbDate((d.engine.dueOnKey ?? today) as DateKey),
              windowEndOn: d.engine.windowEndKey ? toDbDate(d.engine.windowEndKey) : null,
              engineStatus: d.engine.status,
              status: d.status,
              visitKey: plannedIdx >= 0 ? (visitOf.get(String(plannedIdx)) ?? null) : null,
            };
          }),
        },
      },
    });
  });
  const row = await loadPlanRow(plan.id);
  return ok(toPlanView(row as PlanRow));
}

// ── vet review ───────────────────────────────────────────────────────────────

export type ReviewAction =
  | { type: 'SET_DATE'; plannedOnKey: DateKey; windowEndKey?: DateKey | null; doseNo?: number | null; reason: string }
  | { type: 'REMOVE'; reason: string }
  | { type: 'SET_PRODUCT'; productId: string | null }
  | { type: 'NOTE'; vetNoteBn: string | null };

export async function reviewItem(planId: string, itemId: string, action: ReviewAction): Promise<FlowResult<PlanView>> {
  const prisma = getPrisma();
  const plan = await loadPlanRow(planId);
  if (!plan) return fail(404, 'PLAN_NOT_FOUND', 'প্ল্যান পাওয়া যায়নি।');
  if (plan.status !== 'DRAFT') return fail(409, 'PLAN_NOT_DRAFT', 'অনুমোদিত প্ল্যান সম্পাদনা করা যায় না; নতুন প্ল্যান তৈরি করুন।');
  const item = plan.items.find((i) => i.id === itemId);
  if (!item) return fail(404, 'ITEM_NOT_FOUND', 'আইটেম পাওয়া যায়নি।');

  if (action.type === 'SET_DATE') {
    const bad = validateOverride({ plannedOnKey: action.plannedOnKey, windowEndKey: action.windowEndKey ?? null, reason: action.reason });
    if (bad) return fail(400, 'OVERRIDE_INVALID', bad);
    await prisma.vaccinationPlanItem.update({
      where: { id: itemId },
      data: {
        plannedOn: toDbDate(action.plannedOnKey),
        windowEndOn: action.windowEndKey ? toDbDate(action.windowEndKey) : null,
        ...(action.doseNo !== undefined ? { doseNo: action.doseNo } : {}),
        status: 'PLANNED',
        overrideReason: action.reason.trim(),
        visitKey: null,
      },
    });
  } else if (action.type === 'REMOVE') {
    if (!action.reason || action.reason.trim().length < 3) return fail(400, 'REASON_REQUIRED', 'বাদ দেওয়ার কারণ লিখুন।');
    await prisma.vaccinationPlanItem.update({ where: { id: itemId }, data: { status: 'REMOVED', overrideReason: action.reason.trim() } });
  } else if (action.type === 'SET_PRODUCT') {
    if (action.productId) {
      const snap = (plan.snapshotJson ?? {}) as { subject?: { groupCode?: string | null } };
      const usable = await assertProductUsable(action.productId, item.disease.code, snap.subject?.groupCode ?? null);
      if (!usable.ok) return usable;
    }
    await prisma.vaccinationPlanItem.update({ where: { id: itemId }, data: { productId: action.productId } });
  } else {
    await prisma.vaccinationPlanItem.update({ where: { id: itemId }, data: { vetNoteBn: action.vetNoteBn?.trim() || null } });
  }
  return ok(toPlanView((await loadPlanRow(planId)) as PlanRow));
}

export async function authorizePlan(planId: string, vetUserId: string, vetNoteBn: string | null = null, now: Date = new Date()): Promise<FlowResult<PlanView>> {
  const prisma = getPrisma();
  const plan = await loadPlanRow(planId);
  if (!plan) return fail(404, 'PLAN_NOT_FOUND', 'প্ল্যান পাওয়া যায়নি।');
  if (plan.status !== 'DRAFT') return fail(409, 'PLAN_NOT_DRAFT', 'শুধু ড্রাফট প্ল্যান অনুমোদন করা যায়।');

  const blockers = authorizationBlockers(plan.items.map((i) => ({ engineStatus: i.engineStatus, status: i.status })));
  if (blockers.length > 0) {
    const msg = blockers.map((b) => (b === 'HISTORY_NOT_DECLARED' ? 'টিকার ইতিহাস জানানো হয়নি' : 'রুলে সংঘাত আছে')).join('; ');
    return fail(409, 'PLAN_HAS_BLOCKERS', `অনুমোদনের আগে সমাধান করুন: ${msg}।`);
  }

  const previous = await prisma.vaccinationPlan.findMany({ where: { subjectKind: plan.subjectKind, subjectId: plan.subjectId, status: 'AUTHORIZED' }, select: { id: true } });
  await prisma.$transaction([
    prisma.vaccinationPlan.updateMany({ where: { id: { in: previous.map((p) => p.id) } }, data: { status: 'SUPERSEDED' } }),
    prisma.vaccinationPlan.update({ where: { id: planId }, data: { status: 'AUTHORIZED', authorizedByUserId: vetUserId, authorizedAt: now, vetNoteBn: vetNoteBn?.trim() || null } }),
  ]);
  for (const p of previous) await syncPlanReminders(p.id, now);
  await syncPlanReminders(planId, now);
  return ok(toPlanView((await loadPlanRow(planId)) as PlanRow));
}

export async function getPlanForVet(planId: string): Promise<FlowResult<PlanView>> {
  const row = await loadPlanRow(planId);
  return row ? ok(toPlanView(row)) : fail(404, 'PLAN_NOT_FOUND', 'প্ল্যান পাওয়া যায়নি।');
}

export async function latestPlanForVet(kind: SubjectKind, subjectId: string): Promise<PlanView | null> {
  const p = await getPrisma().vaccinationPlan.findFirst({ where: { subjectKind: kind, subjectId, status: { in: ['DRAFT', 'AUTHORIZED'] } }, orderBy: { versionNo: 'desc' }, select: { id: true } });
  if (!p) return null;
  const row = await loadPlanRow(p.id);
  return row ? toPlanView(row) : null;
}

// ── owner view ───────────────────────────────────────────────────────────────

export interface OwnerPlanView {
  /** False until a vet has authorized a plan. */
  available: boolean;
  /** A new plan is waiting for vet review (contents are not shown). */
  reviewPending: boolean;
  needsHistoryAnswer: boolean;
  needsGroupSelection: boolean;
  /** Female individual animal whose milking status has not been answered yet. */
  needsLactationAnswer: boolean;
  authorizedAt: Date | null;
  vetNoteBn: string | null;
  items: OwnerItemView[];
}

export async function getOwnerPlan(customerId: string, kind: SubjectKind, subjectId: string, now: Date = new Date()): Promise<FlowResult<OwnerPlanView>> {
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
  const [authorized, pending] = await Promise.all([
    prisma.vaccinationPlan.findFirst({
      where: { customerId, subjectKind: kind, subjectId, status: 'AUTHORIZED' },
      orderBy: { versionNo: 'desc' },
      include: { items: { orderBy: { plannedOn: 'asc' }, include: { disease: { select: { code: true, nameBn: true } } } } },
    }),
    prisma.vaccinationPlan.count({ where: { customerId, subjectKind: kind, subjectId, status: 'DRAFT' } }),
  ]);
  if (!authorized) return ok({ available: false, reviewPending: pending > 0, authorizedAt: null, vetNoteBn: null, items: [], ...base });

  const snap = (authorized.snapshotJson ?? {}) as { engine?: EngineOutput; subject?: { groupCode?: string | null } };
  const groupCode = snap.subject?.groupCode ?? subject.groupCode ?? '';
  const chosenIds = [...new Set(authorized.items.map((i) => i.productId).filter((x): x is string => !!x))];
  const chosenRows = chosenIds.length ? await prisma.vaccineProduct.findMany({ where: { id: { in: chosenIds } }, include: { company: { select: { nameBn: true } } } }) : [];
  const chosenView = new Map<string, ProductView>(
    chosenRows.map((p) => [p.id, toProductView({ ...p, companyNameBn: p.company?.nameBn ?? null, registrationExpiryKey: p.registrationExpiry ? keyFromDbDate(p.registrationExpiry) : null })]),
  );

  const items: OwnerItemView[] = [];
  for (const i of authorized.items) {
    const e = findEngineItem(snap.engine?.items ?? [], i.disease.code, i.doseNo);
    const chosen = i.productId ? (chosenView.get(i.productId) ?? null) : null;
    const suggested = i.status === 'PLANNED' && !chosen && groupCode ? await suggestProducts({ diseaseCode: i.disease.code, groupCode, planItemId: i.id, now }) : [];
    const view = toOwnerItemView(
      {
        id: i.id,
        diseaseCode: i.disease.code,
        diseaseNameBn: i.disease.nameBn,
        doseNo: i.doseNo,
        plannedOnKey: keyFromDbDate(i.plannedOn),
        windowEndKey: i.windowEndOn ? keyFromDbDate(i.windowEndOn) : null,
        status: i.status,
        visitKey: i.visitKey,
        vetNoteBn: i.vetNoteBn,
        instructionsBn: e?.instructionsBn ?? null,
      },
      chosen,
      suggested,
      today,
    );
    if (view) items.push(view);
  }
  return ok({ available: true, reviewPending: pending > 0, authorizedAt: authorized.authorizedAt, vetNoteBn: authorized.vetNoteBn, items, ...base });
}

// ── history ↔ plan sync ──────────────────────────────────────────────────────

/** A recorded vaccination completes the earliest matching PLANNED item of the AUTHORIZED plan. */
export async function afterEventRecorded(ev: { id: string; subjectKind: SubjectKind; subjectId: string; diseaseId: string; doseNo: number | null }, now: Date = new Date()): Promise<void> {
  const prisma = getPrisma();
  const plan = await prisma.vaccinationPlan.findFirst({ where: { subjectKind: ev.subjectKind, subjectId: ev.subjectId, status: 'AUTHORIZED' }, orderBy: { versionNo: 'desc' }, include: { items: true } });
  if (!plan) return;
  const match = plan.items
    .filter((i) => i.diseaseId === ev.diseaseId && i.status === 'PLANNED' && (ev.doseNo === null || i.doseNo === null || i.doseNo === ev.doseNo))
    .sort((a, b) => a.plannedOn.getTime() - b.plannedOn.getTime())[0];
  if (!match) return;
  await prisma.vaccinationPlanItem.update({ where: { id: match.id }, data: { status: 'COMPLETED', completedEventId: ev.id } });
  await syncPlanReminders(plan.id, now);
}

/** A rejected / deleted record re-opens any item it had completed. */
export async function afterEventRemoved(eventId: string, now: Date = new Date()): Promise<void> {
  const prisma = getPrisma();
  const items = await prisma.vaccinationPlanItem.findMany({ where: { completedEventId: eventId }, select: { id: true, planId: true } });
  if (items.length === 0) return;
  await prisma.vaccinationPlanItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { status: 'PLANNED', completedEventId: null } });
  for (const planId of new Set(items.map((i) => i.planId))) await syncPlanReminders(planId, now);
}

/** Record + keep plan/reminders in step. HTTP handlers should call this, not recordEvent directly. */
export async function recordEventAndSync(customerId: string, kind: SubjectKind, subjectId: string, input: RecordEventInput, actor: Actor, now: Date = new Date()): Promise<FlowResult<EventView>> {
  const r = await recordEvent(customerId, kind, subjectId, input, actor, now);
  if (!r.ok) return r;
  await afterEventRecorded({ id: r.data.id, subjectKind: kind, subjectId, diseaseId: r.data.diseaseId, doseNo: r.data.doseNo }, now);
  const { diseaseId: _omit, ...view } = r.data;
  return ok(view);
}
