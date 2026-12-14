/**
 * Ration oversight: the rules a vet / nutritionist works by when they watch, correct and unlock farmers' rations.
 * Pure (no database): line diffs between ration versions, lock-release state, permissions and the setup health checks.
 *
 * DRAFT: the release reasons, the 72-hour release window and the health-check limits are practice defaults the
 * veterinarian must confirm.
 */

/** Why a specialist opens the concentrate lock. */
export const RELEASE_REASONS = {
  ANIMAL_SICK: 'পশু অসুস্থ',
  FEED_UNAVAILABLE: 'খাবার পাওয়া যাচ্ছে না',
  BLOAT_OR_LOOSE_DUNG: 'পেট ফোলা বা গোবর পাতলা',
  PRICE_OR_BUDGET: 'দাম / বাজেটের সমস্যা',
  SPECIALIST_PLAN: 'বিশেষজ্ঞের নতুন পরিকল্পনা',
  OTHER: 'অন্য কারণ',
} as const;
export type ReleaseReason = keyof typeof RELEASE_REASONS;
export const RELEASE_REASON_CODES = Object.keys(RELEASE_REASONS) as [ReleaseReason, ...ReleaseReason[]];

/** A release is open for this long by default, then the lock is back (so an unlock is never forgotten). */
export const DEFAULT_RELEASE_HOURS = 72;
export const MAX_RELEASE_HOURS = 24 * 15;

export const EVENT_ACTIONS = {
  LOCK_RELEASED: 'বন্ধ খোলা হয়েছে',
  LOCK_REINSTATED: 'আবার বন্ধ করা হয়েছে',
  NOTE_ADDED: 'নোট যোগ',
  FARMER_EMERGENCY_CHANGE: 'কৃষকের জরুরি বদল',
  RATION_CHANGED: 'রেশন বদলেছে',
} as const;
export type EventAction = keyof typeof EVENT_ACTIONS;
export const EVENT_ACTION_CODES = Object.keys(EVENT_ACTIONS) as [EventAction, ...EventAction[]];

export interface LockReleaseInfo {
  byUserId: string | null;
  byLabel: string | null;
  noteBn: string;
  reasonCode: string | null;
  at: string | null;
  /** null = no end date (older releases, opened before the window existed). */
  until: string | null;
}

/** Reads `meta.lockReleased` (any shape written so far) into one object; null when there is none. */
export function releaseInfo(meta: unknown): LockReleaseInfo | null {
  const raw = (meta as { lockReleased?: unknown } | null | undefined)?.lockReleased;
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
  return {
    byUserId: str(r.byUserId),
    byLabel: str(r.byLabel),
    noteBn: typeof r.noteBn === 'string' ? r.noteBn : '',
    reasonCode: str(r.reasonCode),
    at: str(r.at),
    until: str(r.until),
  };
}

/** true while a specialist's release is in force (no end date, or the end date is still ahead). */
export function releaseActive(meta: unknown, now: Date = new Date()): boolean {
  const info = releaseInfo(meta);
  if (!info) return false;
  if (!info.until) return true;
  const t = Date.parse(info.until);
  return Number.isFinite(t) ? t > now.getTime() : true;
}

export function releaseUntil(now: Date, hours: number = DEFAULT_RELEASE_HOURS): Date {
  const h = Math.min(MAX_RELEASE_HOURS, Math.max(1, Math.round(hours)));
  return new Date(now.getTime() + h * 3_600_000);
}

// ---------- ration lines ----------

export interface LineLite {
  code: string;
  nameBn: string;
  asFedKg: number;
  klass?: string | undefined;
}

/** The ration lines stored in a plan (`ration.lines`), cleaned up. */
export function linesOf(ration: unknown): LineLite[] {
  const raw = (ration as { lines?: unknown } | null | undefined)?.lines;
  if (!Array.isArray(raw)) return [];
  const out: LineLite[] = [];
  for (const l of raw) {
    const o = l as { code?: unknown; nameBn?: unknown; asFedKg?: unknown; klass?: unknown };
    if (typeof o.code !== 'string') continue;
    out.push({
      code: o.code,
      nameBn: typeof o.nameBn === 'string' ? o.nameBn : o.code,
      asFedKg: typeof o.asFedKg === 'number' && Number.isFinite(o.asFedKg) ? o.asFedKg : 0,
      ...(typeof o.klass === 'string' ? { klass: o.klass } : {}),
    });
  }
  return out;
}

export interface LineChange {
  code: string;
  nameBn: string;
  kind: 'ADDED' | 'REMOVED' | 'CHANGED';
  beforeKg: number;
  afterKg: number;
}

const SAME_KG = 0.005;

/** What changed between two ration versions: feeds added, removed, or fed in a different quantity. */
export function diffLines(prev: LineLite[], next: LineLite[]): LineChange[] {
  const before = new Map(prev.map((l) => [l.code, l]));
  const after = new Map(next.map((l) => [l.code, l]));
  const out: LineChange[] = [];
  for (const [code, n] of after) {
    const p = before.get(code);
    if (!p) out.push({ code, nameBn: n.nameBn, kind: 'ADDED', beforeKg: 0, afterKg: n.asFedKg });
    else if (Math.abs(p.asFedKg - n.asFedKg) > SAME_KG) out.push({ code, nameBn: n.nameBn, kind: 'CHANGED', beforeKg: p.asFedKg, afterKg: n.asFedKg });
  }
  for (const [code, p] of before) if (!after.has(code)) out.push({ code, nameBn: p.nameBn, kind: 'REMOVED', beforeKg: p.asFedKg, afterKg: 0 });
  const rank = { ADDED: 0, CHANGED: 1, REMOVED: 2 } as const;
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.nameBn.localeCompare(b.nameBn));
}

// ---------- who may do what ----------

export type OversightPermission = 'VIEW' | 'ACT';

/**
 * Admin-panel roles today. A nutritionist role for the partner app plugs in here later (VIEW + ACT on the same endpoints):
 * the endpoints already check a permission, never a role name.
 */
export function oversightCan(role: string | null | undefined, permission: OversightPermission): boolean {
  if (role === 'SUPER_ADMIN' || role === 'ADMIN') return true;
  if (role === 'SUPPORT') return permission === 'VIEW';
  return false;
}

// ---------- setup health checks ----------

export interface PlanFacts {
  planId: string;
  animalId: string;
  animalName: string;
  ownerName: string;
  customerId: string;
  validFrom: string;
  concentrateLines: number;
  costBdtPerDay: number;
  locked: boolean;
  released: boolean;
  releaseNoteBn: string;
  releaseHasEnd: boolean;
}

export interface HealthCheck {
  code: string;
  severity: 'OK' | 'WARN' | 'ERROR';
  titleBn: string;
  detailBn: string;
  count: number;
  items: { animalId?: string; customerId?: string; label: string }[];
}

export const REPEAT_EMERGENCY_LIMIT = 3;
const MAX_ITEMS = 25;

export function evaluateHealth(input: {
  plans: PlanFacts[];
  /** farmers with farmer-made emergency changes in the last 30 days */
  emergencies30d: { customerId: string; ownerName: string; count: number }[];
}): HealthCheck[] {
  const items = (rows: PlanFacts[]): HealthCheck['items'] => rows.slice(0, MAX_ITEMS).map((p) => ({ animalId: p.animalId, customerId: p.customerId, label: `${p.animalName || '—'} · ${p.ownerName}` }));
  const make = (code: string, severity: 'WARN' | 'ERROR', titleBn: string, detailBn: string, rows: PlanFacts[]): HealthCheck =>
    rows.length === 0 ? { code, severity: 'OK', titleBn, detailBn, count: 0, items: [] } : { code, severity, titleBn, detailBn, count: rows.length, items: items(rows) };

  const noReason = input.plans.filter((p) => p.released && p.releaseNoteBn.trim().length < 5);
  const openEnded = input.plans.filter((p) => p.released && !p.releaseHasEnd);
  const noConcentrate = input.plans.filter((p) => p.concentrateLines === 0);
  const zeroCost = input.plans.filter((p) => !(p.costBdtPerDay > 0));
  const repeat = input.emergencies30d.filter((e) => e.count >= REPEAT_EMERGENCY_LIMIT);

  return [
    make('RELEASE_WITHOUT_REASON', 'ERROR', 'কারণ ছাড়া খোলা বন্ধ', 'যে রেশনের বন্ধ খোলা হয়েছে অথচ কারণ লেখা নেই — কারণ যোগ করুন।', noReason),
    make('RELEASE_WITHOUT_END', 'WARN', 'মেয়াদহীন খোলা বন্ধ', 'এই রেশনের খোলা নিজে থেকে শেষ হয় না — আবার বন্ধ করুন বা নতুন রেশন সেভ করান।', openEnded),
    make('NO_CONCENTRATE', 'WARN', 'দানাদার ছাড়া রেশন', 'রেশনে কোনো দানাদার নেই — পুষ্টি পূরণ হচ্ছে কি না দেখুন।', noConcentrate),
    make('ZERO_COST', 'WARN', 'দামহীন রেশন', 'রেশনের দৈনিক খরচ শূন্য — কোনো খাবারের দাম নেই কি না দেখুন।', zeroCost),
    repeat.length === 0
      ? { code: 'REPEAT_EMERGENCY', severity: 'OK', titleBn: 'বারবার জরুরি বদল', detailBn: `৩০ দিনে ${REPEAT_EMERGENCY_LIMIT}বার বা বেশি জরুরি বদল করা খামার।`, count: 0, items: [] }
      : {
          code: 'REPEAT_EMERGENCY',
          severity: 'WARN',
          titleBn: 'বারবার জরুরি বদল',
          detailBn: `৩০ দিনে ${REPEAT_EMERGENCY_LIMIT}বার বা বেশি জরুরি বদল করা খামার — খাবারের সরবরাহ বা রেশন পরিকল্পনা ঠিক আছে কি না দেখুন।`,
          count: repeat.length,
          items: repeat.slice(0, MAX_ITEMS).map((e) => ({ customerId: e.customerId, label: `${e.ownerName} · ${e.count}বার` })),
        },
  ];
}

/** Escapes one CSV cell (quotes, commas and line breaks; a leading = + - @ is neutralised against spreadsheet formulas). */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
