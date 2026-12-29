/**
 * Shared reading of "everything about one subject" for the admin directories (accounts, animals): named datasets of flat
 * rows, all paged by one (time, id) cursor, and a timeline that merges several of them.
 */
import type { Prisma, PrismaClient } from '../../generated/prisma/index.js';
import { maskName } from '../portal/masking.js';

import { decodeCursor, encodeCursor, recordsQuerySchema, type Cursor } from './directory.rules.js';
import { fail, good, type Result } from './directory.service.js';

export type Cell = string | number | boolean | null;
export type RecordRow = { id: string; at: string } & Record<string, Cell>;
export type Item = { at: Date; id: string; row: Record<string, Cell> };
/** `edge` replaces the id test when merging sources: take every row at the cursor time, or none of them. */
export type Position = Cursor & { edge?: 'include' | 'exclude' };
export type Seek = { cur: Position | null; take: number };
/** One table of flat rows about a subject (an account, an animal). `K` is what the subject is looked up by. */
export type RecordDataset<K> = {
  /** ADMIN and SUPER_ADMIN only. */
  private?: boolean;
  load: (db: PrismaClient, k: K, s: Seek) => Promise<Item[]>;
};
export type RecordPage = { rows: RecordRow[]; next: string | null };
export type TimelinePage = { rows: Array<RecordRow & { source: string }>; next: string | null };

/** `where` part for "older than the cursor", for any time column. */
export function older<F extends string>(field: F, cur: Position | null) {
  if (!cur) return {};
  const at = new Date(cur.t);
  const or = cur.edge
    ? [{ [field]: cur.edge === 'include' ? { lte: at } : { lt: at } }]
    : [{ [field]: { lt: at } }, { [field]: at, id: { lt: cur.id } }];
  return { OR: or } as { OR: Array<Record<F, Date | { lt?: Date; lte?: Date }> & { id?: { lt: string } }> };
}
export const newest = <F extends string>(field: F) => [{ [field]: 'desc' as const }, { id: 'desc' as const }] as [Record<F, 'desc'>, { id: 'desc' }];

export const num = (v: { toString(): string } | null | undefined): string | null => (v == null ? null : v.toString());
export const poisha = (v: bigint | null | undefined): string | null => (v == null ? null : String(Number(v) / 100));
export const iso = (d: Date | null | undefined): string | null => d?.toISOString() ?? null;
export const clip = (s: string | null | undefined, n = 160): string | null => (s == null ? null : s.length > n ? `${s.slice(0, n)}…` : s);

/** What staff did to one target, with the staff member's name. */
export async function listStaffActions(db: PrismaClient, where: Prisma.AdminAuditEventWhereInput, s: Seek): Promise<Item[]> {
  const rows = await db.adminAuditEvent.findMany({
    where: { ...where, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take,
    select: { id: true, createdAt: true, action: true, actorRole: true, actorUserId: true, reason: true },
  });
  const staff = rows.length ? await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorUserId))] } }, select: { id: true, email: true, adminProfile: { select: { displayName: true } } } }) : [];
  const by = new Map(staff.map((u) => [u.id, u.adminProfile?.displayName ?? u.email]));
  return rows.map((x) => ({ at: x.createdAt, id: x.id, row: { action: x.action, actor: by.get(x.actorUserId) ?? null, role: x.actorRole, reason: clip(x.reason, 300) } }));
}

function toRow(x: Item, masked: readonly string[]): RecordRow {
  const row: RecordRow = { ...x.row, id: x.id, at: x.at.toISOString() };
  for (const cell of masked) if (typeof row[cell] === 'string') row[cell] = maskName(row[cell]);
  return row;
}

/** One page of one dataset. `masked` names the cells to hide partly from this reader. */
export async function readDataset<K>(def: RecordDataset<K>, db: PrismaClient, keys: K, input: unknown, masked: readonly string[]): Result<RecordPage> {
  const p = recordsQuerySchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid query');
  const got = await def.load(db, keys, { cur: decodeCursor(p.data.after), take: p.data.limit + 1 });
  const items = got.slice(0, p.data.limit);
  const last = items[items.length - 1];
  return good({ rows: items.map((x) => toRow(x, masked)), next: got.length > items.length && last ? encodeCursor(last.at, last.id) : null });
}

/**
 * One time-ordered list over many tables. Each source returns its own newest rows below the cursor and the merge keeps
 * the first `limit`. The order is total (time, then source, then id), so no event is repeated or skipped across pages.
 */
export async function readTimeline<K>(datasets: Record<string, RecordDataset<K>>, db: PrismaClient, keys: K, input: unknown, masked: readonly string[]): Result<TimelinePage> {
  const p = recordsQuerySchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'Invalid query');
  const { limit } = p.data;
  // The cursor id is "source:id". Sources after it may still hold rows at that exact time; earlier ones may not.
  const cur = decodeCursor(p.data.after);
  const cut = cur ? cur.id.indexOf(':') : -1;
  const curSource = cur && cut > 0 ? cur.id.slice(0, cut) : '';
  const seekFor = (source: string): Position | null => {
    if (!cur) return null;
    if (source === curSource) return { t: cur.t, id: cur.id.slice(cut + 1) };
    return { t: cur.t, id: '', edge: source > curSource ? 'include' : 'exclude' };
  };
  const lists = await Promise.all(
    Object.entries(datasets).map(async ([source, def]) =>
      (await def.load(db, keys, { cur: seekFor(source), take: limit + 1 })).map((x, order) => ({ ...x, source, order }))),
  );
  const merged = lists.flat().sort((a, b) => b.at.getTime() - a.at.getTime() || (a.source < b.source ? -1 : a.source > b.source ? 1 : a.order - b.order));
  const items = merged.slice(0, limit);
  const last = items[items.length - 1];
  return good({
    rows: items.map((x) => ({ ...toRow(x, masked), source: x.source }) as RecordRow & { source: string }),
    next: merged.length > items.length && last ? encodeCursor(last.at, `${last.source}:${last.id}`) : null,
  });
}
