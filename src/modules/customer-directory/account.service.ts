/**
 * One account in the admin customer directory: who it is, which accounts it runs, its totals, and the few changes an
 * admin may make to it. Locking and suspending stay in the support service, which already owns those rules.
 */
import { z } from 'zod';

import type { PrismaClient } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { normalizeBdMobilePhone } from '../auth/phone.js';
import { maskEmail, maskName, maskPhone } from '../portal/masking.js';
import { recordAdminAudit, type AdminAuditInput } from '../portal/portal-audit.js';
import type { SupportActor } from '../support/support-admin.service.js';
import { checkAccountTarget, checkReason } from '../support/support-policy.js';

import { DIRECTORY_ROLES } from './directory.rules.js';
import { accountKinds, accountName, displayStatus, fail, good, type Result } from './directory.service.js';

export type AccountDeps = { db: PrismaClient; audit: (i: AdminAuditInput) => Promise<void>; now: () => Date };
export const accountDeps = (): AccountDeps => ({ db: getPrisma(), audit: recordAdminAudit, now: () => new Date() });

/** The ids every dataset is keyed by. Resolved once per request. */
export type AccountKeys = {
  userId: string;
  role: string;
  customerId: string | null;
  doctorProfileId: string | null;
  technicianProfileId: string | null;
  healthWorkerProfileId: string | null;
  walletAccountId: string | null;
};

/** Accepts a user id or a customer profile id (older links carry the latter). Staff accounts are "not found" here. */
export async function resolveAccount(id: string, db: PrismaClient): Promise<AccountKeys | null> {
  const select = {
    id: true, role: true,
    customerProfile: { select: { id: true } },
    doctorProfile: { select: { id: true } },
    aiTechnicianProfile: { select: { id: true } },
    healthWorkerProfile: { select: { id: true } },
  } as const;
  if (!id || id.length > 60) return null;
  const user =
    (await db.user.findUnique({ where: { id }, select })) ??
    (await db.customerProfile.findUnique({ where: { id }, select: { user: { select } } }))?.user;
  if (!user || !(DIRECTORY_ROLES as readonly string[]).includes(user.role)) return null;
  const wallet = await db.walletAccount.findUnique({ where: { userId: user.id }, select: { id: true } });
  return {
    userId: user.id,
    role: user.role,
    customerId: user.customerProfile?.id ?? null,
    doctorProfileId: user.doctorProfile?.id ?? null,
    technicianProfileId: user.aiTechnicianProfile?.id ?? null,
    healthWorkerProfileId: user.healthWorkerProfile?.id ?? null,
    walletAccountId: wallet?.id ?? null,
  };
}

const iso = (d: Date | null | undefined): string | null => d?.toISOString() ?? null;
const VIEW_AUDIT_WINDOW_MS = 10 * 60_000;

export async function getAccount(actor: SupportActor, id: string, deps = accountDeps()): Result<unknown> {
  const { db } = deps;
  const keys = await resolveAccount(id, db);
  if (!keys) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const { userId, customerId } = keys;
  const now = deps.now();
  const area = { select: { name: true, nameBn: true } } as const;

  const u = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true, email: true, phone: true, role: true, status: true, lockedUntil: true, lockReason: true, lockedById: true, createdAt: true, updatedAt: true,
      customerProfile: {
        select: {
          id: true, displayName: true, locale: true, profilePhotoUrl: true, coverPhotoUrl: true, primaryVillageName: true, profileCompletedAt: true,
          latitude: true, longitude: true, locationCapturedAt: true, createdAt: true,
          primaryVillage: { select: { name: true, nameBn: true, union: { select: { ...area.select, upazila: { select: { ...area.select, district: area } } } } } },
          site: { select: { name: true, locationLabel: true, line1: true, villageName: true } },
        },
      },
      doctorProfile: { select: { id: true, displayName: true, specialization: true, licenseNumber: true, providerStatus: true, verifiedAt: true, ratingAvg: true, ratingCount: true, profilePhotoUrl: true, createdAt: true } },
      aiTechnicianProfile: { select: { id: true, displayName: true, certification: true, providerStatus: true, verifiedAt: true, ratingAvg: true, ratingCount: true, createdAt: true } },
      healthWorkerProfile: { select: { id: true, displayName: true, certification: true, providerStatus: true, verifiedAt: true, ratingAvg: true, ratingCount: true, profilePhotoUrl: true, createdAt: true } },
      organizationMemberships: { select: { id: true, orgRole: true, isActive: true, createdAt: true, organization: { select: { id: true, type: true, nameBn: true, nameEn: true, status: true } } } },
    },
  });
  const masked = actor.role === 'SUPPORT';
  const c = u.customerProfile;
  const none = Promise.resolve(0);
  const [
    farms, animals, flocks, serviceRequests, aiRequests, consultations, shopOrders, pdOrders, tickets, openTickets, complaints, violations,
    unread, activeSessions, wallet, lastSession, farmJobs, assignedWork, doctorCalls, earnings, spent, lockedBy,
  ] = await Promise.all([
    customerId ? db.farm.count({ where: { customerId, active: true } }) : none,
    customerId ? db.animal.count({ where: { ownerId: customerId, deletedAt: null } }) : none,
    customerId ? db.flock.count({ where: { customerId, deletedAt: null } }) : none,
    customerId ? db.serviceRequest.count({ where: { customerId } }) : none,
    db.aiServiceRequest.count({ where: { customerUserId: userId } }),
    db.telemedConsultation.count({ where: { patientUserId: userId } }),
    db.shopOrder.count({ where: { userId } }),
    db.pdProductOrder.count({ where: { userId } }),
    db.supportTicket.count({ where: { requesterUserId: userId } }),
    db.supportTicket.count({ where: { requesterUserId: userId, status: { notIn: ['RESOLVED', 'CLOSED'] } } }),
    customerId ? db.complaint.count({ where: { customerId } }) : none,
    db.contactViolation.count({ where: { userId } }),
    db.notification.count({ where: { userId, readAt: null } }),
    db.userSession.count({ where: { userId, status: 'ACTIVE', expiresAt: { gt: now } } }),
    db.walletAccount.findUnique({ where: { userId }, select: { balanceBdt: true } }),
    db.userSession.findFirst({ where: { userId }, orderBy: { lastSeenAt: 'desc' }, select: { lastSeenAt: true, channel: true } }),
    customerId
      ? db.farmMember.findMany({ where: { customerId }, take: 20, orderBy: { createdAt: 'desc' }, select: { id: true, role: true, status: true, createdAt: true, farm: { select: { id: true, name: true, type: true } } } })
      : Promise.resolve([]),
    keys.doctorProfileId || keys.technicianProfileId
      ? db.serviceRequest.count({ where: { OR: [
          ...(keys.doctorProfileId ? [{ assignedDoctorId: keys.doctorProfileId }] : []),
          ...(keys.technicianProfileId ? [{ assignedTechnicianId: keys.technicianProfileId }] : []),
        ] } })
      : none,
    keys.doctorProfileId ? db.telemedConsultation.count({ where: { doctorUserId: userId } }) : none,
    keys.doctorProfileId ? db.telemedDoctorEarning.aggregate({ where: { doctorUserId: userId }, _sum: { amountPoisha: true } }) : Promise.resolve(null),
    db.shopOrder.aggregate({ where: { userId, status: 'DELIVERED' }, _sum: { totalBdt: true } }),
    u.lockedById ? db.user.findUnique({ where: { id: u.lockedById }, select: { email: true, adminProfile: { select: { displayName: true } } } }) : Promise.resolve(null),
  ]);

  // One audit row per look, not one per tab: repeated loads within ten minutes are the same look.
  const seen = await db.adminAuditEvent.findFirst({
    where: { actorUserId: actor.id, createdAt: { gte: new Date(now.getTime() - VIEW_AUDIT_WINDOW_MS) }, action: 'CUSTOMER_PROFILE_VIEWED', targetId: userId },
    select: { id: true },
  });
  if (!seen) await deps.audit({ actorUserId: actor.id, actorRole: actor.role, action: 'CUSTOMER_PROFILE_VIEWED', targetType: 'User', targetId: userId });

  const village = c?.primaryVillage;
  const provider = (kind: string, p: { id: string; displayName: string | null; providerStatus: string; verifiedAt: Date | null; ratingAvg: unknown; ratingCount: number; createdAt: Date } | null, title: string | null) =>
    p ? [{ kind, profileId: p.id, name: masked ? maskName(p.displayName) : p.displayName, title, status: p.providerStatus, verifiedAt: iso(p.verifiedAt), rating: String(p.ratingAvg), ratingCount: p.ratingCount, createdAt: p.createdAt.toISOString() }] : [];
  const target = checkAccountTarget(actor, u);
  const isAdmin = !masked;
  const status = displayStatus(u.status, u.lockedUntil);

  return good({
    id: u.id,
    customerId,
    name: masked ? maskName(accountName(u)) || null : accountName(u),
    email: masked ? maskEmail(u.email) || null : u.email,
    phone: masked ? maskPhone(u.phone) || null : u.phone,
    masked,
    photoUrl: masked ? null : (c?.profilePhotoUrl ?? u.doctorProfile?.profilePhotoUrl ?? u.healthWorkerProfile?.profilePhotoUrl ?? null),
    role: u.role,
    accountKinds: accountKinds(u),
    status,
    lockedUntil: iso(u.lockedUntil),
    lockReason: u.lockReason,
    lockedBy: lockedBy ? (lockedBy.adminProfile?.displayName ?? lockedBy.email) : null,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
    lastSeenAt: iso(lastSession?.lastSeenAt),
    lastChannel: lastSession?.channel ?? null,
    profile: c
      ? {
          displayName: masked ? maskName(c.displayName) : c.displayName,
          locale: c.locale,
          completedAt: iso(c.profileCompletedAt),
          villageName: c.primaryVillageName,
          area: village
            ? {
                bn: [village, village.union, village.union.upazila, village.union.upazila.district].map((a) => a.nameBn ?? a.name).join(', '),
                en: [village, village.union, village.union.upazila, village.union.upazila.district].map((a) => a.name).join(', '),
              }
            : null,
          // Exact coordinates are a home address; support does not need them.
          location: !masked && c.latitude != null && c.longitude != null ? { lat: c.latitude, lng: c.longitude, at: iso(c.locationCapturedAt) } : null,
          farmSite: c.site ? { name: c.site.name, address: [c.site.line1, c.site.villageName, c.site.locationLabel].filter(Boolean).join(', ') || null } : null,
        }
      : null,
    accounts: [
      ...provider('DOCTOR', u.doctorProfile, u.doctorProfile?.specialization ?? null),
      ...provider('AI_TECHNICIAN', u.aiTechnicianProfile, u.aiTechnicianProfile?.certification ?? null),
      ...provider('HEALTH_WORKER', u.healthWorkerProfile, u.healthWorkerProfile?.certification ?? null),
    ],
    organizations: u.organizationMemberships.map((m) => ({ id: m.organization.id, nameBn: m.organization.nameBn, nameEn: m.organization.nameEn, type: m.organization.type, status: m.organization.status, role: m.orgRole, active: m.isActive, createdAt: m.createdAt.toISOString() })),
    farmJobs: farmJobs.map((m) => ({ id: m.id, role: m.role, status: m.status, farm: m.farm.name, farmType: m.farm.type, createdAt: m.createdAt.toISOString() })),
    counts: {
      farms, animals, flocks, services: serviceRequests + aiRequests, consultations, orders: shopOrders + pdOrders, tickets, openTickets, complaints, violations,
      unread, activeSessions, work: assignedWork + doctorCalls,
    },
    money: {
      walletBdt: wallet?.balanceBdt.toString() ?? null,
      shopSpentBdt: spent._sum.totalBdt?.toString() ?? '0',
      earnedBdt: earnings ? String(Number(earnings._sum.amountPoisha ?? 0n) / 100) : null,
    },
    can: {
      edit: isAdmin && target.ok && u.status !== 'DELETED',
      lock: target.ok && status === 'ACTIVE',
      suspend: isAdmin && target.ok && (status === 'ACTIVE' || status === 'LOCKED'),
      unlock: target.ok && (status === 'LOCKED' || (isAdmin && status === 'SUSPENDED')),
      signOut: target.ok && activeSessions > 0,
      revealPhone: masked && target.ok && !!u.phone,
      seePrivate: isAdmin,
    },
  });
}

// ---- changes ---------------------------------------------------------------------------------------------------------

const emptyToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
const editSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120).optional(),
    villageName: z.preprocess(emptyToNull, z.string().trim().max(120).nullable()).optional(),
    email: z.preprocess(emptyToNull, z.string().trim().toLowerCase().email().max(200).nullable()).optional(),
    phone: z.preprocess(emptyToNull, z.string().trim().max(20).nullable()).optional(),
    reason: z.string(),
  })
  .strict();

/** ADMIN only. Email and phone are how the person signs in, so changing one ends every open session. */
export async function editAccount(actor: SupportActor, id: string, input: unknown, deps = accountDeps()): Result<{ changed: string[]; signedOut: boolean }> {
  if (actor.role === 'SUPPORT') return fail(403, 'FORBIDDEN', 'তথ্য সম্পাদনা শুধু অ্যাডমিন করতে পারে।');
  const p = editSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', `${p.error.issues[0]?.path.join('.') ?? ''}: তথ্যটি ঠিক নয়।`);
  const r = checkReason(p.data.reason);
  if (!r.ok) return fail(422, r.code, r.message);
  const keys = await resolveAccount(id, deps.db);
  if (!keys) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const target = checkAccountTarget(actor, { id: keys.userId, role: keys.role });
  if (!target.ok) return fail(403, target.code, target.message);

  const before = await deps.db.user.findUniqueOrThrow({
    where: { id: keys.userId },
    select: { email: true, phone: true, status: true, customerProfile: { select: { displayName: true, primaryVillageName: true } } },
  });
  if (before.status === 'DELETED') return fail(409, 'NOT_ACTIVE', 'মুছে ফেলা অ্যাকাউন্ট সম্পাদনা করা যায় না।');

  const d = p.data;
  let phone = before.phone;
  if (d.phone !== undefined) {
    phone = d.phone === null ? null : normalizeBdMobilePhone(d.phone);
    if (d.phone !== null && !phone) return fail(422, 'INVALID_PHONE', 'সঠিক বাংলাদেশি মোবাইল নম্বর দিন।');
    // The same number in another spelling is not a change.
    if (phone && before.phone && normalizeBdMobilePhone(before.phone) === phone) phone = before.phone;
  }
  const email = d.email === undefined ? before.email : d.email;
  if (!email && !phone) return fail(422, 'NO_SIGN_IN', 'ইমেইল বা ফোন, অন্তত একটি থাকতে হবে; না হলে ব্যবহারকারী লগইন করতে পারবেন না।');
  if (!before.customerProfile && (d.displayName !== undefined || d.villageName !== undefined)) {
    return fail(409, 'NO_CUSTOMER_PROFILE', 'এই অ্যাকাউন্টের কাস্টমার প্রোফাইল নেই; নাম তার সেবাদাতা প্রোফাইল থেকে বদলাতে হবে।');
  }

  const userData = { ...(email !== before.email ? { email } : {}), ...(phone !== before.phone ? { phone } : {}) };
  const old = before.customerProfile;
  const profileData = {
    ...(d.displayName !== undefined && d.displayName !== old?.displayName ? { displayName: d.displayName } : {}),
    ...(d.villageName !== undefined && d.villageName !== old?.primaryVillageName ? { primaryVillageName: d.villageName } : {}),
  };
  const changed = [...Object.keys(userData), ...Object.keys(profileData)];
  if (changed.length === 0) return fail(409, 'NO_CHANGE', 'কোনো তথ্য বদলানো হয়নি।');

  // Sign-in details of two people must never collide, whatever spelling the number was stored in.
  if (userData.phone) {
    const n = userData.phone;
    const taken = await deps.db.user.findFirst({ where: { phone: { in: [n, `+${n}`, n.slice(2), n.slice(3)] }, id: { not: keys.userId } }, select: { id: true } });
    if (taken) return fail(409, 'PHONE_TAKEN', 'এই ফোন নম্বর অন্য অ্যাকাউন্টে আছে।');
  }
  const signedOut = Object.keys(userData).length > 0;
  const now = deps.now();
  try {
    await deps.db.$transaction([
      ...(signedOut ? [deps.db.user.update({ where: { id: keys.userId }, data: userData })] : []),
      ...(Object.keys(profileData).length ? [deps.db.customerProfile.update({ where: { userId: keys.userId }, data: profileData })] : []),
      ...(signedOut ? endSessions(deps.db, keys.userId, 'admin_contact_change', now) : []),
    ]);
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return fail(409, 'ALREADY_USED', 'এই ইমেইল বা ফোন অন্য অ্যাকাউন্টে আছে।');
    throw e;
  }
  // The log keeps which fields changed and masked contact values, never the full number or address.
  await deps.audit({
    actorUserId: actor.id, actorRole: actor.role, action: 'CUSTOMER_PROFILE_EDITED', targetType: 'User', targetId: keys.userId, reason: r.value,
    before: { fields: changed, email: maskEmail(before.email), phone: maskPhone(before.phone) },
    after: { email: maskEmail(email), phone: maskPhone(phone), signedOut },
  });
  return good({ changed, signedOut });
}

function endSessions(db: PrismaClient, userId: string, reason: string, now: Date) {
  return [
    db.userSession.updateMany({ where: { userId, status: 'ACTIVE' }, data: { status: 'REVOKED', revokedAt: now, revokedReason: reason } }),
    db.refreshToken.updateMany({ where: { userId, revoked: false }, data: { revoked: true, revokedAt: now } }),
  ];
}

/** Ends every open session (lost phone, shared password). The account itself stays usable. */
export async function signOutAccount(actor: SupportActor, id: string, input: unknown, deps = accountDeps()): Result<{ sessions: number }> {
  const r = checkReason((input as { reason?: unknown } | null)?.reason);
  if (!r.ok) return fail(422, r.code, r.message);
  const keys = await resolveAccount(id, deps.db);
  if (!keys) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const target = checkAccountTarget(actor, { id: keys.userId, role: keys.role });
  if (!target.ok) return fail(403, target.code, target.message);
  const [sessions] = await deps.db.$transaction(endSessions(deps.db, keys.userId, 'admin_sign_out', deps.now()));
  await deps.audit({ actorUserId: actor.id, actorRole: actor.role, action: 'CUSTOMER_SIGNED_OUT', targetType: 'User', targetId: keys.userId, reason: r.value, after: { sessions: sessions?.count ?? 0 } });
  return good({ sessions: sessions?.count ?? 0 });
}
