/**
 * Admin-panel view of vaccination plans: the review queue (DRAFT plans waiting for a vet) and plan detail.
 * Reading is open to any admin-panel user; changing or authorizing a plan is a clinical act and is only
 * allowed for a user who holds a verified DoctorProfile (see `isVerifiedVet`).
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import { keyFromDbDate } from './flock-age.rules.js';
import { getPlanForVet, type PlanView } from './plan.service.js';

export type AdminPlanStatus = 'DRAFT' | 'AUTHORIZED' | 'SUPERSEDED' | 'CANCELLED';

export interface AdminPlanRow {
  id: string;
  versionNo: number;
  status: AdminPlanStatus;
  createdAt: Date;
  authorizedAt: Date | null;
  authorizedBy: string | null;
  subjectKind: 'ANIMAL' | 'FLOCK';
  subjectId: string;
  subjectName: string;
  customerId: string;
  customerName: string;
  groupCode: string | null;
  ageDays: number | null;
  sex: string | null;
  reproductiveState: string | null;
  lactationState: string | null;
  /** SYSTEM = released by the system without a vet; VET = a vet generated or edited it. */
  origin: 'SYSTEM' | 'VET';
  itemCount: number;
  plannedCount: number;
  /** Items the engine could not settle (needs review / history / conflict / deferred / blocked). */
  attentionCount: number;
  /** True when authorization is currently impossible (history not declared or conflicting rules). */
  hasBlocker: boolean;
}

export interface AdminPlanList {
  rows: AdminPlanRow[];
  total: number;
  counts: { DRAFT: number; AUTHORIZED: number };
}

const ATTENTION = new Set(['NEEDS_REVIEW', 'NEEDS_HISTORY', 'CONFLICT', 'DEFERRED', 'BLOCKED']);

type Snap = { subject?: { groupCode?: string | null; ageDays?: number | null; sex?: string; reproductiveState?: string; lactationState?: string } };

/** Only a user with a verified vet profile may review or authorize plans from the admin panel. */
export async function isVerifiedVet(userId: string): Promise<boolean> {
  const p = await getPrisma().doctorProfile.findUnique({ where: { userId }, select: { verifiedAt: true } });
  return !!p?.verifiedAt;
}

/** Drafts that need a person: a vet started them, or the engine kept something back (pregnancy, history, conflict…). */
const NEEDS_VET_WHERE = {
  OR: [{ createdByUserId: { not: null } }, { vetNoteBn: { not: null } }, { items: { some: { status: { not: 'REMOVED' as const }, engineStatus: { in: [...ATTENTION] } } } }],
};

export async function adminListPlans(opts: { status?: AdminPlanStatus | 'ALL'; scope?: 'NEEDS_VET' | 'ALL'; q?: string; take?: number; skip?: number } = {}): Promise<AdminPlanList> {
  const prisma = getPrisma();
  const take = Math.min(Math.max(opts.take ?? 50, 1), 100);
  const skip = Math.max(opts.skip ?? 0, 0);
  const status = opts.status && opts.status !== 'ALL' ? opts.status : undefined;
  const q = opts.q?.trim();

  // Search by animal / flock name or owner name → resolve to ids first.
  let idFilter: { OR: Array<{ subjectId?: { in: string[] }; customerId?: { in: string[] } }> } | undefined;
  if (q) {
    const [animals, flocks, owners] = await Promise.all([
      prisma.animal.findMany({ where: { name: { contains: q, mode: 'insensitive' } }, select: { id: true }, take: 200 }),
      prisma.flock.findMany({ where: { name: { contains: q, mode: 'insensitive' } }, select: { id: true }, take: 200 }),
      prisma.customerProfile.findMany({ where: { displayName: { contains: q, mode: 'insensitive' } }, select: { id: true }, take: 200 }),
    ]);
    idFilter = { OR: [{ subjectId: { in: [...animals, ...flocks].map((r) => r.id) } }, { customerId: { in: owners.map((o) => o.id) } }] };
  }
  const needsVetOnly = status === 'DRAFT' && (opts.scope ?? 'NEEDS_VET') === 'NEEDS_VET';
  const where = { ...(status ? { status } : {}), ...(needsVetOnly ? NEEDS_VET_WHERE : {}), ...(idFilter ?? {}) };

  const [plans, total, draft, authorized] = await Promise.all([
    prisma.vaccinationPlan.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      skip,
      take,
      select: {
        id: true,
        versionNo: true,
        status: true,
        createdAt: true,
        authorizedAt: true,
        authorizedByUserId: true,
        subjectKind: true,
        subjectId: true,
        customerId: true,
        snapshotJson: true,
        createdByUserId: true,
        vetNoteBn: true,
        items: { select: { engineStatus: true, status: true } },
      },
    }),
    prisma.vaccinationPlan.count({ where }),
    prisma.vaccinationPlan.count({ where: { status: 'DRAFT', ...NEEDS_VET_WHERE } }),
    prisma.vaccinationPlan.count({ where: { status: 'AUTHORIZED' } }),
  ]);

  const ids = (k: string) => plans.filter((p) => p.subjectKind === k).map((p) => p.subjectId);
  const [animals, flocks, owners, vets] = await Promise.all([
    prisma.animal.findMany({ where: { id: { in: ids('ANIMAL') } }, select: { id: true, name: true } }),
    prisma.flock.findMany({ where: { id: { in: ids('FLOCK') } }, select: { id: true, name: true } }),
    prisma.customerProfile.findMany({ where: { id: { in: [...new Set(plans.map((p) => p.customerId))] } }, select: { id: true, displayName: true } }),
    prisma.user.findMany({ where: { id: { in: plans.map((p) => p.authorizedByUserId).filter((x): x is string => !!x) } }, select: { id: true, email: true } }),
  ]);
  const subjectName = new Map<string, string>([...animals, ...flocks].map((r) => [r.id, r.name ?? '']));
  const ownerName = new Map(owners.map((o) => [o.id, o.displayName]));
  const vetName = new Map(vets.map((v) => [v.id, v.email]));

  const rows: AdminPlanRow[] = plans.map((p) => {
    const s = ((p.snapshotJson ?? {}) as Snap).subject ?? {};
    const live = p.items.filter((i) => i.status !== 'REMOVED');
    return {
      id: p.id,
      versionNo: p.versionNo,
      status: p.status,
      createdAt: p.createdAt,
      authorizedAt: p.authorizedAt,
      authorizedBy: p.authorizedByUserId ? (vetName.get(p.authorizedByUserId) ?? null) : null,
      subjectKind: p.subjectKind,
      subjectId: p.subjectId,
      subjectName: subjectName.get(p.subjectId) ?? '',
      customerId: p.customerId,
      customerName: ownerName.get(p.customerId) ?? '',
      groupCode: s.groupCode ?? null,
      ageDays: s.ageDays ?? null,
      sex: s.sex ?? null,
      reproductiveState: s.reproductiveState ?? null,
      lactationState: s.lactationState ?? null,
      origin: p.createdByUserId === null && p.vetNoteBn === null ? 'SYSTEM' : 'VET',
      itemCount: live.length,
      plannedCount: live.filter((i) => i.status === 'PLANNED').length,
      attentionCount: live.filter((i) => ATTENTION.has(i.engineStatus)).length,
      hasBlocker: live.some((i) => i.engineStatus === 'NEEDS_HISTORY' || i.engineStatus === 'CONFLICT'),
    };
  });
  return { rows, total, counts: { DRAFT: draft, AUTHORIZED: authorized } };
}

export interface AdminPlanDetail {
  plan: PlanView;
  subject: {
    kind: 'ANIMAL' | 'FLOCK';
    id: string;
    name: string;
    customerId: string;
    customerName: string;
    groupCode: string | null;
    ageDays: number | null;
    sex: string | null;
    reproductiveState: string | null;
    lactationState: string | null;
    issues: string[];
  };
  createdAt: Date;
  authorizedBy: string | null;
  /** Engine-side facts for each item (rule source note) so the reviewer sees where a date came from. */
  history: Array<{ diseaseNameBn: string; doseNo: number | null; givenOnKey: string; verified: boolean }>;
}

export async function adminGetPlan(planId: string): Promise<FlowResult<AdminPlanDetail>> {
  const prisma = getPrisma();
  const base = await getPlanForVet(planId);
  if (!base.ok) return base;
  const row = await prisma.vaccinationPlan.findUnique({
    where: { id: planId },
    select: { subjectKind: true, subjectId: true, customerId: true, snapshotJson: true, createdAt: true, authorizedByUserId: true },
  });
  if (!row) return fail(404, 'PLAN_NOT_FOUND', 'প্ল্যান পাওয়া যায়নি।');
  const [animal, flock, owner, vet, events] = await Promise.all([
    row.subjectKind === 'ANIMAL' ? prisma.animal.findUnique({ where: { id: row.subjectId }, select: { name: true } }) : null,
    row.subjectKind === 'FLOCK' ? prisma.flock.findUnique({ where: { id: row.subjectId }, select: { name: true } }) : null,
    prisma.customerProfile.findUnique({ where: { id: row.customerId }, select: { displayName: true } }),
    row.authorizedByUserId ? prisma.user.findUnique({ where: { id: row.authorizedByUserId }, select: { email: true } }) : null,
    prisma.vaccinationEvent.findMany({
      where: { subjectKind: row.subjectKind, subjectId: row.subjectId, deletedAt: null },
      orderBy: { administeredOn: 'desc' },
      take: 40,
      select: { doseNo: true, administeredOn: true, verification: true, disease: { select: { nameBn: true } } },
    }),
  ]);
  const s = ((row.snapshotJson ?? {}) as Snap & { subject?: { issues?: string[] } }).subject ?? {};
  return ok({
    plan: base.data,
    subject: {
      kind: row.subjectKind,
      id: row.subjectId,
      name: animal?.name ?? flock?.name ?? '',
      customerId: row.customerId,
      customerName: owner?.displayName ?? '',
      groupCode: s.groupCode ?? null,
      ageDays: s.ageDays ?? null,
      sex: s.sex ?? null,
      reproductiveState: s.reproductiveState ?? null,
      lactationState: s.lactationState ?? null,
      issues: (s as { issues?: string[] }).issues ?? [],
    },
    createdAt: row.createdAt,
    authorizedBy: vet?.email ?? null,
    history: events.map((e) => ({ diseaseNameBn: e.disease.nameBn, doseNo: e.doseNo, givenOnKey: keyFromDbDate(e.administeredOn), verified: e.verification === 'VERIFIED' })),
  });
}
