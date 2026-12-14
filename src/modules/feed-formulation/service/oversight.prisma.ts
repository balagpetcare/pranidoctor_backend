/**
 * Ration oversight (Prisma side): what a vet / nutritionist needs to watch farmers' rations, find any animal or farmer,
 * see every ration version and what changed, open / close the concentrate lock with a recorded reason, and keep an audit trail.
 *
 * Every write here also writes a FeedOversightEvent. Recording an event is best-effort (never breaks the action itself).
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import {
  csvCell,
  diffLines,
  evaluateHealth,
  EVENT_ACTIONS,
  linesOf,
  RELEASE_REASONS,
  releaseActive,
  releaseInfo,
  releaseUntil,
  type EventAction,
  type HealthCheck,
  type PlanFacts,
  type ReleaseReason,
} from '../core/oversight.js';
import { concentrateCodes, LOCK_DAYS, lockState } from '../core/ration-lock.js';

export type OversightResult<T> =
  | { ok: true; data: T }
  | { ok: false; httpStatus: number; code: string; message: string };
const fail = (httpStatus: number, code: string, message: string): OversightResult<never> => ({ ok: false, httpStatus, code, message });

export interface Actor {
  id: string;
  label: string;
}

const DAY = 86_400_000;
const LIST_CAP = 2000;

type Json = Record<string, unknown>;
const asJson = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

function planAnimalInfo(input: unknown): { purpose: string | null; weightKg: number | null } {
  const a = asJson(asJson(input).animal);
  return {
    purpose: typeof a.purpose === 'string' ? a.purpose : null,
    weightKg: typeof a.bodyWeightKg === 'number' ? a.bodyWeightKg : null,
  };
}

function lockOf(row: { validFrom: Date; meta: unknown }, now: Date) {
  return lockState({ validFrom: row.validFrom, releasedBySpecialist: releaseActive(row.meta, now) }, now, LOCK_DAYS);
}

/** locked | released | expired (the lock window is over) | emergency is a flag, not a state */
function stateOf(row: { validFrom: Date; meta: unknown }, now: Date): 'LOCKED' | 'RELEASED' | 'OPEN' {
  const st = lockOf(row, now);
  if (st.locked) return 'LOCKED';
  if (releaseActive(row.meta, now) && now.getTime() - row.validFrom.getTime() < LOCK_DAYS * DAY) return 'RELEASED';
  return 'OPEN';
}

// ---------- events ----------

export interface EventInput {
  action: EventAction;
  actorKind: 'SPECIALIST' | 'FARMER' | 'SYSTEM';
  actorUserId?: string | null;
  actorLabel?: string | null;
  customerId?: string | null;
  animalId?: string | null;
  planId?: string | null;
  reasonCode?: string | null;
  noteBn?: string | null;
  detail?: Json | null;
}

/** Best effort: an audit-trail problem must never stop the farmer's or the specialist's action. */
export async function recordOversightEvent(e: EventInput): Promise<void> {
  try {
    await getPrisma().feedOversightEvent.create({
      data: {
        action: e.action,
        actorKind: e.actorKind,
        actorUserId: e.actorUserId ?? null,
        actorLabel: e.actorLabel ?? null,
        customerId: e.customerId ?? null,
        animalId: e.animalId ?? null,
        planId: e.planId ?? null,
        reasonCode: e.reasonCode ?? null,
        noteBn: e.noteBn ?? null,
        ...(e.detail ? { detail: e.detail as Prisma.InputJsonValue } : {}),
      },
    });
  } catch {
    /* audit trail unavailable (e.g. migration not applied yet) */
  }
}

async function notifyUser(userId: string, title: string, body: string, metadata: Json): Promise<void> {
  try {
    await getPrisma().notification.create({ data: { userId, title, body, type: 'SYSTEM', metadataJson: metadata as Prisma.InputJsonValue } });
  } catch {
    /* a missed notification never blocks the action */
  }
}

/** A farmer swapped the concentrate inside the lock window with an emergency reason: log it and tell the specialists. */
export async function onFarmerEmergencyChange(args: { customerId: string; animalId: string; planId: string; reason: string; noteBn?: string | undefined }): Promise<void> {
  const prisma = getPrisma();
  await recordOversightEvent({
    action: 'FARMER_EMERGENCY_CHANGE',
    actorKind: 'FARMER',
    customerId: args.customerId,
    animalId: args.animalId,
    planId: args.planId,
    reasonCode: args.reason,
    noteBn: args.noteBn ?? null,
  });
  try {
    const animal = await prisma.animal.findFirst({ where: { id: args.animalId }, select: { name: true, tagNumber: true, owner: { select: { displayName: true } } } });
    const admins = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' }, select: { id: true }, take: 25 });
    const who = `${animal?.name || animal?.tagNumber || 'পশু'} (${animal?.owner.displayName ?? '—'})`;
    for (const a of admins) {
      await notifyUser(a.id, 'রেশনে জরুরি বদল', `${who} — কৃষক বন্ধ-সময়ের মধ্যে দানাদার বদলেছেন। কারণ: ${args.reason}`, {
        kind: 'FEED_EMERGENCY_CHANGE',
        animalId: args.animalId,
        planId: args.planId,
        customerId: args.customerId,
      });
    }
  } catch {
    /* ignore */
  }
}

// ---------- the list ----------

export interface ListFilters {
  q?: string | undefined;
  state?: 'LOCKED' | 'RELEASED' | 'OPEN' | 'EMERGENCY' | undefined;
  purpose?: string | undefined;
  source?: 'FARMER' | 'SPECIALIST' | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

function searchWhere(q: string): Prisma.FeedRationPlanWhereInput {
  const t = q.trim();
  const ci = (v: string) => ({ contains: v, mode: 'insensitive' as const });
  return {
    OR: [
      { animal: { name: ci(t) } },
      { animal: { tagNumber: ci(t) } },
      { customer: { displayName: ci(t) } },
      { customer: { user: { phone: ci(t) } } },
      { customer: { user: { email: ci(t) } } },
      { animalId: t },
      { customerId: t },
    ],
  };
}

export async function listOversightRations(f: ListFilters, now: Date = new Date()) {
  const prisma = getPrisma();
  const rows = await prisma.feedRationPlan.findMany({
    where: { status: 'ACTIVE', animalId: { not: null }, ...(f.source ? { source: f.source } : {}), ...(f.q && f.q.trim() ? searchWhere(f.q) : {}) },
    orderBy: { validFrom: 'desc' },
    take: LIST_CAP,
    select: {
      id: true,
      animalId: true,
      customerId: true,
      validFrom: true,
      kind: true,
      packageKey: true,
      selectedTier: true,
      recommendedTier: true,
      costBdtPerDay: true,
      source: true,
      meta: true,
      input: true,
      animal: { select: { name: true, tagNumber: true, sex: true } },
      customer: { select: { displayName: true, user: { select: { phone: true, email: true } } } },
    },
  });
  const mapped = rows.map((r) => {
    const st = lockOf(r, now);
    const info = releaseInfo(r.meta);
    const a = planAnimalInfo(r.input);
    return {
      planId: r.id,
      animalId: r.animalId as string,
      animalName: r.animal?.name ?? '',
      tagNumber: r.animal?.tagNumber ?? null,
      sex: r.animal?.sex ?? null,
      purpose: a.purpose,
      weightKg: a.weightKg,
      customerId: r.customerId,
      ownerName: r.customer.displayName,
      phone: r.customer.user.phone ?? null,
      email: r.customer.user.email,
      planKind: r.kind,
      packageKey: r.packageKey,
      tier: r.selectedTier,
      recommendedTier: r.recommendedTier,
      costBdtPerDay: Number(r.costBdtPerDay),
      source: r.source,
      startedAt: r.validFrom.toISOString(),
      state: stateOf(r, now),
      locked: st.locked,
      daysLeft: st.daysLeft,
      lockedUntil: st.lockedUntil,
      release: info ? { ...info, active: releaseActive(r.meta, now) } : null,
      emergency: !!asJson(r.meta).emergencyChange,
    };
  });
  const filtered = mapped.filter((m) => {
    if (f.purpose && m.purpose !== f.purpose) return false;
    if (f.state === 'EMERGENCY') return m.emergency;
    if (f.state) return m.state === f.state;
    return true;
  });
  const pageSize = Math.min(100, Math.max(5, f.pageSize ?? 25));
  const page = Math.max(1, f.page ?? 1);
  const slice = filtered.slice((page - 1) * pageSize, page * pageSize);
  // how many versions each of these animals has had
  const ids = slice.map((s) => s.animalId);
  const counts = ids.length
    ? await prisma.feedRationPlan.groupBy({ by: ['animalId'], where: { animalId: { in: ids } }, _count: { _all: true } })
    : [];
  const versions = new Map(counts.map((c) => [c.animalId as string, c._count._all]));
  return {
    total: filtered.length,
    capped: rows.length >= LIST_CAP,
    page,
    pageSize,
    items: slice.map((s) => ({ ...s, versions: versions.get(s.animalId) ?? 1 })),
  };
}

// ---------- summary + health ----------

export async function oversightSummary(now: Date = new Date()) {
  const prisma = getPrisma();
  const since30 = new Date(now.getTime() - 30 * DAY);
  const active = await prisma.feedRationPlan.findMany({
    where: { status: 'ACTIVE', animalId: { not: null } },
    take: LIST_CAP,
    orderBy: { validFrom: 'desc' },
    select: {
      id: true,
      animalId: true,
      customerId: true,
      validFrom: true,
      meta: true,
      ration: true,
      costBdtPerDay: true,
      animal: { select: { name: true } },
      customer: { select: { displayName: true } },
    },
  });
  const recent = await prisma.feedRationPlan.findMany({
    where: { createdAt: { gte: since30 } },
    take: 5000,
    select: { customerId: true, meta: true, customer: { select: { displayName: true } } },
  });
  const emergencyBy = new Map<string, { customerId: string; ownerName: string; count: number }>();
  for (const r of recent) {
    if (!asJson(r.meta).emergencyChange) continue;
    const e = emergencyBy.get(r.customerId) ?? { customerId: r.customerId, ownerName: r.customer.displayName, count: 0 };
    e.count += 1;
    emergencyBy.set(r.customerId, e);
  }
  const facts: PlanFacts[] = [];
  let locked = 0;
  let released = 0;
  let open = 0;
  for (const r of active) {
    const state = stateOf(r, now);
    if (state === 'LOCKED') locked += 1;
    else if (state === 'RELEASED') released += 1;
    else open += 1;
    const info = releaseInfo(r.meta);
    facts.push({
      planId: r.id,
      animalId: r.animalId as string,
      animalName: r.animal?.name ?? '',
      ownerName: r.customer.displayName,
      customerId: r.customerId,
      validFrom: r.validFrom.toISOString(),
      concentrateLines: concentrateCodes(linesOf(r.ration)).length,
      costBdtPerDay: Number(r.costBdtPerDay),
      locked: state === 'LOCKED',
      released: !!info && releaseActive(r.meta, now),
      releaseNoteBn: info?.noteBn ?? '',
      releaseHasEnd: !!info?.until,
    });
  }
  const health: HealthCheck[] = evaluateHealth({ plans: facts, emergencies30d: [...emergencyBy.values()] });
  let eventsByAction: Record<string, number> = {};
  try {
    const g = await prisma.feedOversightEvent.groupBy({ by: ['action'], where: { createdAt: { gte: since30 } }, _count: { _all: true } });
    eventsByAction = Object.fromEntries(g.map((x) => [x.action, x._count._all]));
  } catch {
    /* table not there yet */
  }
  const customers = new Set(active.map((a) => a.customerId));
  return {
    totals: {
      activeRations: active.length,
      farmers: customers.size,
      locked,
      released,
      open,
      emergencies30d: [...emergencyBy.values()].reduce((s, e) => s + e.count, 0),
      releases30d: eventsByAction.LOCK_RELEASED ?? 0,
    },
    capped: active.length >= LIST_CAP,
    eventsByAction,
    health,
    lockDays: LOCK_DAYS,
  };
}

// ---------- one animal ----------

async function userLabels(ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (uniq.length === 0) return new Map();
  const users = await getPrisma().user.findMany({ where: { id: { in: uniq } }, select: { id: true, email: true, phone: true } });
  return new Map(users.map((u) => [u.id, u.email || u.phone || u.id]));
}

export async function getAnimalOversight(animalId: string, now: Date = new Date()): Promise<OversightResult<unknown>> {
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({
    where: { id: animalId },
    select: {
      id: true,
      name: true,
      tagNumber: true,
      kind: true,
      sex: true,
      dateOfBirth: true,
      stage: true,
      status: true,
      deletedAt: true,
      createdAt: true,
      breedNote: true,
      species: { select: { code: true } },
      breed: { select: { code: true, labelBn: true } },
      owner: {
        select: {
          id: true,
          displayName: true,
          createdAt: true,
          primaryVillageName: true,
          user: { select: { id: true, email: true, phone: true, status: true, createdAt: true } },
        },
      },
    },
  });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'পশু পাওয়া যায়নি।');
  const plans = await prisma.feedRationPlan.findMany({ where: { animalId }, orderBy: { validFrom: 'asc' } });
  const labels = await userLabels(plans.map((p) => p.createdByUserId ?? '').concat(plans.map((p) => releaseInfo(p.meta)?.byUserId ?? '')));
  let prevLines = [] as ReturnType<typeof linesOf>;
  const versions = plans.map((p, i) => {
    const lines = linesOf(p.ration);
    const a = planAnimalInfo(p.input);
    const info = releaseInfo(p.meta);
    const emergency = asJson(asJson(p.meta).emergencyChange);
    const v = {
      planId: p.id,
      number: i + 1,
      status: p.status,
      startedAt: p.validFrom.toISOString(),
      endedAt: p.validUntil ? p.validUntil.toISOString() : null,
      source: p.source,
      createdBy: p.createdByUserId ? (labels.get(p.createdByUserId) ?? p.createdByUserId) : null,
      planKind: p.kind,
      packageKey: p.packageKey,
      tier: p.selectedTier,
      recommendedTier: p.recommendedTier,
      costBdtPerDay: Number(p.costBdtPerDay),
      purpose: a.purpose,
      weightKg: a.weightKg,
      lines,
      changes: diffLines(prevLines, lines),
      emergency: Object.keys(emergency).length > 0 ? emergency : null,
      release: info ? { ...info, byLabel: info.byLabel ?? (info.byUserId ? (labels.get(info.byUserId) ?? info.byUserId) : null), active: p.status === 'ACTIVE' && releaseActive(p.meta, now) } : null,
    };
    prevLines = lines;
    return v;
  });
  const activeRow = [...plans].reverse().find((p) => p.status === 'ACTIVE') ?? null;
  const events = await listEventsRaw({ animalId }, 200);
  return {
    ok: true,
    data: {
      animal: {
        id: animal.id,
        name: animal.name ?? '',
        tagNumber: animal.tagNumber,
        kind: animal.kind,
        species: animal.species.code,
        breedBn: animal.breed?.labelBn ?? animal.breedNote ?? null,
        sex: animal.sex,
        dateOfBirth: animal.dateOfBirth ? animal.dateOfBirth.toISOString().slice(0, 10) : null,
        stage: animal.stage,
        status: animal.status,
        deleted: !!animal.deletedAt,
        registeredAt: animal.createdAt.toISOString(),
      },
      owner: {
        customerId: animal.owner.id,
        userId: animal.owner.user.id,
        name: animal.owner.displayName,
        phone: animal.owner.user.phone ?? null,
        email: animal.owner.user.email,
        accountStatus: animal.owner.user.status,
        village: animal.owner.primaryVillageName ?? null,
        joinedAt: animal.owner.user.createdAt.toISOString(),
      },
      lock: activeRow
        ? {
            planId: activeRow.id,
            state: stateOf(activeRow, now),
            ...lockOf(activeRow, now),
            lockDays: LOCK_DAYS,
            release: (() => {
              const i = releaseInfo(activeRow.meta);
              return i ? { ...i, active: releaseActive(activeRow.meta, now) } : null;
            })(),
          }
        : null,
      versions,
      events: events.items,
    },
  };
}

// ---------- one farmer ----------

export async function getCustomerOversight(customerId: string, now: Date = new Date()): Promise<OversightResult<unknown>> {
  const prisma = getPrisma();
  const c = await prisma.customerProfile.findFirst({
    where: { id: customerId },
    select: {
      id: true,
      displayName: true,
      createdAt: true,
      primaryVillageName: true,
      user: { select: { id: true, email: true, phone: true, status: true, createdAt: true } },
    },
  });
  if (!c) return fail(404, 'CUSTOMER_NOT_FOUND', 'খামারি পাওয়া যায়নি।');
  const animals = await prisma.animal.findMany({
    where: { ownerId: customerId, deletedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 300,
    select: { id: true, name: true, tagNumber: true, kind: true, sex: true, stage: true, status: true },
  });
  const plans = await prisma.feedRationPlan.findMany({
    where: { customerId },
    orderBy: { validFrom: 'desc' },
    take: 1000,
    select: { id: true, animalId: true, status: true, validFrom: true, selectedTier: true, costBdtPerDay: true, source: true, meta: true, input: true },
  });
  const activeBy = new Map<string, (typeof plans)[number]>();
  const countBy = new Map<string, number>();
  for (const p of plans) {
    if (!p.animalId) continue;
    countBy.set(p.animalId, (countBy.get(p.animalId) ?? 0) + 1);
    if (p.status === 'ACTIVE' && !activeBy.has(p.animalId)) activeBy.set(p.animalId, p);
  }
  const since30 = now.getTime() - 30 * DAY;
  const emergencies30d = plans.filter((p) => p.validFrom.getTime() >= since30 && asJson(p.meta).emergencyChange).length;
  const events = await listEventsRaw({ customerId }, 200);
  return {
    ok: true,
    data: {
      farmer: {
        customerId: c.id,
        userId: c.user.id,
        name: c.displayName,
        phone: c.user.phone ?? null,
        email: c.user.email,
        accountStatus: c.user.status,
        village: c.primaryVillageName ?? null,
        joinedAt: c.user.createdAt.toISOString(),
      },
      totals: { animals: animals.length, rationVersions: plans.length, withActiveRation: activeBy.size, emergencies30d },
      animals: animals.map((a) => {
        const p = activeBy.get(a.id);
        const info = planAnimalInfo(p?.input);
        return {
          animalId: a.id,
          name: a.name ?? '',
          tagNumber: a.tagNumber,
          kind: a.kind,
          sex: a.sex,
          stage: a.stage,
          status: a.status,
          purpose: info.purpose,
          weightKg: info.weightKg,
          versions: countBy.get(a.id) ?? 0,
          ration: p
            ? { planId: p.id, tier: p.selectedTier, costBdtPerDay: Number(p.costBdtPerDay), startedAt: p.validFrom.toISOString(), source: p.source, state: stateOf(p, now), daysLeft: lockOf(p, now).daysLeft }
            : null,
        };
      }),
      events: events.items,
    },
  };
}

// ---------- audit log ----------

export interface EventFilters {
  action?: string | undefined;
  animalId?: string | undefined;
  customerId?: string | undefined;
  actorUserId?: string | undefined;
  actorKind?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  q?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

function eventWhere(f: EventFilters): Prisma.FeedOversightEventWhereInput {
  const and: Prisma.FeedOversightEventWhereInput[] = [];
  if (f.action) and.push({ action: f.action });
  if (f.animalId) and.push({ animalId: f.animalId });
  if (f.customerId) and.push({ customerId: f.customerId });
  if (f.actorUserId) and.push({ actorUserId: f.actorUserId });
  if (f.actorKind) and.push({ actorKind: f.actorKind });
  if (f.from || f.to) and.push({ createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } });
  if (f.q && f.q.trim()) {
    const t = f.q.trim();
    and.push({ OR: [{ noteBn: { contains: t, mode: 'insensitive' } }, { actorLabel: { contains: t, mode: 'insensitive' } }, { animalId: t }, { customerId: t }] });
  }
  return and.length ? { AND: and } : {};
}

async function enrich(rows: { animalId: string | null; customerId: string | null }[]) {
  const prisma = getPrisma();
  const aIds = [...new Set(rows.map((r) => r.animalId).filter((x): x is string => !!x))];
  const cIds = [...new Set(rows.map((r) => r.customerId).filter((x): x is string => !!x))];
  const [animals, customers] = await Promise.all([
    aIds.length ? prisma.animal.findMany({ where: { id: { in: aIds } }, select: { id: true, name: true, tagNumber: true } }) : Promise.resolve([]),
    cIds.length ? prisma.customerProfile.findMany({ where: { id: { in: cIds } }, select: { id: true, displayName: true } }) : Promise.resolve([]),
  ]);
  return { animals: new Map(animals.map((a) => [a.id, a.name || a.tagNumber || ''])), customers: new Map(customers.map((c) => [c.id, c.displayName])) };
}

async function listEventsRaw(f: EventFilters, hardCap?: number) {
  const prisma = getPrisma();
  const pageSize = hardCap ?? Math.min(200, Math.max(5, f.pageSize ?? 50));
  const page = Math.max(1, f.page ?? 1);
  let rows: Awaited<ReturnType<typeof prisma.feedOversightEvent.findMany>> = [];
  let total = 0;
  try {
    const where = eventWhere(f);
    [rows, total] = await Promise.all([
      prisma.feedOversightEvent.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      prisma.feedOversightEvent.count({ where }),
    ]);
  } catch {
    /* table not there yet */
  }
  const names = await enrich(rows);
  return {
    total,
    page,
    pageSize,
    items: rows.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      action: r.action,
      actionBn: EVENT_ACTIONS[r.action as EventAction] ?? r.action,
      actorKind: r.actorKind,
      actorUserId: r.actorUserId,
      actorLabel: r.actorLabel,
      customerId: r.customerId,
      customerName: r.customerId ? (names.customers.get(r.customerId) ?? null) : null,
      animalId: r.animalId,
      animalName: r.animalId ? (names.animals.get(r.animalId) ?? null) : null,
      planId: r.planId,
      reasonCode: r.reasonCode,
      reasonBn: r.reasonCode ? (RELEASE_REASONS[r.reasonCode as ReleaseReason] ?? r.reasonCode) : null,
      noteBn: r.noteBn,
      detail: r.detail ?? null,
    })),
  };
}

export const listOversightEvents = (f: EventFilters) => listEventsRaw(f);

export async function exportOversightEventsCsv(f: EventFilters): Promise<string> {
  const prisma = getPrisma();
  const rows = await prisma.feedOversightEvent.findMany({ where: eventWhere(f), orderBy: { createdAt: 'desc' }, take: 5000 });
  const names = await enrich(rows);
  const head = ['সময়', 'কাজ', 'কে', 'ধরন', 'খামারি', 'পশু', 'কারণ', 'নোট', 'রেশন আইডি'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.createdAt.toISOString(),
        EVENT_ACTIONS[r.action as EventAction] ?? r.action,
        r.actorLabel ?? r.actorUserId ?? '',
        r.actorKind,
        r.customerId ? (names.customers.get(r.customerId) ?? r.customerId) : '',
        r.animalId ? (names.animals.get(r.animalId) ?? r.animalId) : '',
        r.reasonCode ? (RELEASE_REASONS[r.reasonCode as ReleaseReason] ?? r.reasonCode) : '',
        r.noteBn ?? '',
        r.planId ?? '',
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

// ---------- actions ----------

export interface ReleaseInput {
  animalId: string;
  by: Actor;
  reasonCode: ReleaseReason;
  noteBn: string;
  hours?: number | undefined;
}

/** A specialist opens the concentrate lock of one animal's active ration for a limited time, with a recorded reason. */
export async function releaseLockWithReason(i: ReleaseInput, now: Date = new Date()): Promise<OversightResult<{ planId: string; until: string }>> {
  const prisma = getPrisma();
  const row = await prisma.feedRationPlan.findFirst({
    where: { animalId: i.animalId, status: 'ACTIVE' },
    orderBy: { validFrom: 'desc' },
    select: { id: true, customerId: true, meta: true, customer: { select: { userId: true } }, animal: { select: { name: true, tagNumber: true } } },
  });
  if (!row) return fail(404, 'NO_ACTIVE_PLAN', 'এই প্রাণীর চালু রেশন নেই।');
  const until = releaseUntil(now, i.hours);
  const meta = {
    ...asJson(row.meta),
    lockReleased: { byUserId: i.by.id, byLabel: i.by.label, noteBn: i.noteBn, reasonCode: i.reasonCode, at: now.toISOString(), until: until.toISOString() },
  };
  await prisma.feedRationPlan.update({ where: { id: row.id }, data: { meta: meta as Prisma.InputJsonValue } });
  await recordOversightEvent({
    action: 'LOCK_RELEASED',
    actorKind: 'SPECIALIST',
    actorUserId: i.by.id,
    actorLabel: i.by.label,
    customerId: row.customerId,
    animalId: i.animalId,
    planId: row.id,
    reasonCode: i.reasonCode,
    noteBn: i.noteBn,
    detail: { until: until.toISOString() },
  });
  await notifyUser(
    row.customer.userId,
    'রেশন বদলানোর অনুমতি',
    `${row.animal?.name || row.animal?.tagNumber || 'আপনার পশু'}-এর দানাদার এখন বদলানো যাবে (${RELEASE_REASONS[i.reasonCode]})। এই সুযোগ ${until.toLocaleDateString('bn-BD')} পর্যন্ত।`,
    { kind: 'FEED_LOCK_RELEASED', animalId: i.animalId, planId: row.id }
  );
  return { ok: true, data: { planId: row.id, until: until.toISOString() } };
}

/** Closes an open release again (the lock window, if still running, applies once more). */
export async function reinstateLock(a: { animalId: string; by: Actor; noteBn: string }): Promise<OversightResult<{ planId: string }>> {
  const prisma = getPrisma();
  const row = await prisma.feedRationPlan.findFirst({
    where: { animalId: a.animalId, status: 'ACTIVE' },
    orderBy: { validFrom: 'desc' },
    select: { id: true, customerId: true, meta: true },
  });
  if (!row) return fail(404, 'NO_ACTIVE_PLAN', 'এই প্রাণীর চালু রেশন নেই।');
  const m = asJson(row.meta);
  if (!m.lockReleased) return fail(409, 'NOT_RELEASED', 'এই রেশনের বন্ধ খোলা নেই।');
  const { lockReleased, ...rest } = m;
  const history = Array.isArray(m.lockReleaseHistory) ? (m.lockReleaseHistory as unknown[]) : [];
  const meta = { ...rest, lockReleaseHistory: [...history, lockReleased] };
  await prisma.feedRationPlan.update({ where: { id: row.id }, data: { meta: meta as Prisma.InputJsonValue } });
  await recordOversightEvent({ action: 'LOCK_REINSTATED', actorKind: 'SPECIALIST', actorUserId: a.by.id, actorLabel: a.by.label, customerId: row.customerId, animalId: a.animalId, planId: row.id, noteBn: a.noteBn });
  return { ok: true, data: { planId: row.id } };
}

/** A free-text note on an animal's ration (visible in the animal's and the farmer's timeline). */
export async function addOversightNote(a: { animalId: string; by: Actor; noteBn: string }): Promise<OversightResult<{ ok: true }>> {
  const animal = await getPrisma().animal.findFirst({ where: { id: a.animalId }, select: { ownerId: true } });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'পশু পাওয়া যায়নি।');
  const plan = await getPrisma().feedRationPlan.findFirst({ where: { animalId: a.animalId, status: 'ACTIVE' }, select: { id: true } });
  await recordOversightEvent({ action: 'NOTE_ADDED', actorKind: 'SPECIALIST', actorUserId: a.by.id, actorLabel: a.by.label, customerId: animal.ownerId, animalId: a.animalId, planId: plan?.id ?? null, noteBn: a.noteBn });
  return { ok: true, data: { ok: true } };
}
