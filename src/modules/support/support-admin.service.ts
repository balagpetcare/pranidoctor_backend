/**
 * Internal Support workspace (admin panel, `/admin/support`).
 *
 *  - One ticket system for every requester type (farmer, doctor, AI technician, health worker, organisation).
 *  - Support may answer, note, assign to itself, escalate and TEMP-lock (max 72 h, auto-lifts). Only ADMIN suspends
 *    permanently, resolves escalated tickets, or touches staff accounts.
 *  - Every sensitive action writes an `AdminAuditEvent` (append-only). Responses carry masked phone/email; the full
 *    phone is shown only by an explicit, reasoned, audited action.
 *  - Support never sees prescriptions, clinical notes, tokens, sessions' raw ids or password data.
 *
 * Capabilities (who may call what) are enforced at the route by `assertAdminCan`; this module enforces the
 * business rules in `support-policy.ts` on top.
 */
import { z } from 'zod';

import type { Prisma, PrismaClient } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { maskEmail, maskName, maskPhone } from '../portal/masking.js';
import type { SvcFail, SvcOk } from '../portal/organization.service.js';
import { recordAdminAudit, type AdminAuditInput } from '../portal/portal-audit.js';

import {
  VIEW_AS_MINUTES,
  canSuspend,
  canWriteOnTicket,
  checkAccountTarget,
  checkLockHours,
  checkReason,
  checkStatusChange,
  checkUnlock,
  slaDueAt,
  type SupportRole,
  type TicketPriority,
  type TicketStatus,
} from './support-policy.js';

export type SupportActor = { id: string; role: SupportRole };
export type SupportDb = Pick<
  PrismaClient,
  | 'user'
  | 'userSession'
  | 'refreshToken'
  | 'supportTicket'
  | 'supportTicketMessage'
  | 'supportTicketNote'
  | 'notification'
  | 'complaint'
  | 'serviceDispute'
  | 'contactViolation'
  | 'aiTechnicianComplaint'
>;
export type SupportDeps = { db: SupportDb; audit: (i: AdminAuditInput) => Promise<void>; now: () => Date };

export const defaultSupportDeps = (): SupportDeps => ({
  db: getPrisma() as unknown as SupportDb,
  audit: recordAdminAudit,
  now: () => new Date(),
});

const fail = (status: number, code: string, message: string): SvcFail => ({ ok: false, status, code, message });
const good = <T>(value: T): SvcOk<T> => ({ ok: true, value });
type R<T> = Promise<SvcOk<T> | SvcFail>;

const STAFF_ROLES = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
const REQUESTER_BY_ROLE: Record<string, 'FARMER' | 'DOCTOR' | 'AI_TECHNICIAN' | 'HEALTH_WORKER' | 'ORGANIZATION'> = {
  CUSTOMER: 'FARMER',
  DOCTOR: 'DOCTOR',
  AI_TECHNICIAN: 'AI_TECHNICIAN',
  HEALTH_WORKER: 'HEALTH_WORKER',
  ORG_USER: 'ORGANIZATION',
};

// ---- shared helpers ------------------------------------------------------------------------------------------------

type UserLite = {
  id: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
  lockedUntil: Date | null;
  customerProfile?: { displayName: string } | null;
  doctorProfile?: { displayName: string | null } | null;
  adminProfile?: { displayName: string | null } | null;
};

const USER_LITE_SELECT = {
  id: true,
  email: true,
  phone: true,
  role: true,
  status: true,
  lockedUntil: true,
  customerProfile: { select: { displayName: true } },
  doctorProfile: { select: { displayName: true } },
  adminProfile: { select: { displayName: true } },
} as const;

const rawName = (u: UserLite): string | null =>
  u.customerProfile?.displayName ?? u.doctorProfile?.displayName ?? u.adminProfile?.displayName ?? null;

/** Masked identity for lists and details. Staff names are shown in full (they are colleagues, not data subjects). */
export function maskedParty(u: UserLite | null | undefined) {
  if (!u) return null;
  const staff = STAFF_ROLES.includes(u.role);
  const name = rawName(u);
  return {
    userId: u.id,
    role: u.role,
    status: u.status,
    label: staff ? (name ?? u.email) : name ? maskName(name) : maskEmail(u.email),
    email: staff ? u.email : maskEmail(u.email),
    phone: staff ? (u.phone ?? '') : maskPhone(u.phone),
  };
}

async function notifyRequester(db: SupportDb, userId: string | null, title: string, ticketId: string): Promise<void> {
  if (!userId) return;
  try {
    // Never put ticket text in a notification: it can be shown on a lock screen.
    await db.notification.create({
      data: { userId, title, body: 'বিস্তারিত দেখতে অ্যাপের সাপোর্ট অংশে যান।', type: 'SYSTEM', metadataJson: { kind: 'support_ticket', ticketId } },
    });
  } catch (e) {
    console.error('[support] notify failed', e);
  }
}

async function revokeAllSessions(db: SupportDb, userId: string, reason: string, now: Date): Promise<void> {
  await db.userSession.updateMany({
    where: { userId, status: 'ACTIVE' },
    data: { status: 'REVOKED', revokedAt: now, revokedReason: reason },
  });
  await db.refreshToken.updateMany({ where: { userId, revoked: false }, data: { revoked: true, revokedAt: now } });
}

// ---- tickets -------------------------------------------------------------------------------------------------------

const TICKET_STATUS = ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'] as const;
const TICKET_PRIORITY = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
const TICKET_CATEGORY = ['ACCOUNT', 'BILLING', 'TECHNICAL', 'ANIMAL_HEALTH', 'APP_USAGE', 'OTHER'] as const;
const REQUESTER_TYPES = ['FARMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER', 'ORGANIZATION'] as const;

/** Query-string switch: only '1' or 'true' turns it on ('0', '' and anything else are off). */
const flag = z.preprocess((v) => v === true || v === '1' || v === 'true', z.boolean());

export const listQuerySchema = z.object({
  status: z.enum(TICKET_STATUS).optional(),
  priority: z.enum(TICKET_PRIORITY).optional(),
  category: z.enum(TICKET_CATEGORY).optional(),
  requesterType: z.enum(REQUESTER_TYPES).optional(),
  /** 'me' | 'none' | a staff user id */
  assignee: z.string().trim().max(60).optional(),
  escalated: flag,
  overdue: flag,
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const ticketListInclude = {
  customer: { select: { displayName: true } },
  assignee: { select: { id: true, email: true, adminProfile: { select: { displayName: true } } } },
} as const;

const isOverdue = (t: { slaDueAt: Date | null; firstResponseAt: Date | null; status: string }, now: Date): boolean =>
  !!t.slaDueAt && !t.firstResponseAt && t.slaDueAt.getTime() < now.getTime() && t.status !== 'CLOSED' && t.status !== 'RESOLVED';

export async function listTickets(actor: SupportActor, input: unknown, deps = defaultSupportDeps()): R<{
  items: unknown[];
  total: number;
  page: number;
  limit: number;
}> {
  const p = listQuerySchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid input');
  const q = p.data;
  const now = deps.now();
  const and: Prisma.SupportTicketWhereInput[] = [];
  if (q.status) and.push({ status: q.status });
  if (q.priority) and.push({ priority: q.priority });
  if (q.category) and.push({ category: q.category });
  if (q.requesterType) and.push({ requesterType: q.requesterType });
  if (q.assignee === 'me') and.push({ assigneeId: actor.id });
  else if (q.assignee === 'none') and.push({ assigneeId: null });
  else if (q.assignee) and.push({ assigneeId: q.assignee });
  if (q.escalated) and.push({ escalatedToRole: { not: null } });
  if (q.overdue) and.push({ slaDueAt: { lt: now }, firstResponseAt: null, status: { notIn: ['RESOLVED', 'CLOSED'] } });
  if (q.q) and.push({ OR: [{ subject: { contains: q.q, mode: 'insensitive' } }, { id: q.q }] });
  const where: Prisma.SupportTicketWhereInput = and.length ? { AND: and } : {};

  const [total, rows] = await Promise.all([
    deps.db.supportTicket.count({ where }),
    deps.db.supportTicket.findMany({
      where,
      orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      include: ticketListInclude,
    }),
  ]);
  const ids = [...new Set(rows.map((r) => r.requesterUserId).filter((x): x is string => !!x))];
  const users = ids.length
    ? await deps.db.user.findMany({ where: { id: { in: ids } }, select: USER_LITE_SELECT })
    : [];
  const byId = new Map(users.map((u) => [u.id, u as unknown as UserLite]));
  const items = rows.map((t) => ({
    id: t.id,
    subject: t.subject,
    category: t.category,
    priority: t.priority,
    status: t.status,
    requesterType: t.requesterType,
    requester: maskedParty(t.requesterUserId ? (byId.get(t.requesterUserId) ?? null) : null),
    assignee: t.assignee ? { id: t.assignee.id, label: t.assignee.adminProfile?.displayName ?? t.assignee.email } : null,
    escalatedToRole: t.escalatedToRole,
    slaDueAt: t.slaDueAt?.toISOString() ?? null,
    overdue: isOverdue(t, now),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }));
  return good({ items, total, page: q.page, limit: q.limit });
}

export async function getTicket(actor: SupportActor, id: string, deps = defaultSupportDeps()): R<unknown> {
  void actor;
  const t = await deps.db.supportTicket.findUnique({
    where: { id },
    include: {
      assignee: { select: { id: true, email: true, adminProfile: { select: { displayName: true } } } },
      messages: { orderBy: { createdAt: 'asc' }, include: { attachments: true } },
      notes: { orderBy: { createdAt: 'asc' } },
      attachments: true,
    },
  });
  if (!t) return fail(404, 'NOT_FOUND', 'টিকেট পাওয়া যায়নি।');
  const authorIds = [...new Set(t.notes.map((n) => n.authorUserId))];
  const ids = [...new Set([...(t.requesterUserId ? [t.requesterUserId] : []), ...authorIds])];
  const users = await deps.db.user.findMany({ where: { id: { in: ids } }, select: USER_LITE_SELECT });
  const byId = new Map(users.map((u) => [u.id, u as unknown as UserLite]));
  const now = deps.now();
  return good({
    id: t.id,
    subject: t.subject,
    description: t.description,
    category: t.category,
    priority: t.priority,
    status: t.status,
    requesterType: t.requesterType,
    requester: maskedParty(t.requesterUserId ? (byId.get(t.requesterUserId) ?? null) : null),
    assignee: t.assignee ? { id: t.assignee.id, label: t.assignee.adminProfile?.displayName ?? t.assignee.email } : null,
    escalatedToRole: t.escalatedToRole,
    escalatedAt: t.escalatedAt?.toISOString() ?? null,
    resolution: t.resolution,
    slaDueAt: t.slaDueAt?.toISOString() ?? null,
    firstResponseAt: t.firstResponseAt?.toISOString() ?? null,
    overdue: isOverdue(t, now),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    closedAt: t.closedAt?.toISOString() ?? null,
    messages: t.messages.map((m) => ({
      id: m.id,
      authorType: m.authorType,
      body: m.body,
      createdAt: m.createdAt.toISOString(),
      attachments: m.attachments.map((a) => ({ id: a.id, fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, downloadUrl: a.downloadUrl })),
    })),
    notes: t.notes.map((n) => ({
      id: n.id,
      body: n.body,
      createdAt: n.createdAt.toISOString(),
      author: maskedParty(byId.get(n.authorUserId) ?? null)?.label ?? null,
    })),
  });
}

export const createTicketSchema = z.object({
  requesterUserId: z.string().trim().min(1).max(60),
  category: z.enum(TICKET_CATEGORY),
  priority: z.enum(TICKET_PRIORITY).default('MEDIUM'),
  subject: z.string().trim().min(3).max(200),
  description: z.string().trim().min(5).max(5000),
});

/** A staff member opens a ticket on behalf of a user (phone call, WhatsApp, a doctor or technician without the app flow). */
export async function createTicket(actor: SupportActor, input: unknown, deps = defaultSupportDeps()): R<{ id: string }> {
  const p = createTicketSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid input');
  const d = p.data;
  const user = await deps.db.user.findUnique({
    where: { id: d.requesterUserId },
    select: { id: true, role: true, customerProfile: { select: { id: true } } },
  });
  if (!user) return fail(404, 'USER_NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const type = REQUESTER_BY_ROLE[user.role];
  if (!type) return fail(422, 'INVALID_REQUESTER', 'এই ধরনের অ্যাকাউন্টের জন্য টিকেট খোলা যায় না।');
  const now = deps.now();
  const t = await deps.db.supportTicket.create({
    data: {
      customerId: user.customerProfile?.id ?? null,
      requesterUserId: user.id,
      requesterType: type,
      category: d.category,
      priority: d.priority,
      subject: d.subject,
      description: d.description,
      status: 'OPEN',
      slaDueAt: slaDueAt(d.priority, now),
      messages: { create: { authorType: 'SYSTEM', body: d.description } },
    },
    select: { id: true },
  });
  await deps.audit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SUPPORT_TICKET_CREATED',
    targetType: 'SupportTicket',
    targetId: t.id,
    after: { requesterType: type, category: d.category, priority: d.priority },
  });
  return good({ id: t.id });
}

type TicketRow = {
  id: string;
  status: string;
  priority: string;
  assigneeId: string | null;
  escalatedToRole: string | null;
  requesterUserId: string | null;
  firstResponseAt: Date | null;
};
const TICKET_SELECT = { id: true, status: true, priority: true, assigneeId: true, escalatedToRole: true, requesterUserId: true, firstResponseAt: true } as const;

async function loadTicket(deps: SupportDeps, id: string): Promise<TicketRow | null> {
  return (await deps.db.supportTicket.findUnique({ where: { id }, select: TICKET_SELECT })) as TicketRow | null;
}

const bodySchema = z.object({ body: z.string().trim().min(1).max(5000) });

export async function replyToTicket(actor: SupportActor, id: string, input: unknown, deps = defaultSupportDeps()): R<{ messageId: string }> {
  const p = bodySchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'উত্তর খালি হতে পারে না।');
  const t = await loadTicket(deps, id);
  if (!t) return fail(404, 'NOT_FOUND', 'টিকেট পাওয়া যায়নি।');
  const w = canWriteOnTicket(t.status as TicketStatus);
  if (!w.ok) return fail(409, w.code, w.message);
  const now = deps.now();
  const msg = await deps.db.supportTicketMessage.create({ data: { ticketId: id, authorType: 'SUPPORT', body: p.data.body }, select: { id: true } });
  await deps.db.supportTicket.update({
    where: { id },
    data: {
      status: t.status === 'OPEN' || t.status === 'IN_PROGRESS' ? 'WAITING_CUSTOMER' : (t.status as TicketStatus),
      firstResponseAt: t.firstResponseAt ?? now,
      assigneeId: t.assigneeId ?? actor.id,
    },
  });
  await notifyRequester(deps.db, t.requesterUserId, 'সাপোর্ট থেকে নতুন উত্তর এসেছে', id);
  await deps.audit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SUPPORT_TICKET_REPLIED',
    targetType: 'SupportTicket',
    targetId: id,
    after: { messageId: msg.id, length: p.data.body.length, firstResponse: !t.firstResponseAt },
  });
  return good({ messageId: msg.id });
}

export async function addNote(actor: SupportActor, id: string, input: unknown, deps = defaultSupportDeps()): R<{ noteId: string }> {
  const p = bodySchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'নোট খালি হতে পারে না।');
  const t = await loadTicket(deps, id);
  if (!t) return fail(404, 'NOT_FOUND', 'টিকেট পাওয়া যায়নি।');
  const n = await deps.db.supportTicketNote.create({ data: { ticketId: id, authorUserId: actor.id, body: p.data.body }, select: { id: true } });
  await deps.audit({ actorUserId: actor.id, actorRole: actor.role, action: 'SUPPORT_TICKET_NOTE', targetType: 'SupportTicket', targetId: id, after: { noteId: n.id } });
  return good({ noteId: n.id });
}

const assignSchema = z.object({ assigneeId: z.string().trim().min(1).max(60).nullable() });

/** SUPPORT may take a ticket for itself or release its own; ADMIN may assign to any active staff member. */
export async function assignTicket(actor: SupportActor, id: string, input: unknown, deps = defaultSupportDeps()): R<{ assigneeId: string | null }> {
  const p = assignSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'অ্যাসাইনি ঠিক নয়।');
  const t = await loadTicket(deps, id);
  if (!t) return fail(404, 'NOT_FOUND', 'টিকেট পাওয়া যায়নি।');
  const to = p.data.assigneeId;
  const isAdmin = actor.role !== 'SUPPORT';
  if (!isAdmin) {
    const takingForSelf = to === actor.id;
    const releasingOwn = to === null && t.assigneeId === actor.id;
    if (!takingForSelf && !releasingOwn) return fail(403, 'FORBIDDEN', 'সাপোর্ট শুধু নিজের নামে টিকেট নিতে বা নিজেরটি ছাড়তে পারে।');
    if (takingForSelf && t.assigneeId && t.assigneeId !== actor.id) return fail(409, 'ALREADY_ASSIGNED', 'টিকেটটি অন্যের নামে আছে; অ্যাডমিন পুনঃবণ্টন করবে।');
  }
  if (to) {
    const staff = await deps.db.user.findUnique({ where: { id: to }, select: { id: true, role: true, status: true } });
    if (!staff || !STAFF_ROLES.includes(staff.role) || staff.status !== 'ACTIVE') return fail(422, 'INVALID_ASSIGNEE', 'শুধু সক্রিয় স্টাফকে দেওয়া যায়।');
  }
  await deps.db.supportTicket.update({ where: { id }, data: { assigneeId: to, ...(to && t.status === 'OPEN' ? { status: 'IN_PROGRESS' } : {}) } });
  await deps.audit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SUPPORT_TICKET_ASSIGNED',
    targetType: 'SupportTicket',
    targetId: id,
    before: { assigneeId: t.assigneeId },
    after: { assigneeId: to },
  });
  return good({ assigneeId: to });
}

const statusSchema = z.object({ status: z.enum(TICKET_STATUS), resolution: z.string().trim().max(2000).optional() });

export async function changeTicketStatus(actor: SupportActor, id: string, input: unknown, deps = defaultSupportDeps()): R<{ status: string }> {
  const p = statusSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'অবস্থা ঠিক নয়।');
  const t = await loadTicket(deps, id);
  if (!t) return fail(404, 'NOT_FOUND', 'টিকেট পাওয়া যায়নি।');
  const to = p.data.status;
  const v = checkStatusChange(t.status as TicketStatus, to, actor.role, !!t.escalatedToRole, p.data.resolution);
  if (!v.ok) return fail(409, v.code, v.message);
  const now = deps.now();
  const closing = to === 'RESOLVED' || to === 'CLOSED';
  await deps.db.supportTicket.update({
    where: { id },
    data: {
      status: to,
      closedAt: to === 'CLOSED' ? now : null,
      ...(closing ? { resolution: p.data.resolution?.trim() ?? null } : {}),
      firstResponseAt: t.firstResponseAt ?? (closing ? now : null),
    },
  });
  if (closing && p.data.resolution) {
    // The requester should learn the outcome in the app's own thread.
    await deps.db.supportTicketMessage.create({ data: { ticketId: id, authorType: 'SUPPORT', body: p.data.resolution.trim() } });
    await notifyRequester(deps.db, t.requesterUserId, 'আপনার সাপোর্ট টিকেটের সমাধান হয়েছে', id);
  }
  await deps.audit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SUPPORT_TICKET_STATUS',
    targetType: 'SupportTicket',
    targetId: id,
    before: { status: t.status },
    after: { status: to },
  });
  return good({ status: to });
}

const escalateSchema = z.object({ reason: z.string() });

/** Hands a ticket to ADMIN. The reason is stored as an internal note so the admin sees why. */
export async function escalateTicket(actor: SupportActor, id: string, input: unknown, deps = defaultSupportDeps()): R<{ escalatedToRole: string }> {
  const p = escalateSchema.safeParse(input);
  const r = checkReason(p.success ? p.data.reason : '');
  if (!r.ok) return fail(422, r.code, r.message);
  const t = await loadTicket(deps, id);
  if (!t) return fail(404, 'NOT_FOUND', 'টিকেট পাওয়া যায়নি।');
  if (t.status === 'CLOSED') return fail(409, 'CLOSED_TICKET', 'বন্ধ টিকেট অ্যাডমিনের কাছে পাঠানো যায় না।');
  if (t.escalatedToRole) return fail(409, 'ALREADY_ESCALATED', 'টিকেট আগেই অ্যাডমিনের কাছে পাঠানো হয়েছে।');
  const now = deps.now();
  await deps.db.supportTicket.update({
    where: { id },
    data: { escalatedToRole: 'ADMIN', escalatedAt: now, ...(t.status === 'OPEN' ? { status: 'IN_PROGRESS' } : {}), priority: t.priority === 'LOW' || t.priority === 'MEDIUM' ? 'HIGH' : (t.priority as TicketPriority) },
  });
  await deps.db.supportTicketNote.create({ data: { ticketId: id, authorUserId: actor.id, body: `[অ্যাডমিনের কাছে পাঠানো] ${r.value}` } });
  await deps.audit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SUPPORT_TICKET_ESCALATED',
    targetType: 'SupportTicket',
    targetId: id,
    reason: r.value,
    before: { priority: t.priority, status: t.status },
    after: { escalatedToRole: 'ADMIN' },
  });
  return good({ escalatedToRole: 'ADMIN' });
}

// ---- dashboard and unified cases -----------------------------------------------------------------------------------

export async function dashboard(actor: SupportActor, deps = defaultSupportDeps()): R<Record<string, number>> {
  void actor;
  const now = deps.now();
  const live = { status: { notIn: ['RESOLVED', 'CLOSED'] as TicketStatus[] } };
  const [open, highUrgent, unassigned, escalated, overdue, waiting, mine, locked, suspended, openComplaints, openDisputes, pendingViolations] = await Promise.all([
    deps.db.supportTicket.count({ where: live }),
    deps.db.supportTicket.count({ where: { ...live, priority: { in: ['HIGH', 'URGENT'] } } }),
    deps.db.supportTicket.count({ where: { ...live, assigneeId: null } }),
    deps.db.supportTicket.count({ where: { ...live, escalatedToRole: { not: null } } }),
    deps.db.supportTicket.count({ where: { ...live, slaDueAt: { lt: now }, firstResponseAt: null } }),
    deps.db.supportTicket.count({ where: { status: 'WAITING_CUSTOMER' } }),
    deps.db.supportTicket.count({ where: { ...live, assigneeId: actor.id } }),
    deps.db.user.count({ where: { status: 'SUSPENDED', lockedUntil: { not: null } } }),
    deps.db.user.count({ where: { status: 'SUSPENDED', lockedUntil: null } }),
    deps.db.complaint.count({ where: { status: { in: ['OPEN', 'IN_REVIEW'] } } }),
    deps.db.serviceDispute.count({ where: { status: 'OPEN' } }),
    deps.db.contactViolation.count({ where: { status: { in: ['OPEN', 'PENDING_REVIEW'] } } }),
  ]);
  return good({ open, highUrgent, unassigned, escalated, overdue, waiting, mine, lockedTemporarily: locked, suspended, openComplaints, openDisputes, pendingViolations });
}

export type CaseKind = 'TICKET' | 'COMPLAINT' | 'DISPUTE' | 'CONTACT_VIOLATION' | 'AI_TECHNICIAN_COMPLAINT';
export type CaseRow = { kind: CaseKind; id: string; title: string; status: string; createdAt: string };

/**
 * One list over the four complaint streams plus tickets. Read-only; the underlying models are unchanged.
 * Each source is limited to `limit` newest rows, merged by date: this is a triage view, not an export.
 */
export async function unifiedCases(actor: SupportActor, input: { onlyOpen?: boolean; limit?: number }, deps = defaultSupportDeps()): R<CaseRow[]> {
  void actor;
  const limit = Math.min(Math.max(input.limit ?? 30, 1), 100);
  const open = input.onlyOpen !== false;
  const [tickets, complaints, disputes, violations, aiComplaints] = await Promise.all([
    deps.db.supportTicket.findMany({ where: open ? { status: { notIn: ['RESOLVED', 'CLOSED'] } } : {}, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, subject: true, status: true, createdAt: true } }),
    deps.db.complaint.findMany({ where: open ? { status: { in: ['OPEN', 'IN_REVIEW'] } } : {}, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, status: true, createdAt: true } }),
    deps.db.serviceDispute.findMany({ where: open ? { status: 'OPEN' } : {}, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, status: true, createdAt: true } }),
    deps.db.contactViolation.findMany({ where: open ? { status: { in: ['OPEN', 'PENDING_REVIEW'] } } : {}, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, source: true, kinds: true, status: true, createdAt: true } }),
    deps.db.aiTechnicianComplaint.findMany({ where: open ? { status: 'OPEN' } : {}, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, category: true, status: true, createdAt: true } }),
  ]);
  const rows: CaseRow[] = [
    ...tickets.map((t) => ({ kind: 'TICKET' as const, id: t.id, title: t.subject, status: String(t.status), createdAt: t.createdAt.toISOString() })),
    ...complaints.map((c) => ({ kind: 'COMPLAINT' as const, id: c.id, title: 'অভিযোগ (ডাক্তার/টেকনিশিয়ান)', status: String(c.status), createdAt: c.createdAt.toISOString() })),
    ...disputes.map((d) => ({ kind: 'DISPUTE' as const, id: d.id, title: 'সেবা বিরোধ', status: String(d.status), createdAt: d.createdAt.toISOString() })),
    ...violations.map((v) => ({ kind: 'CONTACT_VIOLATION' as const, id: v.id, title: `যোগাযোগ নিয়মভঙ্গ: ${v.kinds.join(', ')}`, status: String(v.status), createdAt: v.createdAt.toISOString() })),
    ...aiComplaints.map((a) => ({ kind: 'AI_TECHNICIAN_COMPLAINT' as const, id: a.id, title: `AI টেকনিশিয়ান: ${a.category}`, status: String(a.status), createdAt: a.createdAt.toISOString() })),
  ];
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return good(rows.slice(0, limit));
}

// ---- accounts: search, view-as, lock ---------------------------------------------------------------------------------

export async function searchAccounts(actor: SupportActor, qRaw: string, deps = defaultSupportDeps()): R<unknown[]> {
  const q = qRaw.trim();
  if (q.length < 3) return fail(422, 'QUERY_TOO_SHORT', 'খুঁজতে কমপক্ষে ৩ অক্ষর লিখুন।');
  if (q.length > 80) return fail(422, 'INVALID_INPUT', 'অনুসন্ধান অতি দীর্ঘ।');
  const users = await deps.db.user.findMany({
    where: {
      OR: [
        { id: q },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { customerProfile: { displayName: { contains: q, mode: 'insensitive' } } },
        { doctorProfile: { displayName: { contains: q, mode: 'insensitive' } } },
      ],
    },
    take: 15,
    orderBy: { createdAt: 'desc' },
    select: USER_LITE_SELECT,
  });
  // Only the length and result count are logged: the search text itself may be a phone number.
  await deps.audit({ actorUserId: actor.id, actorRole: actor.role, action: 'SUPPORT_ACCOUNT_SEARCH', targetType: 'User', after: { queryLength: q.length, results: users.length } });
  return good(users.map((u) => ({ ...maskedParty(u as unknown as UserLite), lockedUntil: u.lockedUntil?.toISOString() ?? null })));
}

const reasonOnly = z.object({ reason: z.string() });

const MENUS_BY_ROLE: Record<string, string[]> = {
  CUSTOMER: ['খামার ও পশু', 'টিকা ও কৃমিনাশক', 'ফিড ও রেশন', 'সেবা অনুরোধ', 'টেলিমেডিসিন', 'সাপোর্ট'],
  DOCTOR: ['ডাক্তার প্যানেল', 'সেবা অনুরোধ', 'টেলিমেডিসিন', 'প্রেসক্রিপশন', 'আয়'],
  AI_TECHNICIAN: ['টেকনিশিয়ান প্যানেল', 'AI সেবা অনুরোধ', 'সিমেন ও ফলোআপ'],
  HEALTH_WORKER: ['স্বাস্থ্যকর্মী অ্যাপ'],
  ORG_USER: ['বাইরের প্রতিষ্ঠান পোর্টাল (/portal)'],
};

/**
 * A read-only summary so support can understand what the user sees. It is NOT a login: no token, session id,
 * password data, prescription or clinical note is ever included. Needs a reason; every open is audited.
 */
export async function viewAs(actor: SupportActor, userId: string, input: unknown, deps = defaultSupportDeps()): R<unknown> {
  const p = reasonOnly.safeParse(input);
  const r = checkReason(p.success ? p.data.reason : '');
  if (!r.ok) return fail(422, r.code, r.message);
  const user = await deps.db.user.findUnique({
    where: { id: userId },
    select: { ...USER_LITE_SELECT, createdAt: true, lockReason: true },
  });
  if (!user) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const t = checkAccountTarget(actor, user);
  if (!t.ok) return fail(403, t.code, t.message);
  const now = deps.now();
  const [sessions, tickets, openTickets] = await Promise.all([
    deps.db.userSession.findMany({ where: { userId, status: 'ACTIVE', expiresAt: { gt: now } }, orderBy: { lastSeenAt: 'desc' }, take: 5, select: { channel: true, lastSeenAt: true } }),
    deps.db.supportTicket.findMany({ where: { requesterUserId: userId }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, subject: true, status: true, createdAt: true } }),
    deps.db.supportTicket.count({ where: { requesterUserId: userId, status: { notIn: ['RESOLVED', 'CLOSED'] } } }),
  ]);
  await deps.audit({ actorUserId: actor.id, actorRole: actor.role, action: 'SUPPORT_VIEW_AS_OPENED', targetType: 'User', targetId: userId, reason: r.value, after: { role: user.role } });
  return good({
    expiresAt: new Date(now.getTime() + VIEW_AS_MINUTES * 60_000).toISOString(),
    account: {
      ...maskedParty(user as unknown as UserLite),
      createdAt: user.createdAt.toISOString(),
      lockedUntil: user.lockedUntil?.toISOString() ?? null,
      lockReason: user.lockReason ?? null,
    },
    menus: MENUS_BY_ROLE[user.role] ?? [],
    activeSessions: sessions.map((s) => ({ channel: String(s.channel), lastSeenAt: s.lastSeenAt.toISOString() })),
    openTickets,
    recentTickets: tickets.map((x) => ({ id: x.id, subject: x.subject, status: String(x.status), createdAt: x.createdAt.toISOString() })),
  });
}

/** The full phone number, for the one case where support must call the user. Reason + audit, never in lists. */
export async function revealPhone(actor: SupportActor, userId: string, input: unknown, deps = defaultSupportDeps()): R<{ phone: string | null }> {
  const p = reasonOnly.safeParse(input);
  const r = checkReason(p.success ? p.data.reason : '');
  if (!r.ok) return fail(422, r.code, r.message);
  const user = await deps.db.user.findUnique({ where: { id: userId }, select: { id: true, role: true, phone: true } });
  if (!user) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const t = checkAccountTarget(actor, user);
  if (!t.ok) return fail(403, t.code, t.message);
  await deps.audit({ actorUserId: actor.id, actorRole: actor.role, action: 'SUPPORT_PHONE_REVEALED', targetType: 'User', targetId: userId, reason: r.value });
  return good({ phone: user.phone });
}

const lockSchema = z.object({ reason: z.string(), hours: z.union([z.number(), z.string()]) });

export async function lockAccount(actor: SupportActor, userId: string, input: unknown, deps = defaultSupportDeps()): R<{ lockedUntil: string }> {
  const p = lockSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'কারণ ও সময় দিন।');
  const r = checkReason(p.data.reason);
  if (!r.ok) return fail(422, r.code, r.message);
  const h = checkLockHours(p.data.hours);
  if (!h.ok) return fail(422, h.code, h.message);
  const user = await deps.db.user.findUnique({ where: { id: userId }, select: { id: true, role: true, status: true } });
  if (!user) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const t = checkAccountTarget(actor, user);
  if (!t.ok) return fail(403, t.code, t.message);
  if (user.status !== 'ACTIVE') return fail(409, 'NOT_ACTIVE', 'শুধু সক্রিয় অ্যাকাউন্ট লক করা যায়।');
  const now = deps.now();
  const until = new Date(now.getTime() + h.value * 3_600_000);
  // SUSPENDED already blocks sign-in everywhere; `lockedUntil` marks it as a temporary support lock that lifts itself.
  await deps.db.user.update({ where: { id: userId }, data: { status: 'SUSPENDED', lockedUntil: until, lockReason: r.value, lockedById: actor.id } });
  await revokeAllSessions(deps.db, userId, 'support_lock', now);
  await deps.audit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SUPPORT_ACCOUNT_LOCKED',
    targetType: 'User',
    targetId: userId,
    reason: r.value,
    before: { status: user.status },
    after: { status: 'SUSPENDED', lockedUntil: until.toISOString(), hours: h.value },
  });
  return good({ lockedUntil: until.toISOString() });
}

export async function unlockAccount(actor: SupportActor, userId: string, input: unknown, deps = defaultSupportDeps()): R<{ status: string }> {
  const p = reasonOnly.safeParse(input);
  const r = checkReason(p.success ? p.data.reason : '');
  if (!r.ok) return fail(422, r.code, r.message);
  const user = await deps.db.user.findUnique({ where: { id: userId }, select: { id: true, role: true, status: true, lockedUntil: true } });
  if (!user) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const t = checkAccountTarget(actor, user);
  if (!t.ok) return fail(403, t.code, t.message);
  const u = checkUnlock(actor.role, user);
  if (!u.ok) return fail(409, u.code, u.message);
  await deps.db.user.update({ where: { id: userId }, data: { status: 'ACTIVE', lockedUntil: null, lockReason: null, lockedById: null } });
  await deps.audit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SUPPORT_ACCOUNT_UNLOCKED',
    targetType: 'User',
    targetId: userId,
    reason: r.value,
    before: { status: user.status, lockedUntil: user.lockedUntil?.toISOString() ?? null },
    after: { status: 'ACTIVE' },
  });
  return good({ status: 'ACTIVE' });
}

/** Permanent suspension: ADMIN only. Clears `lockedUntil` so the sweeper never lifts it. */
export async function suspendAccount(actor: SupportActor, userId: string, input: unknown, deps = defaultSupportDeps()): R<{ status: string }> {
  const c = canSuspend(actor.role);
  if (!c.ok) return fail(403, c.code, c.message);
  const p = reasonOnly.safeParse(input);
  const r = checkReason(p.success ? p.data.reason : '');
  if (!r.ok) return fail(422, r.code, r.message);
  const user = await deps.db.user.findUnique({ where: { id: userId }, select: { id: true, role: true, status: true } });
  if (!user) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const t = checkAccountTarget(actor, user);
  if (!t.ok) return fail(403, t.code, t.message);
  if (user.status === 'DELETED') return fail(409, 'NOT_ACTIVE', 'মুছে ফেলা অ্যাকাউন্টে এই কাজ করা যায় না।');
  const now = deps.now();
  await deps.db.user.update({ where: { id: userId }, data: { status: 'SUSPENDED', lockedUntil: null, lockReason: r.value, lockedById: actor.id } });
  await revokeAllSessions(deps.db, userId, 'admin_suspension', now);
  await deps.audit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SUPPORT_ACCOUNT_SUSPENDED',
    targetType: 'User',
    targetId: userId,
    reason: r.value,
    before: { status: user.status },
    after: { status: 'SUSPENDED', permanent: true },
  });
  return good({ status: 'SUSPENDED' });
}

/**
 * Lifts temporary locks whose time has passed. Safe to run often and concurrently: each user is updated only if it is
 * still SUSPENDED with an expired `lockedUntil` (an admin suspension has no `lockedUntil` and is never touched).
 */
export async function releaseExpiredLocks(deps = defaultSupportDeps()): Promise<{ released: number }> {
  const now = deps.now();
  const due = await deps.db.user.findMany({
    where: { status: 'SUSPENDED', lockedUntil: { not: null, lte: now } },
    select: { id: true, lockedById: true },
    take: 500,
  });
  let released = 0;
  for (const u of due) {
    const r = await deps.db.user.updateMany({
      where: { id: u.id, status: 'SUSPENDED', lockedUntil: { not: null, lte: now } },
      data: { status: 'ACTIVE', lockedUntil: null, lockReason: null, lockedById: null },
    });
    if (r.count === 1) {
      released += 1;
      await deps.audit({ actorUserId: u.lockedById ?? u.id, actorRole: 'SYSTEM', action: 'SUPPORT_LOCK_EXPIRED', targetType: 'User', targetId: u.id, after: { status: 'ACTIVE' } });
    }
  }
  return { released };
}
