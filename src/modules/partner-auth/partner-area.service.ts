import { getPrisma } from '../../shared/database/prisma.js';
import { coverageProfile, partnerPendingCoverage, submitCoverage } from './partner-coverage.service.js';
import { getUnionLimits } from './partner-coverage-settings.service.js';
import { doctorDistrictLimit } from '../partner-packages/partner-package.service.js';
import { reopenDoctorProfile } from './doctor-review-notifications.js';

import { areaLimitsFor, checkProfile, type AreaLimits, type ProfileInput } from './partner-area.rules.js';
import { PARTNER_ROLES, type PartnerRole } from './partner-roles.js';

export type AreaResult<T> =
  | { ok: true; data: T }
  | { ok: false; httpStatus: number; code: string; message: string };

const fail = (httpStatus: number, code: string, message: string): AreaResult<never> => ({
  ok: false,
  httpStatus,
  code,
  message,
});
const NO_PROFILE = () => fail(409, 'NO_PROFILE', 'আগে সেবাদাতা হিসেবে আবেদন করুন।');

type Refs = {
  primary: PartnerRole;
  doctorId: string | null;
  techId: string | null;
  workerId: string | null;
  active: boolean;
};

async function refsOf(userId: string): Promise<Refs | null> {
  const prisma = getPrisma();
  const [d, t, w] = await Promise.all([
    prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    prisma.healthWorkerProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
  ]);
  const found: Array<{ role: PartnerRole; status: string }> = [];
  if (d) found.push({ role: 'DOCTOR', status: d.providerStatus });
  if (t) found.push({ role: 'AI_TECHNICIAN', status: t.providerStatus });
  if (w) found.push({ role: 'HEALTH_WORKER', status: w.providerStatus });
  const primary = PARTNER_ROLES.map((r) => found.find((f) => f.role === r)).find(Boolean);
  if (!primary) return null;
  return {
    primary: primary.role,
    doctorId: d?.id ?? null,
    techId: t?.id ?? null,
    workerId: w?.id ?? null,
    active: primary.status === 'ACTIVE',
  };
}

const label = (a: { nameBn: string | null; name: string }) => a.nameBn?.trim() || a.name;

export type AreaView = {
  role: PartnerRole;
  roles: PartnerRole[];
  pending: { id: string; areaIds: string[]; createdAt: Date } | null;
  pendingAreas: Array<{ id: string; type: string; name: string; nameBn: string; parentId: string | null; ancestorIds: string[] }>;
  profileActive: boolean;
  limits: AreaLimits;
  selected: Array<{ id: string; type: string; name: string; nameBn: string; parentId: string | null; parentNameBn: string | null; ancestorIds: string[] }>;
  districts: Array<{ id: string; name: string; nameBn: string; divisionNameBn: string | null }>;
};

export async function getAreaSetup(userId: string, requestedRole?: PartnerRole): Promise<AreaResult<AreaView>> {
  const prisma = getPrisma();
  const refs = await refsOf(userId);
  if (!refs) return NO_PROFILE();
  const roles: PartnerRole[] = [
    ...(refs.doctorId ? ['DOCTOR' as const] : []),
    ...(refs.techId ? ['AI_TECHNICIAN' as const] : []),
    ...(refs.workerId ? ['HEALTH_WORKER' as const] : []),
  ];
  const role = requestedRole ?? refs.primary;
  if (!roles.includes(role)) return fail(403, 'FORBIDDEN', 'এই ভূমিকার প্রোফাইল নেই।');

  const selectedLinks = role === 'DOCTOR' && refs.doctorId
    ? await prisma.doctorProfileArea.findMany({ where: { doctorId: refs.doctorId }, select: { areaId: true } })
    : role === 'AI_TECHNICIAN' && refs.techId
      ? await prisma.aiTechnicianProfileArea.findMany({ where: { aiTechnicianId: refs.techId }, select: { areaId: true } })
      : role === 'HEALTH_WORKER' && refs.workerId
        ? await prisma.healthWorkerProfileArea.findMany({ where: { healthWorkerId: refs.workerId }, select: { areaId: true } })
        : [];

  const [selectedAreas, districts, pending, profile, unionLimits] = await Promise.all([
    prisma.area.findMany({
      where: { id: { in: selectedLinks.map((l) => l.areaId) } },
      select: { id: true, type: true, name: true, nameBn: true, parentId: true, parent: { select: { name: true, nameBn: true } } },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    }),
    prisma.area.findMany({
      where: { type: 'DISTRICT', isActive: true },
      select: { id: true, name: true, nameBn: true, parent: { select: { name: true, nameBn: true } } },
      orderBy: [{ name: 'asc' }],
    }),
    partnerPendingCoverage(userId, role),
    coverageProfile(prisma, userId, role),
    getUnionLimits(),
  ]);
  const pendingAreas = pending ? await prisma.area.findMany({
    where: { id: { in: pending.areaIds } }, select: { id: true, type: true, name: true, nameBn: true, parentId: true },
  }) : [];
  const parentById = new Map<string, string | null>();
  let parentIds = [...selectedAreas, ...pendingAreas].flatMap(a => a.parentId ? [a.parentId] : []);
  for (let depth = 0; depth < 8 && parentIds.length; depth++) {
    const ids = [...new Set(parentIds)].filter(id => !parentById.has(id));
    if (!ids.length) break;
    const parents = await prisma.area.findMany({ where: { id: { in: ids } }, select: { id: true, parentId: true } });
    parents.forEach(p => parentById.set(p.id, p.parentId));
    parentIds = parents.flatMap(p => p.parentId ? [p.parentId] : []);
  }
  const ancestors = (id: string | null) => {
    const result: string[] = [];
    while (id && !result.includes(id) && result.length < 8) { result.push(id); id = parentById.get(id) ?? null; }
    return result;
  };

  const limits = areaLimitsFor(role, unionLimits);
  if (role === 'DOCTOR' && refs.doctorId) limits.districts = await doctorDistrictLimit(refs.doctorId, limits.districts);

  return {
    ok: true,
    data: {
      role, roles, pending,
      pendingAreas: pendingAreas.map(a => ({ id: a.id, type: a.type, name: a.name, nameBn: label(a), parentId: a.parentId, ancestorIds: ancestors(a.parentId) })),
      profileActive: profile?.providerStatus === 'ACTIVE',
      limits,
      selected: selectedAreas.map((a) => ({
        id: a.id,
        type: a.type,
        name: a.name,
        nameBn: label(a),
        parentId: a.parentId,
        ancestorIds: ancestors(a.parentId),
        parentNameBn: a.parent ? label(a.parent) : null,
      })),
      districts: districts.map((a) => ({ id: a.id, name: a.name, nameBn: label(a), divisionNameBn: a.parent ? label(a.parent) : null })),
    },
  };
}

/** Upazilas (or any children) of a district, for the picker. */
export async function listChildAreas(
  parentId: string,
): Promise<AreaResult<Array<{ id: string; name: string; nameBn: string; type: string }>>> {
  const rows = await getPrisma().area.findMany({
    where: { parentId, isActive: true, type: { in: ['UPAZILA', 'UNION'] } },
    select: { id: true, name: true, nameBn: true, type: true },
    orderBy: [{ name: 'asc' }],
  });
  return { ok: true, data: rows.map((r) => ({ id: r.id, name: r.name, nameBn: label(r), type: r.type })) };
}

/** Save only the requested role. Active coverage changes require review. */
export async function saveAreas(userId: string, areaIds: string[], requestedRole?: PartnerRole): Promise<AreaResult<AreaView>> {
  const refs = await refsOf(userId);
  if (!refs) return NO_PROFILE();
  const role = requestedRole ?? refs.primary;
  const result = await submitCoverage(userId, role, areaIds);
  if (!result.ok) return result;
  return getAreaSetup(userId, role);
}
export type ProfileView = {
  role: PartnerRole;
  displayName: string | null;
  bio: string | null;
  experienceYears: number | null;
};

export async function getPartnerProfile(userId: string): Promise<AreaResult<ProfileView>> {
  const prisma = getPrisma();
  const refs = await refsOf(userId);
  if (!refs) return NO_PROFILE();
  const sel = { displayName: true, bio: true, experienceYears: true } as const;
  const row = refs.doctorId
    ? await prisma.doctorProfile.findUnique({ where: { id: refs.doctorId }, select: sel })
    : refs.techId
      ? await prisma.aiTechnicianProfile.findUnique({ where: { id: refs.techId }, select: sel })
      : await prisma.healthWorkerProfile.findUnique({ where: { id: refs.workerId ?? '' }, select: sel });
  return {
    ok: true,
    data: {
      role: refs.primary,
      displayName: row?.displayName ?? null,
      bio: row?.bio ?? null,
      experienceYears: row?.experienceYears ?? null,
    },
  };
}

/** Updates customer-visible profile text on every profile the partner holds. */
export async function savePartnerProfile(
  userId: string,
  input: ProfileInput,
): Promise<AreaResult<ProfileView>> {
  const prisma = getPrisma();
  const refs = await refsOf(userId);
  if (!refs) return NO_PROFILE();
  const checked = checkProfile(input);
  if (!checked.ok) return fail(422, 'INVALID_PROFILE', checked.message);

  const data: { displayName?: string | null; bio?: string | null; experienceYears?: number | null } = {};
  if (input.displayName !== undefined) data.displayName = input.displayName?.trim() || null;
  if (input.bio !== undefined) data.bio = input.bio?.trim() || null;
  if (input.experienceYears !== undefined) data.experienceYears = input.experienceYears;

  await prisma.$transaction(async (tx) => {
    if (refs.doctorId) {
      const current = await tx.doctorProfile.findUnique({ where: { id: refs.doctorId }, select: { displayName: true, bio: true, experienceYears: true } });
      const changed = current && Object.entries(data).some(([key, value]) => current[key as keyof typeof current] !== value);
      await tx.doctorProfile.update({ where: { id: refs.doctorId }, data });
      if (changed) await reopenDoctorProfile(tx, refs.doctorId);
    }
    if (refs.techId) await tx.aiTechnicianProfile.update({ where: { id: refs.techId }, data });
    if (refs.workerId) await tx.healthWorkerProfile.update({ where: { id: refs.workerId }, data });
  });
  return getPartnerProfile(userId);
}
