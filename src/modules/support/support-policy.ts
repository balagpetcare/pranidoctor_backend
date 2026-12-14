/**
 * Support rules in one place (pure functions, no database). Everything an agent may or may not do is decided here,
 * so the service and the tests share one source of truth.
 *
 * Defaults below follow the plan (14 Dec 2026). They are constants, not scattered numbers: change them here.
 */

export type SupportRole = 'SUPPORT' | 'ADMIN' | 'SUPER_ADMIN';
export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_CUSTOMER' | 'RESOLVED' | 'CLOSED';
export type TicketPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

/** First-response target by priority, in minutes. URGENT 1 h, HIGH 4 h, MEDIUM 1 day, LOW 3 days. */
export const SLA_FIRST_RESPONSE_MINUTES: Record<TicketPriority, number> = {
  URGENT: 60,
  HIGH: 4 * 60,
  MEDIUM: 24 * 60,
  LOW: 3 * 24 * 60,
};

/** Temporary lock by support: at least 1 hour, at most 72 hours, then it lifts itself. */
export const LOCK_MIN_HOURS = 1;
export const LOCK_MAX_HOURS = 72;
/** How long a "view as" summary is meant to be used (informational; every open is audited and needs a reason). */
export const VIEW_AS_MINUTES = 10;
export const REASON_MIN_LENGTH = 10;
export const REASON_MAX_LENGTH = 500;

export const slaDueAt = (priority: TicketPriority, from: Date): Date =>
  new Date(from.getTime() + SLA_FIRST_RESPONSE_MINUTES[priority] * 60_000);

export type Verdict = { ok: true } | { ok: false; code: string; message: string };
const ok: Verdict = { ok: true };
const no = (code: string, message: string) => ({ ok: false as const, code, message });

export type Checked<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

export function checkReason(reason: unknown): Checked<string> {
  const r = typeof reason === 'string' ? reason.trim() : '';
  if (r.length < REASON_MIN_LENGTH) return no('REASON_REQUIRED', `কারণ কমপক্ষে ${REASON_MIN_LENGTH} অক্ষরে লিখতে হবে।`);
  if (r.length > REASON_MAX_LENGTH) return no('REASON_TOO_LONG', 'কারণ অতি দীর্ঘ।');
  return { ok: true, value: r };
}

// ---- ticket workflow ---------------------------------------------------------------------------------------------

const NEXT: Record<TicketStatus, TicketStatus[]> = {
  OPEN: ['IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'],
  WAITING_CUSTOMER: ['IN_PROGRESS', 'RESOLVED', 'CLOSED'],
  RESOLVED: ['IN_PROGRESS', 'CLOSED'],
  CLOSED: [],
};

/**
 * A ticket handed to ADMIN (`escalated`) can be answered by support, but only ADMIN may resolve or close it.
 * A CLOSED ticket is re-opened by ADMIN only.
 */
export function checkStatusChange(
  from: TicketStatus,
  to: TicketStatus,
  actor: SupportRole,
  escalated: boolean,
  resolution: string | null | undefined,
): Verdict {
  if (from === to) return no('NO_CHANGE', 'টিকেট ইতিমধ্যে এই অবস্থায় আছে।');
  const isAdmin = actor === 'ADMIN' || actor === 'SUPER_ADMIN';
  if (from === 'CLOSED') {
    if (!isAdmin) return no('CLOSED_TICKET', 'বন্ধ টিকেট শুধু অ্যাডমিন আবার খুলতে পারে।');
    if (to !== 'OPEN' && to !== 'IN_PROGRESS') return no('INVALID_TRANSITION', 'বন্ধ টিকেট শুধু আবার খোলা যায়।');
  } else if (!NEXT[from].includes(to)) {
    return no('INVALID_TRANSITION', `${from} থেকে ${to} করা যায় না।`);
  }
  if ((to === 'RESOLVED' || to === 'CLOSED') && escalated && !isAdmin) {
    return no('ESCALATED_TICKET', 'অ্যাডমিনের কাছে পাঠানো টিকেট শুধু অ্যাডমিন সমাধান বা বন্ধ করতে পারে।');
  }
  if ((to === 'RESOLVED' || to === 'CLOSED') && !(resolution && resolution.trim().length >= 5)) {
    return no('RESOLUTION_REQUIRED', 'সমাধান বা বন্ধ করতে সমাধানের বিবরণ লিখতে হবে।');
  }
  return ok;
}

export const canWriteOnTicket = (status: TicketStatus): Verdict =>
  status === 'CLOSED' ? no('CLOSED_TICKET', 'বন্ধ টিকেটে লেখা যায় না।') : ok;

// ---- account actions ---------------------------------------------------------------------------------------------

/** Roles support may temporarily lock. Staff accounts are never lockable by support. */
const SUPPORT_LOCKABLE = new Set(['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER', 'ORG_USER']);

/**
 * Who may act on whom. Nobody acts on themselves; nobody touches a SUPER_ADMIN;
 * ADMIN cannot touch another ADMIN or SUPPORT staff's higher roles, only SUPER_ADMIN can manage ADMIN/SUPPORT accounts.
 */
export function checkAccountTarget(
  actor: { id: string; role: SupportRole },
  target: { id: string; role: string },
): Verdict {
  if (actor.id === target.id) return no('SELF_ACTION', 'নিজের অ্যাকাউন্টে এই কাজ করা যায় না।');
  if (target.role === 'SUPER_ADMIN') return no('PROTECTED_ACCOUNT', 'সুপার অ্যাডমিনের অ্যাকাউন্টে এই কাজ করা যায় না।');
  if (actor.role === 'SUPPORT') {
    return SUPPORT_LOCKABLE.has(target.role) ? ok : no('PROTECTED_ACCOUNT', 'স্টাফের অ্যাকাউন্টে সাপোর্ট এই কাজ করতে পারে না।');
  }
  if (actor.role === 'ADMIN' && (target.role === 'ADMIN' || target.role === 'SUPPORT')) {
    return no('PROTECTED_ACCOUNT', 'স্টাফের অ্যাকাউন্ট শুধু সুপার অ্যাডমিন পরিচালনা করতে পারে।');
  }
  return ok;
}

export function checkLockHours(hours: unknown): Checked<number> {
  const h = typeof hours === 'number' ? hours : Number(hours);
  if (!Number.isFinite(h) || !Number.isInteger(h)) return no('INVALID_DURATION', 'সময় পূর্ণসংখ্যায় (ঘণ্টা) দিতে হবে।');
  if (h < LOCK_MIN_HOURS || h > LOCK_MAX_HOURS) {
    return no('INVALID_DURATION', `অস্থায়ী লক ${LOCK_MIN_HOURS} থেকে ${LOCK_MAX_HOURS} ঘণ্টার মধ্যে হতে হবে।`);
  }
  return { ok: true, value: h };
}

export const canSuspend = (actor: SupportRole): Verdict =>
  actor === 'ADMIN' || actor === 'SUPER_ADMIN' ? ok : no('FORBIDDEN', 'স্থায়ী স্থগিত শুধু অ্যাডমিন করতে পারে।');

/**
 * Support may lift only a temporary lock it (or a colleague) set; a SUSPENDED account without `lockedUntil`
 * was suspended by an admin and only an admin can restore it.
 */
export function checkUnlock(actor: SupportRole, account: { status: string; lockedUntil: Date | null }): Verdict {
  if (account.status === 'ACTIVE') return no('NOT_LOCKED', 'অ্যাকাউন্ট লক করা নেই।');
  if (account.status !== 'SUSPENDED') return no('NOT_LOCKED', 'এই অবস্থা থেকে লক খোলা যায় না।');
  if (actor === 'SUPPORT' && !account.lockedUntil) {
    return no('ADMIN_SUSPENSION', 'এটি অ্যাডমিনের স্থায়ী স্থগিত; শুধু অ্যাডমিন খুলতে পারে।');
  }
  return ok;
}
