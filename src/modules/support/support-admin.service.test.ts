import { beforeEach, describe, expect, it } from 'vitest';

import {
  addNote,
  assignTicket,
  changeTicketStatus,
  createTicket,
  escalateTicket,
  listTickets,
  lockAccount,
  releaseExpiredLocks,
  replyToTicket,
  revealPhone,
  searchAccounts,
  suspendAccount,
  unlockAccount,
  viewAs,
  type SupportActor,
  type SupportDb,
  type SupportDeps,
} from './support-admin.service.js';

const NOW = new Date('2026-12-15T10:00:00Z');
const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3_600_000);

type Rec = Record<string, any>;

/** Generic in-memory table: enough Prisma behaviour (filters, operators, select) for the support service. */
function matches(rec: Rec, where: Rec): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === 'AND') return (v as Rec[]).every((x) => matches(rec, x));
    if (k === 'OR') return (v as Rec[]).some((x) => matches(rec, x));
    const val = rec[k];
    if (v === null) return val == null;
    if (v instanceof Date || typeof v !== 'object') return val === v;
    if ('in' in v) return (v.in as unknown[]).includes(val);
    if ('notIn' in v) return !(v.notIn as unknown[]).includes(val);
    if ('contains' in v) return typeof val === 'string' && val.toLowerCase().includes(String(v.contains).toLowerCase());
    if ('not' in v || 'lt' in v || 'lte' in v || 'gt' in v) {
      if ('not' in v && (v.not === null ? val == null : val === v.not)) return false;
      if ('lt' in v && !(val != null && val < v.lt)) return false;
      if ('lte' in v && !(val != null && val <= v.lte)) return false;
      if ('gt' in v && !(val != null && val > v.gt)) return false;
      return true;
    }
    return val ? matches(val, v) : false;
  });
}

function project(rec: Rec, select?: Rec): Rec {
  if (!select) return rec;
  const out: Rec = {};
  for (const k of Object.keys(select)) if (select[k]) out[k] = rec[k];
  return out;
}

function table(rows: Rec[], prefix: string, onCreate?: (rec: Rec, data: Rec) => void) {
  let n = 0;
  return {
    rows,
    async findUnique({ where, select }: Rec) {
      const r = rows.find((x) => x.id === where.id);
      return r ? project(r, select) : null;
    },
    async findMany({ where = {}, take, skip = 0, select }: Rec = {}) {
      return rows.filter((r) => matches(r, where)).slice(skip, take ? skip + take : undefined).map((r) => project(r, select));
    },
    async count({ where = {} }: Rec = {}) {
      return rows.filter((r) => matches(r, where)).length;
    },
    async create({ data, select }: Rec) {
      const { messages, ...rest } = data;
      const rec: Rec = { id: `${prefix}${++n}`, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...rest };
      rows.push(rec);
      onCreate?.(rec, { messages });
      return project(rec, select);
    },
    async update({ where, data }: Rec) {
      const r = rows.find((x) => x.id === where.id) as Rec;
      Object.assign(r, data);
      return r;
    },
    async updateMany({ where, data }: Rec) {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
  };
}

function setup() {
  const audits: Rec[] = [];
  const users: Rec[] = [
    { id: 'sup1', email: 'agent@pd.test', phone: null, role: 'SUPPORT', status: 'ACTIVE', lockedUntil: null, passwordHash: 'HASH-SUP', adminProfile: { displayName: 'Agent One' } },
    { id: 'sup2', email: 'agent2@pd.test', phone: null, role: 'SUPPORT', status: 'ACTIVE', lockedUntil: null, passwordHash: 'HASH-SUP2', adminProfile: { displayName: 'Agent Two' } },
    { id: 'adm1', email: 'admin@pd.test', phone: null, role: 'ADMIN', status: 'ACTIVE', lockedUntil: null, passwordHash: 'HASH-ADM', adminProfile: { displayName: 'Admin' } },
    { id: 'root', email: 'root@pd.test', phone: null, role: 'SUPER_ADMIN', status: 'ACTIVE', lockedUntil: null, passwordHash: 'HASH-ROOT' },
    { id: 'far1', email: 'rahim.farmer@example.com', phone: '01712345678', role: 'CUSTOMER', status: 'ACTIVE', lockedUntil: null, passwordHash: 'HASH-FAR', createdAt: new Date('2026-01-01T00:00:00Z'), customerProfile: { displayName: 'Rahim Uddin' } },
    { id: 'doc1', email: 'dr.karim@example.com', phone: '01898765432', role: 'DOCTOR', status: 'ACTIVE', lockedUntil: null, passwordHash: 'HASH-DOC', doctorProfile: { displayName: 'Dr Karim' } },
  ];
  const sessions: Rec[] = [
    { id: 'ss1', userId: 'far1', status: 'ACTIVE', channel: 'MOBILE', lastSeenAt: NOW, expiresAt: hoursFromNow(5) },
    { id: 'ss2', userId: 'far1', status: 'ACTIVE', channel: 'MOBILE', lastSeenAt: NOW, expiresAt: hoursFromNow(5) },
  ];
  const refresh: Rec[] = [{ id: 'rt1', userId: 'far1', revoked: false }];
  const messages: Rec[] = [];
  const notes: Rec[] = [];
  const notifications: Rec[] = [];
  const tickets = table([], 'tk', (rec, { messages: m }) => {
    if (m?.create) messages.push({ id: `m${messages.length + 1}`, ticketId: rec.id, ...m.create });
  });
  const db = {
    user: table(users, 'u'),
    userSession: table(sessions, 'ss'),
    refreshToken: table(refresh, 'rt'),
    supportTicket: tickets,
    supportTicketMessage: table(messages, 'm'),
    supportTicketNote: table(notes, 'n'),
    notification: table(notifications, 'nt'),
    complaint: table([], 'c'),
    serviceDispute: table([], 'd'),
    contactViolation: table([], 'v'),
    aiTechnicianComplaint: table([], 'a'),
  };
  const deps: SupportDeps = { db: db as unknown as SupportDb, audit: async (i) => void audits.push(i), now: () => NOW };
  const addTicket = (over: Rec = {}) => {
    const rec: Rec = { id: `T${tickets.rows.length + 1}`, subject: 'Cannot log in', description: 'OTP not coming', category: 'ACCOUNT', priority: 'MEDIUM', status: 'OPEN', requesterUserId: 'far1', requesterType: 'FARMER', assigneeId: null, escalatedToRole: null, firstResponseAt: null, slaDueAt: hoursFromNow(10), createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over };
    tickets.rows.push(rec);
    return rec;
  };
  return { db, deps, audits, users, sessions, refresh, messages, notes, notifications, addTicket };
}

const SUP: SupportActor = { id: 'sup1', role: 'SUPPORT' };
const ADM: SupportActor = { id: 'adm1', role: 'ADMIN' };
const ROOT: SupportActor = { id: 'root', role: 'SUPER_ADMIN' };
const user = (s: ReturnType<typeof setup>, id: string) => s.users.find((u) => u.id === id) as Rec;
const failCode = (r: { ok: boolean }) => (r.ok ? 'ok' : (r as unknown as { code: string }).code);

describe('support: temporary lock', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => void (s = setup()));

  it('support locks a farmer for N hours: status, expiry, reason, sessions and refresh tokens revoked, audited', async () => {
    const r = await lockAccount(SUP, 'far1', { reason: 'Account used from a stolen phone', hours: 24 }, s.deps);
    expect(r.ok).toBe(true);
    const u = user(s, 'far1');
    expect(u.status).toBe('SUSPENDED');
    expect(u.lockedUntil.toISOString()).toBe(hoursFromNow(24).toISOString());
    expect(u.lockReason).toBe('Account used from a stolen phone');
    expect(u.lockedById).toBe('sup1');
    expect(s.sessions.every((x) => x.status === 'REVOKED' && x.revokedReason === 'support_lock')).toBe(true);
    expect(s.refresh[0]?.revoked).toBe(true);
    expect(s.audits.length).toBe(1);
    expect(s.audits[0]).toMatchObject({ action: 'SUPPORT_ACCOUNT_LOCKED', targetId: 'far1', actorUserId: 'sup1', reason: 'Account used from a stolen phone' });
  });

  it('refuses without a reason, with a bad duration, or on an already locked account', async () => {
    expect(failCode(await lockAccount(SUP, 'far1', { reason: 'short', hours: 24 }, s.deps))).toBe('REASON_REQUIRED');
    expect(failCode(await lockAccount(SUP, 'far1', { reason: 'long enough reason', hours: 100 }, s.deps))).toBe('INVALID_DURATION');
    expect(failCode(await lockAccount(SUP, 'far1', { reason: 'long enough reason', hours: 0 }, s.deps))).toBe('INVALID_DURATION');
    expect(user(s, 'far1').status).toBe('ACTIVE');
    await lockAccount(SUP, 'far1', { reason: 'long enough reason', hours: 2 }, s.deps);
    expect(failCode(await lockAccount(SUP, 'far1', { reason: 'long enough reason', hours: 2 }, s.deps))).toBe('NOT_ACTIVE');
  });

  it('support cannot lock staff, a super admin or itself; nothing changes', async () => {
    for (const id of ['adm1', 'root', 'sup2', 'sup1']) {
      const r = await lockAccount(SUP, id, { reason: 'long enough reason', hours: 5 }, s.deps);
      expect(r.ok).toBe(false);
      expect(user(s, id).status).toBe('ACTIVE');
    }
    expect(s.audits.length).toBe(0);
  });

  it('support cannot suspend permanently; an admin can, and the suspension has no expiry', async () => {
    expect(failCode(await suspendAccount(SUP, 'doc1', { reason: 'repeated rule violations' }, s.deps))).toBe('FORBIDDEN');
    expect(user(s, 'doc1').status).toBe('ACTIVE');
    const r = await suspendAccount(ADM, 'doc1', { reason: 'repeated rule violations' }, s.deps);
    expect(r.ok).toBe(true);
    expect(user(s, 'doc1').status).toBe('SUSPENDED');
    expect(user(s, 'doc1').lockedUntil).toBeNull();
    expect(s.audits[s.audits.length - 1]).toMatchObject({ action: 'SUPPORT_ACCOUNT_SUSPENDED' });
  });

  it('support lifts its own temporary lock but not an admin suspension', async () => {
    await lockAccount(SUP, 'far1', { reason: 'long enough reason', hours: 3 }, s.deps);
    expect((await unlockAccount(SUP, 'far1', { reason: 'user verified by phone' }, s.deps)).ok).toBe(true);
    expect(user(s, 'far1').status).toBe('ACTIVE');
    expect(user(s, 'far1').lockedUntil).toBeNull();

    await suspendAccount(ADM, 'doc1', { reason: 'repeated rule violations' }, s.deps);
    expect(failCode(await unlockAccount(SUP, 'doc1', { reason: 'user asked nicely' }, s.deps))).toBe('ADMIN_SUSPENSION');
    expect(user(s, 'doc1').status).toBe('SUSPENDED');
    expect((await unlockAccount(ADM, 'doc1', { reason: 'appeal accepted by admin' }, s.deps)).ok).toBe(true);
    expect(user(s, 'doc1').status).toBe('ACTIVE');
  });

  it('an admin cannot manage another admin; a super admin can', async () => {
    expect(failCode(await suspendAccount(ADM, 'sup2', { reason: 'policy breach confirmed' }, s.deps))).toBe('PROTECTED_ACCOUNT');
    expect((await suspendAccount(ROOT, 'sup2', { reason: 'policy breach confirmed' }, s.deps)).ok).toBe(true);
  });
});

describe('support: sweeper lifts expired locks only', () => {
  it('lifts an expired temporary lock, keeps a running one, never touches an admin suspension; second run is a no-op', async () => {
    const s = setup();
    Object.assign(user(s, 'far1'), { status: 'SUSPENDED', lockedUntil: hoursFromNow(-1), lockReason: 'x', lockedById: 'sup1' });
    Object.assign(user(s, 'doc1'), { status: 'SUSPENDED', lockedUntil: hoursFromNow(5), lockReason: 'y', lockedById: 'sup1' });
    Object.assign(user(s, 'sup2'), { status: 'SUSPENDED', lockedUntil: null, lockReason: 'admin', lockedById: 'adm1' });

    const first = await releaseExpiredLocks(s.deps);
    expect(first.released).toBe(1);
    expect(user(s, 'far1')).toMatchObject({ status: 'ACTIVE', lockedUntil: null, lockReason: null, lockedById: null });
    expect(user(s, 'doc1').status).toBe('SUSPENDED');
    expect(user(s, 'sup2').status).toBe('SUSPENDED');
    expect(s.audits.length).toBe(1);
    expect(s.audits[0]).toMatchObject({ action: 'SUPPORT_LOCK_EXPIRED', targetId: 'far1', actorRole: 'SYSTEM' });

    expect((await releaseExpiredLocks(s.deps)).released).toBe(0);
  });

  it('after the lock time passes, a lock set by support really ends', async () => {
    const s = setup();
    await lockAccount(SUP, 'far1', { reason: 'long enough reason', hours: 2 }, s.deps);
    const later: SupportDeps = { ...s.deps, now: () => hoursFromNow(3) };
    expect((await releaseExpiredLocks(later)).released).toBe(1);
    expect(user(s, 'far1').status).toBe('ACTIVE');
  });
});

describe('support: tickets', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => void (s = setup()));

  it('a reply moves the ticket to WAITING_CUSTOMER, records the first response, takes the ticket, and notifies without the text', async () => {
    const t = s.addTicket();
    const r = await replyToTicket(SUP, t.id, { body: 'Please send a photo of the screen with your account number' }, s.deps);
    expect(r.ok).toBe(true);
    expect(t.status).toBe('WAITING_CUSTOMER');
    expect(t.assigneeId).toBe('sup1');
    expect(t.firstResponseAt.toISOString()).toBe(NOW.toISOString());
    expect(s.messages.length).toBe(1);
    expect(s.messages[0]).toMatchObject({ authorType: 'SUPPORT' });
    expect(s.notifications.length).toBe(1);
    expect(s.notifications[0]?.userId).toBe('far1');
    expect(JSON.stringify(s.notifications[0])).not.toContain('account number');
    expect(JSON.stringify(s.audits)).not.toContain('account number');
  });

  it('a closed ticket takes no reply; an empty reply is refused', async () => {
    const closed = s.addTicket({ status: 'CLOSED' });
    expect(failCode(await replyToTicket(SUP, closed.id, { body: 'hello' }, s.deps))).toBe('CLOSED_TICKET');
    const open = s.addTicket();
    expect(failCode(await replyToTicket(SUP, open.id, { body: '   ' }, s.deps))).toBe('INVALID_INPUT');
    expect(failCode(await replyToTicket(SUP, 'nope', { body: 'x' }, s.deps))).toBe('NOT_FOUND');
  });

  it('internal notes are stored apart from messages and never reach the requester', async () => {
    const t = s.addTicket();
    expect((await addNote(SUP, t.id, { body: 'Looks like a SIM swap, check with telecom' }, s.deps)).ok).toBe(true);
    expect(s.notes.length).toBe(1);
    expect(s.messages.length).toBe(0);
    expect(s.notifications.length).toBe(0);
  });

  it('escalation: reason required, stored as a note, priority raised, once only; support cannot then close it', async () => {
    const t = s.addTicket({ priority: 'MEDIUM' });
    expect(failCode(await escalateTicket(SUP, t.id, { reason: 'no' }, s.deps))).toBe('REASON_REQUIRED');
    const r = await escalateTicket(SUP, t.id, { reason: 'Needs a permanent suspension decision' }, s.deps);
    expect(r.ok).toBe(true);
    expect(t.escalatedToRole).toBe('ADMIN');
    expect(t.priority).toBe('HIGH');
    expect(t.status).toBe('IN_PROGRESS');
    expect(s.notes.length).toBe(1);
    expect(failCode(await escalateTicket(SUP, t.id, { reason: 'Needs a permanent suspension decision' }, s.deps))).toBe('ALREADY_ESCALATED');
    expect(failCode(await changeTicketStatus(SUP, t.id, { status: 'RESOLVED', resolution: 'Handled it myself quickly' }, s.deps))).toBe('ESCALATED_TICKET');
    expect((await changeTicketStatus(ADM, t.id, { status: 'RESOLVED', resolution: 'Suspended after review' }, s.deps)).ok).toBe(true);
    expect(s.audits.map((a) => a.action)).toContain('SUPPORT_TICKET_ESCALATED');
  });

  it('resolving needs a resolution; the resolution is sent to the requester as a message and notification', async () => {
    const t = s.addTicket({ status: 'IN_PROGRESS' });
    expect(failCode(await changeTicketStatus(SUP, t.id, { status: 'RESOLVED' }, s.deps))).toBe('RESOLUTION_REQUIRED');
    expect((await changeTicketStatus(SUP, t.id, { status: 'RESOLVED', resolution: 'Password reset link sent' }, s.deps)).ok).toBe(true);
    expect(t.status).toBe('RESOLVED');
    expect(t.resolution).toBe('Password reset link sent');
    expect(s.messages.some((m) => m.body === 'Password reset link sent' && m.authorType === 'SUPPORT')).toBe(true);
    expect(s.notifications.length).toBe(1);
  });

  it('closing sets closedAt; only an admin re-opens a closed ticket', async () => {
    const t = s.addTicket({ status: 'RESOLVED' });
    expect((await changeTicketStatus(SUP, t.id, { status: 'CLOSED', resolution: 'Confirmed with the user' }, s.deps)).ok).toBe(true);
    expect(t.closedAt.toISOString()).toBe(NOW.toISOString());
    expect(failCode(await changeTicketStatus(SUP, t.id, { status: 'OPEN' }, s.deps))).toBe('CLOSED_TICKET');
    expect((await changeTicketStatus(ADM, t.id, { status: 'OPEN' }, s.deps)).ok).toBe(true);
    expect(t.closedAt).toBeNull();
  });

  it('assignment: support takes or releases only its own; an admin assigns to active staff only', async () => {
    const t = s.addTicket();
    expect((await assignTicket(SUP, t.id, { assigneeId: 'sup1' }, s.deps)).ok).toBe(true);
    expect(t.assigneeId).toBe('sup1');
    expect(t.status).toBe('IN_PROGRESS');
    expect(failCode(await assignTicket(SUP, t.id, { assigneeId: 'sup2' }, s.deps))).toBe('FORBIDDEN');
    const other = s.addTicket({ assigneeId: 'sup2' });
    expect(failCode(await assignTicket(SUP, other.id, { assigneeId: 'sup1' }, s.deps))).toBe('ALREADY_ASSIGNED');
    expect(failCode(await assignTicket(SUP, other.id, { assigneeId: null }, s.deps))).toBe('FORBIDDEN');
    expect((await assignTicket(ADM, other.id, { assigneeId: 'sup1' }, s.deps)).ok).toBe(true);
    expect(failCode(await assignTicket(ADM, t.id, { assigneeId: 'far1' }, s.deps))).toBe('INVALID_ASSIGNEE');
    user(s, 'sup2').status = 'SUSPENDED';
    expect(failCode(await assignTicket(ADM, t.id, { assigneeId: 'sup2' }, s.deps))).toBe('INVALID_ASSIGNEE');
    expect((await assignTicket(SUP, t.id, { assigneeId: null }, s.deps)).ok).toBe(true);
    expect(t.assigneeId).toBeNull();
  });

  it('staff can open a ticket for a doctor (no customer profile) and it gets an SLA', async () => {
    const r = await createTicket(SUP, { requesterUserId: 'doc1', category: 'TECHNICAL', priority: 'HIGH', subject: 'Video call fails', description: 'Cannot start call' }, s.deps);
    expect(r.ok).toBe(true);
    const row = s.db.supportTicket.rows[0] as Rec;
    expect(row.requesterType).toBe('DOCTOR');
    expect(row.customerId).toBeNull();
    expect(row.slaDueAt.toISOString()).toBe(hoursFromNow(4).toISOString());
    expect(failCode(await createTicket(SUP, { requesterUserId: 'adm1', category: 'OTHER', subject: 'abc', description: 'abcdef' }, s.deps))).toBe('INVALID_REQUESTER');
    expect(failCode(await createTicket(SUP, { requesterUserId: 'ghost', category: 'OTHER', subject: 'abc', description: 'abcdef' }, s.deps))).toBe('USER_NOT_FOUND');
  });

  it('the list masks the requester, flags overdue tickets and filters by assignee', async () => {
    s.addTicket({ id: 'late', slaDueAt: hoursFromNow(-2) });
    s.addTicket({ id: 'fine', slaDueAt: hoursFromNow(5), assigneeId: 'sup1' });
    const all = await listTickets(SUP, {}, s.deps);
    expect(all.ok).toBe(true);
    const text = JSON.stringify(all.ok ? all.value : null);
    expect(text).not.toContain('rahim.farmer@example.com');
    expect(text).not.toContain('01712345678');
    expect(text).not.toContain('Rahim Uddin');
    const items = (all.ok ? (all.value as { items: Rec[] }).items : []) as Rec[];
    expect(items.find((i) => i.id === 'late')?.overdue).toBe(true);
    expect(items.find((i) => i.id === 'fine')?.overdue).toBe(false);
    const mine = await listTickets(SUP, { assignee: 'me' }, s.deps);
    expect(mine.ok && (mine.value as { items: Rec[] }).items.length).toBe(1);
    const late = await listTickets(SUP, { overdue: '1' }, s.deps);
    expect(late.ok && (late.value as { items: Rec[] }).items[0]?.id).toBe('late');
    expect(failCode(await listTickets(SUP, { status: 'BOGUS' }, s.deps))).toBe('INVALID_INPUT');
  });
});

describe('support: privacy of account views', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => void (s = setup()));

  it('search needs 3+ characters, returns masked data only, and logs the length, not the text', async () => {
    expect(failCode(await searchAccounts(SUP, 'ra', s.deps))).toBe('QUERY_TOO_SHORT');
    const r = await searchAccounts(SUP, '0171234', s.deps);
    expect(r.ok).toBe(true);
    const text = JSON.stringify(r.ok ? r.value : null);
    expect(text).toContain('far1');
    expect(text).not.toContain('01712345678');
    expect(text).not.toContain('rahim.farmer@example.com');
    expect(text).not.toContain('Rahim Uddin');
    expect(text).not.toContain('HASH-FAR');
    expect(JSON.stringify(s.audits)).not.toContain('0171234');
    expect(s.audits[0]).toMatchObject({ action: 'SUPPORT_ACCOUNT_SEARCH', after: { queryLength: 7, results: 1 } });
  });

  it('"view as" needs a reason, is audited, and leaks no secret, token, raw phone or email', async () => {
    expect(failCode(await viewAs(SUP, 'far1', { reason: '' }, s.deps))).toBe('REASON_REQUIRED');
    expect(s.audits.length).toBe(0);
    const r = await viewAs(SUP, 'far1', { reason: 'User cannot see the vaccine menu' }, s.deps);
    expect(r.ok).toBe(true);
    const text = JSON.stringify(r.ok ? r.value : null);
    for (const secret of ['HASH-FAR', 'passwordHash', 'rahim.farmer@example.com', '01712345678', 'Rahim Uddin', 'sidHash', 'tokenHash']) {
      expect(text).not.toContain(secret);
    }
    expect(s.audits[0]).toMatchObject({ action: 'SUPPORT_VIEW_AS_OPENED', targetId: 'far1', reason: 'User cannot see the vaccine menu' });
    expect(r.ok && (r.value as { menus: string[] }).menus.length > 0).toBe(true);
  });

  it('"view as" is refused for staff accounts', async () => {
    expect(failCode(await viewAs(SUP, 'adm1', { reason: 'curious about the admin' }, s.deps))).toBe('PROTECTED_ACCOUNT');
    expect(s.audits.length).toBe(0);
  });

  it('the full phone appears only through the reasoned, audited reveal', async () => {
    expect(failCode(await revealPhone(SUP, 'far1', { reason: 'x' }, s.deps))).toBe('REASON_REQUIRED');
    const r = await revealPhone(SUP, 'far1', { reason: 'Must call the farmer about the emergency' }, s.deps);
    expect(r.ok && (r.value as { phone: string }).phone).toBe('01712345678');
    expect(s.audits[0]).toMatchObject({ action: 'SUPPORT_PHONE_REVEALED', targetId: 'far1', reason: 'Must call the farmer about the emergency' });
    expect(JSON.stringify(s.audits)).not.toContain('01712345678');
    expect(failCode(await revealPhone(SUP, 'adm1', { reason: 'Must call the admin now' }, s.deps))).toBe('PROTECTED_ACCOUNT');
  });
});
