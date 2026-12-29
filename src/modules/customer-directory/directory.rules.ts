/**
 * Pure rules for the admin customer directory: query parsing, cursors and search classification. No database.
 *
 * The directory must stay fast at 10-15 million accounts, so nothing here allows an OFFSET or an unbounded count:
 * lists page by a (createdAt, id) cursor and searches go through indexed lookups only.
 */
import { z } from 'zod';

import { normalizeBdMobilePhone } from '../auth/phone.js';

/** Account types the directory shows. Staff accounts are managed elsewhere and never appear here. */
export const DIRECTORY_ROLES = ['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER', 'ORG_USER'] as const;
export type DirectoryRole = (typeof DIRECTORY_ROLES)[number];

/** LOCKED is a temporary support lock (SUSPENDED with an end time); SUSPENDED is the permanent one. */
export const DIRECTORY_STATUSES = ['ACTIVE', 'LOCKED', 'SUSPENDED', 'PENDING_VERIFICATION', 'INVITED', 'DELETED'] as const;
export type DirectoryStatus = (typeof DIRECTORY_STATUSES)[number];

/** A search answers with one page of at most this many people; the admin narrows the text instead of paging through noise. */
export const SEARCH_CAP = 100;
/** Filtered lists count up to here and then say "10,000+". */
export const COUNT_CAP = 10_000;
export const SEARCH_MIN_LENGTH = 3;

export type Cursor = { t: string; id: string };

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify([at.toISOString(), id])).toString('base64url');
}

export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'string' || typeof v[1] !== 'string') return null;
    const at = new Date(v[0]);
    if (Number.isNaN(at.getTime()) || v[1].length === 0 || v[1].length > 120) return null;
    return { t: at.toISOString(), id: v[1] };
  } catch {
    return null;
  }
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cursor = z.string().max(400).refine((v) => decodeCursor(v) !== null, 'Invalid cursor');

export const directoryQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    role: z.enum(DIRECTORY_ROLES).optional(),
    status: z.enum(DIRECTORY_STATUSES).optional(),
    /** Joined on or after / on or before, as calendar days in Bangladesh. */
    from: day.optional(),
    to: day.optional(),
    after: cursor.optional(),
    before: cursor.optional(),
    limit: z.coerce.number().int().min(10).max(100).default(30),
  })
  .refine((v) => !(v.after && v.before), 'Use either after or before');
export type DirectoryQuery = z.infer<typeof directoryQuerySchema>;

export const recordsQuerySchema = z.object({
  after: cursor.optional(),
  limit: z.coerce.number().int().min(5).max(50).default(20),
});

/** Start of a Bangladesh calendar day (UTC+6, no daylight saving) as a UTC instant. */
export function dhakaDayStart(date: string, addDays = 0): Date {
  const d = new Date(`${date}T00:00:00.000+06:00`);
  return new Date(d.getTime() + addDays * 86_400_000);
}

const BENGALI_DIGITS = '০১২৩৪৫৬৭৮৯';
export const latinDigits = (s: string): string => s.replace(/[০-৯]/g, (d) => String(BENGALI_DIGITS.indexOf(d)));

export type SearchPlan =
  /** A complete number: every stored spelling of it, found through the unique index. */
  | { kind: 'phone'; exact: string[] }
  /** Part of a number: digits only, as they appear inside a stored number. */
  | { kind: 'digits'; digits: string }
  | { kind: 'email'; text: string }
  | { kind: 'id'; id: string }
  | { kind: 'name'; text: string }
  | { kind: 'too_short' };

export function classifySearch(raw: string): SearchPlan {
  const text = raw.trim();
  if ([...text].length < SEARCH_MIN_LENGTH) return { kind: 'too_short' };
  const compact = latinDigits(text).replace(/[\s()+-]/g, '');
  if (/^\d+$/.test(compact)) {
    const full = normalizeBdMobilePhone(compact);
    if (full) return { kind: 'phone', exact: [full, `+${full}`, full.slice(2), full.slice(3)] };
    return { kind: 'digits', digits: compact };
  }
  if (text.includes('@')) return { kind: 'email', text };
  if (/^c[a-z0-9]{20,30}$/.test(text)) return { kind: 'id', id: text };
  return { kind: 'name', text };
}

/** Escapes LIKE wildcards so "50%" searches for the text, not a pattern. */
export const likeContains = (text: string): string => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
