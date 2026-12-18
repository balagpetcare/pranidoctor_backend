import type { ProviderKind } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { contextFor } from '../partner-auth/partner-services.service.js';

import { areaChain, providerCovers, type AreaNode } from './coverage.rules.js';
import { presenceState, type PresenceState } from './presence.rules.js';

export type ProviderRef = {
  kind: ProviderKind;
  providerId: string;
  userId: string;
  active: boolean;
  status?: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
  accountStatus?: string;
  displayName: string;
};

export async function providerRefOf(kind: ProviderKind, providerId: string): Promise<ProviderRef | null> {
  const prisma = getPrisma();
  if (kind === 'DOCTOR') {
    const d = await prisma.doctorProfile.findUnique({
      where: { id: providerId },
      select: { id: true, userId: true, providerStatus: true, displayName: true, user: { select: { status: true } } },
    });
    return d && { kind, providerId, userId: d.userId, status: d.providerStatus, accountStatus: d.user.status, active: d.providerStatus === 'ACTIVE', displayName: d.displayName ?? 'ডাক্তার' };
  }
  if (kind === 'AI_TECHNICIAN') {
    const t = await prisma.aiTechnicianProfile.findUnique({
      where: { id: providerId },
      select: { id: true, userId: true, providerStatus: true, user: { select: { status: true } } },
    });
    return t && { kind, providerId, userId: t.userId, status: t.providerStatus, accountStatus: t.user.status, active: t.providerStatus === 'ACTIVE', displayName: 'এআই টেকনিশিয়ান' };
  }
  const w = await prisma.healthWorkerProfile.findUnique({
    where: { id: providerId },
    select: { id: true, userId: true, providerStatus: true, displayName: true, user: { select: { status: true } } },
  });
  return w && { kind, providerId, userId: w.userId, status: w.providerStatus, accountStatus: w.user.status, active: w.providerStatus === 'ACTIVE', displayName: w.displayName ?? 'স্বাস্থ্যকর্মী' };
}

/** The partner's provider profile(s) of the signed-in user. */
export async function providersOfUser(userId: string): Promise<ProviderRef[]> {
  const prisma = getPrisma();
  const [d, t, w] = await Promise.all([
    prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true } }),
    prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true } }),
    prisma.healthWorkerProfile.findUnique({ where: { userId }, select: { id: true } }),
  ]);
  const refs = await Promise.all([
    d ? providerRefOf('DOCTOR', d.id) : null,
    t ? providerRefOf('AI_TECHNICIAN', t.id) : null,
    w ? providerRefOf('HEALTH_WORKER', w.id) : null,
  ]);
  return refs.filter((r): r is ProviderRef => r !== null);
}

export async function allowedSpeciesOf(userId: string): Promise<string[]> {
  const ctx = await contextFor(userId);
  return ctx?.allowedSpecies ?? [];
}

export async function presenceOf(kind: ProviderKind, providerId: string, staleSec: number, now = new Date()): Promise<
  PresenceState & { emergencyEnabled: boolean; activeEmergencyRequestId: string | null; lat: number | null; lng: number | null }
> {
  const row = await getPrisma().providerPresence.findUnique({ where: { kind_providerId: { kind, providerId } } });
  const st = presenceState(row, now, staleSec);
  return {
    ...st,
    emergencyEnabled: row?.emergencyEnabled ?? false,
    activeEmergencyRequestId: row?.activeEmergencyRequestId ?? null,
    lat: row?.lat ?? null,
    lng: row?.lng ?? null,
  };
}

/** Area ids (customer side) incl. ancestors; falls back to the legacy village → upazila slug match. */
export async function customerAreaChain(args: { areaId?: string | null | undefined; villageId?: string | null | undefined }): Promise<string[]> {
  const prisma = getPrisma();
  let start = args.areaId ?? null;
  if (!start && args.villageId) {
    const v = await prisma.village.findUnique({
      where: { id: args.villageId },
      select: { union: { select: { upazila: { select: { slug: true, code: true } } } } },
    });
    const up = v?.union?.upazila;
    if (up) {
      const match = await prisma.area.findFirst({
        where: { type: 'UPAZILA', OR: [{ slug: up.slug }, ...(up.code ? [{ code: up.code }] : [])] },
        select: { id: true },
      });
      start = match?.id ?? null;
    }
  }
  if (!start) return [];
  const nodes = new Map<string, AreaNode>();
  let cur: string | null = start;
  for (let i = 0; i < 8 && cur; i++) {
    const a: { id: string; parentId: string | null } | null = await prisma.area.findUnique({
      where: { id: cur },
      select: { id: true, parentId: true },
    });
    if (!a) break;
    nodes.set(a.id, a);
    cur = a.parentId;
  }
  return areaChain(start, nodes);
}

export async function coversCustomer(
  ref: Pick<ProviderRef, 'kind' | 'providerId'>,
  customer: { areaId?: string | null | undefined; villageId?: string | null | undefined },
): Promise<boolean> {
  const prisma = getPrisma();
  const chain = await customerAreaChain(customer);
  let providerAreaIds: string[] = [];
  let providerVillageIds: string[] = [];
  if (ref.kind === 'DOCTOR') {
    const [a, v] = await Promise.all([
      prisma.doctorProfileArea.findMany({ where: { doctorId: ref.providerId }, select: { areaId: true } }),
      prisma.doctorServiceArea.findMany({ where: { doctorId: ref.providerId }, select: { villageId: true } }),
    ]);
    providerAreaIds = a.map((x) => x.areaId);
    providerVillageIds = v.map((x) => x.villageId);
  } else if (ref.kind === 'AI_TECHNICIAN') {
    const [a, v] = await Promise.all([
      prisma.aiTechnicianProfileArea.findMany({ where: { aiTechnicianId: ref.providerId }, select: { areaId: true } }),
      prisma.aiTechnicianServiceArea.findMany({ where: { aiTechnicianId: ref.providerId }, select: { villageId: true } }),
    ]);
    providerAreaIds = a.map((x) => x.areaId);
    providerVillageIds = v.map((x) => x.villageId);
  } else {
    const a = await prisma.healthWorkerProfileArea.findMany({ where: { healthWorkerId: ref.providerId }, select: { areaId: true } });
    providerAreaIds = a.map((x) => x.areaId);
  }
  return providerCovers({ providerAreaIds, providerVillageIds, customerChain: chain, customerVillageId: customer.villageId });
}
