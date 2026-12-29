/**
 * Admin customer directory: list, search and head counts over every farmer and provider account.
 *
 * Built for 10-15 million rows: cursor paging over (createdAt, id), search through gram indexes with a hard cap,
 * bounded counts, and a cached head count. SUPPORT sees masked identities, as everywhere in the support workspace.
 */
import { Prisma, type PrismaClient } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { maskEmail, maskName, maskPhone } from '../portal/masking.js';
import type { SvcFail, SvcOk } from '../portal/organization.service.js';
import type { SupportActor } from '../support/support-admin.service.js';

import {
  COUNT_CAP,
  DIRECTORY_ROLES,
  SEARCH_CAP,
  classifySearch,
  decodeCursor,
  dhakaDayStart,
  directoryQuerySchema,
  encodeCursor,
  likeContains,
  type DirectoryQuery,
  type DirectoryStatus,
  type SearchPlan,
} from './directory.rules.js';

const { sql, join, empty } = Prisma;
export const fail = (status: number, code: string, message: string): SvcFail => ({ ok: false, status, code, message });
export const good = <T>(value: T): SvcOk<T> => ({ ok: true, value });
export type Result<T> = Promise<SvcOk<T> | SvcFail>;

export type AccountKind = 'CUSTOMER' | 'DOCTOR' | 'AI_TECHNICIAN' | 'HEALTH_WORKER' | 'ORG_USER';
export type DirectoryRow = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  photoUrl: string | null;
  role: string;
  /** Every kind of account this one sign-in runs, not only its main role. */
  accounts: AccountKind[];
  status: DirectoryStatus;
  lockedUntil: string | null;
  place: string | null;
  farmCount: number;
  animalCount: number;
  requestCount: number;
  walletBdt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
};
export type DirectoryPage = {
  rows: DirectoryRow[];
  next: string | null;
  prev: string | null;
  /** `more` means "at least this many": counting stops at the cap. */
  total: { count: number; more: boolean };
  /** The search hit its cap; the admin should type more of the name. */
  capped: boolean;
};

export type Tx = Prisma.TransactionClient;
/** One slow search must not hold a database connection for long. */
export const QUERY_TIMEOUT_MS = 8_000;

export const ts = (d: Date) => sql`${d.toISOString().slice(0, -1)}::timestamp`;
const roleSql = (r: string) => sql`${r}::"UserRole"`;

export function displayStatus(status: string, lockedUntil: Date | null): DirectoryStatus {
  return status === 'SUSPENDED' && lockedUntil ? 'LOCKED' : (status as DirectoryStatus);
}

function filters(q: DirectoryQuery): Prisma.Sql {
  const and: Prisma.Sql[] = [
    q.role ? sql`u."role" = ${roleSql(q.role)}` : sql`u."role" IN (${join(DIRECTORY_ROLES.map(roleSql))})`,
  ];
  if (q.status === 'LOCKED') and.push(sql`u."status" = 'SUSPENDED'::"UserStatus" AND u."lockedUntil" IS NOT NULL`);
  else if (q.status === 'SUSPENDED') and.push(sql`u."status" = 'SUSPENDED'::"UserStatus" AND u."lockedUntil" IS NULL`);
  else if (q.status) and.push(sql`u."status" = ${q.status}::"UserStatus"`);
  if (q.from) and.push(sql`u."createdAt" >= ${ts(dhakaDayStart(q.from))}`);
  if (q.to) and.push(sql`u."createdAt" < ${ts(dhakaDayStart(q.to, 1))}`);
  return join(and, ' AND ');
}

/** Indexed lookups only. Each branch stops at the cap, so a very common name cannot read the whole table. */
function searchSql(plan: Exclude<SearchPlan, { kind: 'too_short' }>, where: Prisma.Sql): Prisma.Sql {
  const cap = SEARCH_CAP + 1;
  const user = (cond: Prisma.Sql) => sql`(SELECT u."id" FROM "User" u WHERE ${cond} AND ${where} LIMIT ${cap})`;
  const grams = (column: Prisma.Sql, text: string) =>
    sql`pd_text_grams(${column}) @> pd_text_grams(${text}) AND ${column} ILIKE ${likeContains(text)}`;
  switch (plan.kind) {
    case 'phone':
      return user(sql`u."phone" IN (${join(plan.exact)})`);
    case 'digits':
      return user(grams(sql`u."phone"`, plan.digits));
    case 'email':
      return user(grams(sql`u."email"`, plan.text));
    case 'id':
      return sql`${user(sql`u."id" = ${plan.id}`)} UNION
        (SELECT u."id" FROM "CustomerProfile" c JOIN "User" u ON u."id" = c."userId" WHERE c."id" = ${plan.id} AND ${where})`;
    case 'name': {
      // Provider tables hold thousands of rows, not millions; a plain scan of them is fine.
      const provider = (table: Prisma.Sql) => sql`(SELECT u."id" FROM ${table} p JOIN "User" u ON u."id" = p."userId"
        WHERE p."displayName" ILIKE ${likeContains(plan.text)} AND ${where} LIMIT ${cap})`;
      return sql`(SELECT u."id" FROM "CustomerProfile" c JOIN "User" u ON u."id" = c."userId"
          WHERE ${grams(sql`c."displayName"`, plan.text)} AND ${where} LIMIT ${cap})
        UNION ${provider(sql`"DoctorProfile"`)}
        UNION ${provider(sql`"AiTechnicianProfile"`)}
        UNION ${provider(sql`"HealthWorkerProfile"`)}
        UNION ${user(grams(sql`u."email"`, plan.text))}`;
    }
  }
}

type Key = { id: string; createdAt: Date };

async function hydrate(tx: Tx, keys: Key[], masked: boolean): Promise<DirectoryRow[]> {
  const ids = keys.map((k) => k.id);
  if (ids.length === 0) return [];
  // One after another: a transaction has a single connection.
  const users = await tx.user.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, email: true, phone: true, role: true, status: true, lockedUntil: true, createdAt: true,
      customerProfile: {
        select: {
          id: true, displayName: true, profilePhotoThumbUrl: true, profilePhotoUrl: true, primaryVillageName: true,
        },
      },
      doctorProfile: { select: { displayName: true, profilePhotoUrl: true } },
      aiTechnicianProfile: { select: { displayName: true, upazila: true } },
      healthWorkerProfile: { select: { displayName: true, profilePhotoUrl: true } },
      organizationMemberships: { where: { isActive: true }, take: 1, select: { id: true } },
    },
  });
  const wallets = await tx.walletAccount.findMany({ where: { userId: { in: ids } }, select: { userId: true, balanceBdt: true } });
  const seen = await tx.userSession.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _max: { lastSeenAt: true } });
  // Not `_count` in the select above: that groups the whole animal table by owner before it looks at these few people.
  const customerIds = users.flatMap((u) => u.customerProfile?.id ?? []);
  const farms = await tx.farm.groupBy({ by: ['customerId'], where: { customerId: { in: customerIds }, active: true }, _count: { _all: true } });
  const animals = await tx.animal.groupBy({ by: ['ownerId'], where: { ownerId: { in: customerIds }, deletedAt: null }, _count: { _all: true } });
  const requests = await tx.serviceRequest.groupBy({ by: ['customerId'], where: { customerId: { in: customerIds } }, _count: { _all: true } });
  const farmCount = new Map(farms.map((x) => [x.customerId, x._count._all]));
  const animalCount = new Map(animals.map((x) => [x.ownerId, x._count._all]));
  const requestCount = new Map(requests.map((x) => [x.customerId, x._count._all]));
  const byId = new Map(users.map((u) => [u.id, u]));
  const wallet = new Map(wallets.map((w) => [w.userId, w.balanceBdt.toString()]));
  const last = new Map(seen.map((s) => [s.userId, s._max.lastSeenAt?.toISOString() ?? null]));
  return ids.flatMap((id) => {
    const u = byId.get(id);
    if (!u) return [];
    const c = u.customerProfile;
    const name = accountName(u);
    return [{
      id,
      name: masked ? maskName(name) || null : name,
      email: masked ? maskEmail(u.email) || null : u.email,
      phone: masked ? maskPhone(u.phone) || null : u.phone,
      photoUrl: masked ? null : (c?.profilePhotoThumbUrl ?? c?.profilePhotoUrl ?? u.doctorProfile?.profilePhotoUrl ?? u.healthWorkerProfile?.profilePhotoUrl ?? null),
      role: u.role,
      accounts: accountKinds(u),
      status: displayStatus(u.status, u.lockedUntil),
      lockedUntil: u.lockedUntil?.toISOString() ?? null,
      place: c?.primaryVillageName ?? u.aiTechnicianProfile?.upazila ?? null,
      farmCount: farmCount.get(c?.id ?? '') ?? 0,
      animalCount: animalCount.get(c?.id ?? '') ?? 0,
      requestCount: requestCount.get(c?.id ?? '') ?? 0,
      walletBdt: wallet.get(id) ?? null,
      lastSeenAt: last.get(id) ?? null,
      createdAt: u.createdAt.toISOString(),
    }];
  });
}

type Named = { displayName: string | null } | null;
/** Providers are known by their professional name, everyone else by their customer profile. */
export function accountName(u: { role: string; customerProfile: Named; doctorProfile: Named; aiTechnicianProfile: Named; healthWorkerProfile: Named }): string | null {
  const own = u.customerProfile?.displayName ?? null;
  const professional = u.doctorProfile?.displayName ?? u.aiTechnicianProfile?.displayName ?? u.healthWorkerProfile?.displayName ?? null;
  return u.role === 'CUSTOMER' ? (own ?? professional) : (professional ?? own);
}

export function accountKinds(u: {
  customerProfile: unknown;
  doctorProfile: unknown;
  aiTechnicianProfile: unknown;
  healthWorkerProfile: unknown;
  organizationMemberships: readonly unknown[];
}): AccountKind[] {
  return [
    ...(u.customerProfile ? (['CUSTOMER'] as const) : []),
    ...(u.doctorProfile ? (['DOCTOR'] as const) : []),
    ...(u.aiTechnicianProfile ? (['AI_TECHNICIAN'] as const) : []),
    ...(u.healthWorkerProfile ? (['HEALTH_WORKER'] as const) : []),
    ...(u.organizationMemberships.length ? (['ORG_USER'] as const) : []),
  ];
}

export const isTimeout = (e: unknown): boolean => /57014|statement timeout|canceling statement/i.test(e instanceof Error ? `${e.message} ${JSON.stringify(e)}` : String(e));

export async function listDirectory(actor: SupportActor, input: unknown, db: PrismaClient = getPrisma()): Result<DirectoryPage> {
  const parsed = directoryQuerySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid query');
  const q = parsed.data;
  const where = filters(q);
  const masked = actor.role === 'SUPPORT';
  const plan = q.q ? classifySearch(q.q) : null;
  if (plan?.kind === 'too_short') return fail(422, 'QUERY_TOO_SHORT', 'খুঁজতে কমপক্ষে ৩ অক্ষর লিখুন।');

  try {
    return await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(QUERY_TIMEOUT_MS)}, true)`;

        if (plan) {
          const found = await tx.$queryRaw<Key[]>(sql`WITH hit AS (${searchSql(plan, where)})
            SELECT u."id", u."createdAt" FROM hit JOIN "User" u ON u."id" = hit."id"
            ORDER BY u."createdAt" DESC, u."id" DESC LIMIT ${SEARCH_CAP + 1}`);
          const capped = found.length > SEARCH_CAP;
          const keys = found.slice(0, SEARCH_CAP);
          return good(page(await hydrate(tx, keys, masked), keys, false, false, { count: keys.length, more: capped }, capped));
        }

        const cur = decodeCursor(q.after ?? q.before);
        const back = !!q.before;
        const seek = cur
          ? back
            ? sql`AND (u."createdAt", u."id") > (${ts(new Date(cur.t))}, ${cur.id})`
            : sql`AND (u."createdAt", u."id") < (${ts(new Date(cur.t))}, ${cur.id})`
          : empty;
        const order = back ? sql`u."createdAt" ASC, u."id" ASC` : sql`u."createdAt" DESC, u."id" DESC`;
        const got = await tx.$queryRaw<Key[]>(
          sql`SELECT u."id", u."createdAt" FROM "User" u WHERE ${where} ${seek} ORDER BY ${order} LIMIT ${q.limit + 1}`,
        );
        const extra = got.length > q.limit;
        const keys = got.slice(0, q.limit);
        if (back) keys.reverse();
        const counted = await tx.$queryRaw<{ n: number }[]>(
          sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM "User" u WHERE ${where} LIMIT ${COUNT_CAP + 1}) x`,
        );
        const n = counted[0]?.n ?? 0;
        return good(
          page(await hydrate(tx, keys, masked), keys, back ? !!cur : extra, back ? extra : !!cur, { count: Math.min(n, COUNT_CAP), more: n > COUNT_CAP }, false),
        );
      },
      { timeout: QUERY_TIMEOUT_MS * 3, maxWait: 5_000 },
    );
  } catch (e) {
    if (isTimeout(e)) return fail(503, 'SEARCH_TOO_BROAD', 'খোঁজাটি বেশি বিস্তৃত। আরও নির্দিষ্ট নাম, ফোন বা ইমেইল লিখুন।');
    throw e;
  }
}

function page(rows: DirectoryRow[], keys: Key[], hasNext: boolean, hasPrev: boolean, total: DirectoryPage['total'], capped: boolean): DirectoryPage {
  const first = keys[0];
  const last = keys[keys.length - 1];
  return {
    rows,
    next: hasNext && last ? encodeCursor(last.createdAt, last.id) : null,
    prev: hasPrev && first ? encodeCursor(first.createdAt, first.id) : null,
    total,
    capped,
  };
}

// ---- head counts ------------------------------------------------------------------------------------------------------

export type DirectoryStats = {
  total: number;
  active: number;
  suspended: number;
  joinedToday: number;
  joined7Days: number;
  byRole: Record<string, number>;
  asOf: string;
};
const STATS_TTL_MS = 5 * 60_000;
let cached: { at: number; value: DirectoryStats } | null = null;
let running: Promise<DirectoryStats> | null = null;

async function countAll(db: PrismaClient, now: Date): Promise<DirectoryStats> {
  const today = dhakaDayStart(new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10));
  const week = new Date(today.getTime() - 6 * 86_400_000);
  const roles = join(DIRECTORY_ROLES.map(roleSql));
  const [groups, joined] = await Promise.all([
    db.$queryRaw<{ role: string; status: string; n: number }[]>(
      sql`SELECT "role"::text AS role, "status"::text AS status, count(*)::int AS n FROM "User" GROUP BY 1, 2`,
    ),
    db.$queryRaw<{ today: number; week: number }[]>(
      sql`SELECT count(*) FILTER (WHERE "createdAt" >= ${ts(today)})::int AS today, count(*)::int AS week
          FROM "User" WHERE "createdAt" >= ${ts(week)} AND "role" IN (${roles})`,
    ),
  ]);
  const byRole: Record<string, number> = Object.fromEntries(DIRECTORY_ROLES.map((r) => [r, 0]));
  let total = 0;
  let active = 0;
  let suspended = 0;
  for (const g of groups) {
    if (!(g.role in byRole) || g.status === 'DELETED') continue;
    byRole[g.role] = (byRole[g.role] ?? 0) + g.n;
    total += g.n;
    if (g.status === 'ACTIVE') active += g.n;
    if (g.status === 'SUSPENDED') suspended += g.n;
  }
  return { total, active, suspended, joinedToday: joined[0]?.today ?? 0, joined7Days: joined[0]?.week ?? 0, byRole, asOf: now.toISOString() };
}

/** Counting millions of rows on every page view would be wasteful: at most one count runs, and it is reused for 5 minutes. */
export async function directoryStats(db: PrismaClient = getPrisma(), now: Date = new Date()): Result<DirectoryStats> {
  const fresh = cached && now.getTime() - cached.at < STATS_TTL_MS;
  if (!fresh && !running) {
    running = countAll(db, now)
      .then((value) => {
        cached = { at: now.getTime(), value };
        return value;
      })
      .finally(() => {
        running = null;
      });
    // An older answer is shown at once while the new count runs.
    if (cached) running.catch((e: unknown) => console.error('[customer-directory] count failed', e));
  }
  if (cached) return good(cached.value);
  return good(await running!);
}
