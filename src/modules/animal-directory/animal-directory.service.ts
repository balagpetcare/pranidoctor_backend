/**
 * Admin animal directory: list, search, head counts and the species/breed choices, over every registered animal.
 *
 * Built like the customer directory for tens of millions of rows: cursor paging over (createdAt, id), search through
 * indexed lookups with a hard cap, bounded counts and cached head counts. SUPPORT sees the owner's name and phone masked.
 */
import { Prisma, type PrismaClient } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { COUNT_CAP, SEARCH_CAP, decodeCursor, dhakaDayStart, encodeCursor, likeContains } from '../customer-directory/directory.rules.js';
import { QUERY_TIMEOUT_MS, fail, good, isTimeout, ts, type Result, type Tx } from '../customer-directory/directory.service.js';
import { iso, num } from '../customer-directory/record-kit.js';
import { identifierKey } from '../farm-ops/animal-identifiers.rules.js';
import { maskName, maskPhone } from '../portal/masking.js';
import type { SupportActor } from '../support/support-admin.service.js';

import { animalQuerySchema, classifyAnimalSearch, type AnimalQuery, type AnimalSearch } from './animal.rules.js';

const { sql, join, empty } = Prisma;

export type Named = { code: string; labelBn: string; labelEn: string };
export type AnimalRow = {
  id: string;
  name: string | null;
  tag: string | null;
  photoUrl: string | null;
  kind: string;
  species: Named;
  breed: Named | null;
  breedNote: string | null;
  sex: string;
  bornAt: string | null;
  bornApprox: boolean;
  stage: string | null;
  status: string;
  weightKg: string | null;
  weighedAt: string | null;
  owner: { userId: string; name: string | null; phone: string | null };
  farm: string | null;
  createdAt: string;
};
export type AnimalPage = {
  rows: AnimalRow[];
  next: string | null;
  prev: string | null;
  /** `more` means "at least this many": counting stops at the cap, or earlier when a rare filter mix takes too long. */
  total: { count: number; more: boolean };
  capped: boolean;
};

/** Files are read through the admin upload endpoint: stored links may point at a host the browser cannot reach. */
export const photoUrl = (p: { mediaAssetId: string | null; url: string | null }): string | null =>
  p.mediaAssetId ? `/api/admin/uploads/${encodeURIComponent(p.mediaAssetId)}` : p.url;

type Scope = { speciesId: string | null; breedId: string | null; ownerId: string | null };

function filters(q: AnimalQuery, s: Scope): Prisma.Sql {
  const and: Prisma.Sql[] = [sql`a."deletedAt" IS NULL`];
  if (s.ownerId) and.push(sql`a."ownerId" = ${s.ownerId}`);
  // A breed belongs to one species, so the species test would add nothing but a worse plan.
  if (s.breedId) and.push(sql`a."breedId" = ${s.breedId}`);
  else if (s.speciesId) and.push(sql`a."speciesId" = ${s.speciesId}`);
  if (q.status) and.push(sql`a."status" = ${q.status}::"AnimalLifeStatus"`);
  if (q.stage) and.push(sql`a."stage" = ${q.stage}`);
  if (q.sex) and.push(sql`a."sex" = ${q.sex}::"AnimalSex"`);
  if (q.from) and.push(sql`a."createdAt" >= ${ts(dhakaDayStart(q.from))}`);
  if (q.to) and.push(sql`a."createdAt" < ${ts(dhakaDayStart(q.to, 1))}`);
  return join(and, ' AND ');
}

/** Indexed lookups only; each branch stops at the cap, so a common name cannot read the whole table. */
function searchSql(plan: Exclude<AnimalSearch, { kind: 'too_short' }>, where: Prisma.Sql): Prisma.Sql {
  const cap = SEARCH_CAP + 1;
  const byOwner = (cond: Prisma.Sql) => sql`(SELECT a."id" FROM "CustomerProfile" c JOIN "User" u ON u."id" = c."userId" JOIN "Animal" a ON a."ownerId" = c."id"
    WHERE ${cond} AND ${where} LIMIT ${cap})`;
  if (plan.kind === 'phone') return byOwner(sql`u."phone" IN (${join(plan.exact)})`);
  if (plan.kind === 'id') {
    return sql`(SELECT a."id" FROM "Animal" a WHERE a."id" = ${plan.id} AND ${where}) UNION ${byOwner(sql`c."id" = ${plan.id}`)} UNION ${byOwner(sql`u."id" = ${plan.id}`)}`;
  }
  const grams = (column: Prisma.Sql, text: string) => sql`pd_text_grams(${column}) @> pd_text_grams(${text}) AND ${column} ILIKE ${likeContains(text)}`;
  const animal = (cond: Prisma.Sql) => sql`(SELECT a."id" FROM "Animal" a WHERE ${cond} AND ${where} LIMIT ${cap})`;
  const keys = [...new Set(plan.variants.flatMap((v) => identifierKey(v) ?? []))];
  // The exact tag has its own branch: among many tags that merely contain the text, the cap could cut it off.
  const branches = plan.variants.map((v) => animal(sql`pd_text_grams(a."tagNumber") @> pd_text_grams(${v}) AND a."tagNumber" = ${v}`));
  branches.push(...plan.variants.flatMap((v) => [animal(grams(sql`a."name"`, v)), animal(grams(sql`a."tagNumber"`, v))]));
  if (keys.length) {
    branches.push(sql`(SELECT a."id" FROM "AnimalIdentifier" i JOIN "Animal" a ON a."id" = i."animalId"
      WHERE i."normalizedValue" IN (${join(keys)}) AND i."hiddenAt" IS NULL AND ${where} LIMIT ${cap})`);
  }
  // Names carry no digits worth searching in several spellings.
  branches.push(sql`(SELECT a."id" FROM "CustomerProfile" c JOIN "Animal" a ON a."ownerId" = c."id" WHERE ${grams(sql`c."displayName"`, plan.variants[0]!)} AND ${where} LIMIT ${cap})`);
  return join(branches, ' UNION ');
}

type Key = { id: string; createdAt: Date };

async function hydrate(tx: Tx, keys: Key[], masked: boolean): Promise<AnimalRow[]> {
  const ids = keys.map((k) => k.id);
  if (ids.length === 0) return [];
  const label = { select: { code: true, labelBn: true, labelEn: true } } as const;
  // One after another: a transaction has a single connection.
  const animals = await tx.animal.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, name: true, tagNumber: true, kind: true, breedNote: true, sex: true, dateOfBirth: true, dobIsApproximate: true, stage: true, status: true, createdAt: true,
      species: label, breed: label, farm: { select: { name: true } },
      owner: { select: { displayName: true, user: { select: { id: true, phone: true } } } },
    },
  });
  const weights = await tx.$queryRaw<{ animalId: string; weightKg: Prisma.Decimal; measuredAt: Date }[]>(sql`SELECT x."id" AS "animalId", m."weightKg", m."measuredAt"
    FROM unnest(${ids}::text[]) AS x("id") CROSS JOIN LATERAL (SELECT "weightKg", "measuredAt" FROM "AnimalMeasurement"
      WHERE "animalId" = x."id" AND "weightKg" IS NOT NULL ORDER BY "measuredAt" DESC LIMIT 1) m`);
  // A side view shows the animal best; otherwise whichever photo is newest.
  const photos = await tx.$queryRaw<{ animalId: string; mediaAssetId: string | null; url: string | null }[]>(sql`SELECT DISTINCT ON ("animalId") "animalId", "mediaAssetId", "url"
    FROM "AnimalPhoto" WHERE "animalId" = ANY(${ids}::text[]) ORDER BY "animalId", ("angle" IN ('LEFT', 'RIGHT')) DESC, "createdAt" DESC`);
  const byId = new Map(animals.map((a) => [a.id, a]));
  const weight = new Map(weights.map((w) => [w.animalId, w]));
  const photo = new Map(photos.map((p) => [p.animalId, photoUrl(p)]));
  return ids.flatMap((id) => {
    const a = byId.get(id);
    if (!a) return [];
    const w = weight.get(id);
    const { displayName, user } = a.owner;
    return [{
      id, name: a.name, tag: a.tagNumber, photoUrl: photo.get(id) ?? null, kind: a.kind, species: a.species, breed: a.breed, breedNote: a.breedNote,
      sex: a.sex, bornAt: iso(a.dateOfBirth), bornApprox: a.dobIsApproximate, stage: a.stage, status: a.status,
      weightKg: num(w?.weightKg), weighedAt: iso(w?.measuredAt),
      owner: { userId: user.id, name: (masked ? maskName(displayName) : displayName) || null, phone: (masked ? maskPhone(user.phone) : user.phone) || null },
      farm: a.farm?.name ?? null, createdAt: a.createdAt.toISOString(),
    }];
  });
}

/** Turns the filter codes into ids. `null` means a filter names something that does not exist, so nothing can match. */
async function resolveScope(db: PrismaClient, q: AnimalQuery): Promise<Scope | null> {
  const species = q.species ? await db.animalSpecies.findUnique({ where: { code: q.species }, select: { id: true } }) : null;
  if (q.species && !species) return null;
  const breed = q.breed && species ? await db.animalBreed.findFirst({ where: { speciesId: species.id, code: q.breed }, select: { id: true } }) : null;
  if (q.breed && !breed) return null;
  const owner = q.owner ? await db.customerProfile.findFirst({ where: { OR: [{ id: q.owner }, { userId: q.owner }] }, select: { id: true } }) : null;
  if (q.owner && !owner) return null;
  return { speciesId: species?.id ?? null, breedId: breed?.id ?? null, ownerId: owner?.id ?? null };
}

/** The total is a convenience: past this it says "at least a page" instead of holding the list back. */
const COUNT_TIMEOUT_MS = 1_500;

export async function listAnimalDirectory(actor: SupportActor, input: unknown, db: PrismaClient = getPrisma()): Result<AnimalPage> {
  const parsed = animalQuerySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid query');
  const q = parsed.data;
  const plan = q.q ? classifyAnimalSearch(q.q) : null;
  if (plan?.kind === 'too_short') return fail(422, 'QUERY_TOO_SHORT', 'খুঁজতে কমপক্ষে ৩ অক্ষর লিখুন।');
  const scope = await resolveScope(db, q);
  if (!scope) return good({ rows: [], next: null, prev: null, total: { count: 0, more: false }, capped: false });
  const where = filters(q, scope);
  const masked = actor.role === 'SUPPORT';

  try {
    return await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(QUERY_TIMEOUT_MS)}, true)`;

        if (plan) {
          const exactFirst = plan.kind === 'text' ? sql`(COALESCE(a."tagNumber", '') IN (${join(plan.variants)})) DESC,` : empty;
          const found = await tx.$queryRaw<Key[]>(sql`WITH hit AS (${searchSql(plan, where)})
            SELECT a."id", a."createdAt" FROM hit JOIN "Animal" a ON a."id" = hit."id"
            ORDER BY ${exactFirst} a."createdAt" DESC, a."id" DESC LIMIT ${SEARCH_CAP + 1}`);
          const capped = found.length > SEARCH_CAP;
          const keys = found.slice(0, SEARCH_CAP);
          return good({ rows: await hydrate(tx, keys, masked), next: null, prev: null, total: { count: keys.length, more: capped }, capped });
        }

        const cur = decodeCursor(q.after ?? q.before);
        const back = !!q.before;
        const at = cur ? sql`(${ts(new Date(cur.t))}, ${cur.id})` : empty;
        const seek = !cur ? empty : back ? sql`AND (a."createdAt", a."id") > ${at}` : sql`AND (a."createdAt", a."id") < ${at}`;
        const order = back ? sql`a."createdAt" ASC, a."id" ASC` : sql`a."createdAt" DESC, a."id" DESC`;
        const got = await tx.$queryRaw<Key[]>(sql`SELECT a."id", a."createdAt" FROM "Animal" a WHERE ${where} ${seek} ORDER BY ${order} LIMIT ${q.limit + 1}`);
        const extra = got.length > q.limit;
        const keys = got.slice(0, q.limit);
        if (back) keys.reverse();
        const rows = await hydrate(tx, keys, masked);
        const first = keys[0];
        const last = keys[keys.length - 1];
        const hasNext = back ? !!cur : extra;
        const hasPrev = back ? extra : !!cur;
        return good({
          rows,
          next: hasNext && last ? encodeCursor(last.createdAt, last.id) : null,
          prev: hasPrev && first ? encodeCursor(first.createdAt, first.id) : null,
          total: await countUpToCap(tx, where, keys.length, hasNext || hasPrev),
          capped: false,
        });
      },
      { timeout: QUERY_TIMEOUT_MS * 3, maxWait: 5_000 },
    );
  } catch (e) {
    if (isTimeout(e)) return fail(503, 'SEARCH_TOO_BROAD', 'খোঁজাটি বেশি বিস্তৃত। আরও নির্দিষ্ট নাম বা ট্যাগ লিখুন, অথবা একটি ফিল্টার কমান।');
    throw e;
  }
}

/** Runs last in its transaction: a timeout here ends the transaction's use, and the rows are already read. */
async function countUpToCap(tx: Tx, where: Prisma.Sql, onPage: number, morePages: boolean): Promise<AnimalPage['total']> {
  if (!morePages) return { count: onPage, more: false };
  await tx.$executeRaw`SAVEPOINT head_count`;
  try {
    await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(COUNT_TIMEOUT_MS)}, true)`;
    const got = await tx.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM "Animal" a WHERE ${where} LIMIT ${COUNT_CAP + 1}) x`);
    const n = got[0]?.n ?? 0;
    return { count: Math.min(n, COUNT_CAP), more: n > COUNT_CAP };
  } catch (e) {
    if (!isTimeout(e)) throw e;
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT head_count`;
    return { count: onPage, more: true };
  }
}

// ---- head counts and choices --------------------------------------------------------------------------------------------

export type AnimalStats = {
  total: number;
  active: number;
  sick: number;
  left: number;
  addedToday: number;
  added7Days: number;
  bySpecies: (Named & { kind: string; count: number })[];
  asOf: string;
};
const STATS_TTL_MS = 5 * 60_000;
let cached: { at: number; value: AnimalStats } | null = null;
let running: Promise<AnimalStats> | null = null;

async function countAll(db: PrismaClient, now: Date): Promise<AnimalStats> {
  const today = dhakaDayStart(new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10));
  const week = new Date(today.getTime() - 6 * 86_400_000);
  const [groups, added, sick, species] = await Promise.all([
    db.$queryRaw<{ speciesId: string; status: string; n: number }[]>(
      sql`SELECT "speciesId", "status"::text AS status, count(*)::int AS n FROM "Animal" WHERE "deletedAt" IS NULL GROUP BY 1, 2`,
    ),
    db.$queryRaw<{ today: number; week: number }[]>(
      sql`SELECT count(*) FILTER (WHERE "createdAt" >= ${ts(today)})::int AS today, count(*)::int AS week FROM "Animal" WHERE "createdAt" >= ${ts(week)} AND "deletedAt" IS NULL`,
    ),
    db.animal.count({ where: { stage: 'SICK_ISOLATED', status: 'ACTIVE', deletedAt: null } }),
    db.animalSpecies.findMany({ orderBy: { sortOrder: 'asc' }, select: { id: true, code: true, kind: true, labelBn: true, labelEn: true } }),
  ]);
  const sum = (test: (g: (typeof groups)[number]) => boolean) => groups.reduce((n, g) => (test(g) ? n + g.n : n), 0);
  const total = sum(() => true);
  const active = sum((g) => g.status === 'ACTIVE');
  return {
    total, active, sick, left: total - active, addedToday: added[0]?.today ?? 0, added7Days: added[0]?.week ?? 0,
    bySpecies: species.map(({ id, ...s }) => ({ ...s, count: sum((g) => g.speciesId === id) })),
    asOf: now.toISOString(),
  };
}

/** Counting every animal on each page view would be wasteful: one count runs at a time and is reused for 5 minutes. */
export async function animalStats(db: PrismaClient = getPrisma(), now: Date = new Date()): Result<AnimalStats> {
  if ((!cached || now.getTime() - cached.at >= STATS_TTL_MS) && !running) {
    running = countAll(db, now)
      .then((value) => {
        cached = { at: now.getTime(), value };
        return value;
      })
      .finally(() => {
        running = null;
      });
    // An older answer is shown at once while the new count runs.
    if (cached) running.catch((e: unknown) => console.error('[animal-directory] count failed', e));
  }
  return good(cached ? cached.value : await running!);
}

/** Species with their breeds, for the filters and the edit form. */
export async function animalCatalog(db: PrismaClient = getPrisma()): Result<(Named & { kind: string; breeds: Named[] })[]> {
  const label = { code: true, labelBn: true, labelEn: true } as const;
  return good(await db.animalSpecies.findMany({
    orderBy: { sortOrder: 'asc' },
    select: { ...label, kind: true, breeds: { where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: label } },
  }));
}
