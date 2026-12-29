/**
 * Coverage index: the one place that turns approved partner coverage into the table request matching reads.
 *
 * A technician's approved coverage lives in `AiTechnicianProfileArea` (the `Area` tree the app writes). Request
 * matching used to read `AiTechnicianDivisionServiceArea` by district/upazila *text*, so the two never agreed: a
 * technician picked areas in the app and matched none of them. Coverage writes now rebuild the matching table in the
 * same transaction, and matching compares names from both sides of the FK — Bengali and English both land, because
 * the index row carries `districtId`/`upazilaId`/`unionId` and the area rows carry `name` *and* `nameBn`.
 *
 * A district pick means the whole district, so it expands into one index row per upazila child. Only an approved
 * selection reaches `replace()`; a pending proposal sits in `AdminAuditEvent` and is never indexed.
 */
import type { Prisma, PrismaClient } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

type Tx = Prisma.TransactionClient | PrismaClient;

type Node = {
  id: string;
  type: string;
  parentId: string | null;
  isActive: boolean;
  name: string;
  nameBn: string | null;
};

export type IndexRow = {
  aiTechnicianId: string;
  district: string;
  upazila: string;
  unionOrArea: string | null;
  districtId: string;
  upazilaId: string;
  unionId: string | null;
};

const MAX_DEPTH = 8;

/**
 * The index text columns and the area names they point at serve different readers.
 *
 * `AiTechnicianDivisionServiceArea.district/upazila` are matched as text by technician discovery, which receives
 * English area names from the customer app, so the English `name` goes in the column. The Bengali name reaches the
 * coverage matcher through the `bdDistrict`/`bdUpazila` FK instead, so a Bengali request still matches.
 */
const label = (n: Node): string => n.name.trim();

async function loadNodes(db: Tx, ids: string[]): Promise<Map<string, Node>> {
  const found = new Map<string, Node>();
  let batch = [...new Set(ids)];
  for (let depth = 0; depth < MAX_DEPTH && batch.length; depth++) {
    const rows = await db.area.findMany({
      where: { id: { in: batch.filter((id) => !found.has(id)) } },
      select: { id: true, type: true, parentId: true, isActive: true, name: true, nameBn: true },
    });
    for (const row of rows) found.set(row.id, row);
    batch = [...new Set(rows.flatMap((r) => (r.parentId ? [r.parentId] : [])))];
  }
  return found;
}

function ancestorsOf(node: Node, nodes: Map<string, Node>): Node[] {
  const chain: Node[] = [];
  let parent = node.parentId;
  for (let depth = 0; depth < MAX_DEPTH && parent; depth++) {
    const next = nodes.get(parent);
    if (!next) break;
    chain.push(next);
    parent = next.parentId;
  }
  return chain;
}

/** Builds the index rows for one technician's approved selection, without touching the database. */
export function indexRowsFor(
  technicianProfileId: string,
  picks: string[],
  nodes: Map<string, Node>,
  upazilaChildren: Map<string, string[]>,
): IndexRow[] {
  const rows = new Map<string, IndexRow>();
  const push = (district: Node, upazila: Node, union: Node | null) => {
    const row: IndexRow = {
      aiTechnicianId: technicianProfileId,
      district: label(district),
      upazila: label(upazila),
      unionOrArea: union ? label(union) : null,
      districtId: district.id,
      upazilaId: upazila.id,
      unionId: union?.id ?? null,
    };
    rows.set(`${row.districtId}|${row.upazilaId}|${row.unionId ?? ''}`, row);
  };
  for (const id of picks) {
    const node = nodes.get(id);
    if (!node || !node.isActive) continue;
    const chain = [node, ...ancestorsOf(node, nodes)];
    const district = chain.find((n) => n.type === 'DISTRICT');
    const upazila = chain.find((n) => n.type === 'UPAZILA');
    const union = chain.find((n) => n.type === 'UNION');
    if (node.type === 'DISTRICT') {
      const children = upazilaChildren.get(node.id) ?? [];
      if (children.length === 0) continue;
      for (const childId of children) {
        const child = nodes.get(childId);
        if (child) push(node, child, null);
      }
      continue;
    }
    if (!district || !upazila) continue;
    push(district, upazila, node.type === 'UNION' ? (union ?? node) : null);
  }
  return [...rows.values()];
}

/**
 * The index rows carry the geography ids of the normalized `District`/`Upazila`/`Union` tables, which are a different
 * table from the `Area` tree the technician picks in. Writing `Area` ids there violated the foreign key, so every
 * coverage sync of an app-picked area failed. Names are the join: an `Area` node is matched to the geography row with
 * the same name (English or Bengali) under the same parent, and a node with no counterpart keeps a null id — the
 * matcher reads the text columns first and does not need it.
 */
type GeoNode = {
  id: string;
  name: string;
  nameBn: string | null;
  nameEn: string | null;
};

type GeoUpazila = GeoNode & { districtId: string };

/** Pure half of the geography join: which normalized district/upazila each index row belongs to. */
export function matchGeographyIds(
  rows: IndexRow[],
  districts: GeoNode[],
  upazilas: GeoUpazila[],
): Map<string, { districtId: string | null; upazilaId: string | null }> {
  const key = (districtId: string | null, value: string): string =>
    `${districtId ?? ''}|${normalize(value)}`;

  const districtIdFor = new Map<string, string>();
  for (const d of districts) {
    for (const value of [d.name, d.nameBn, d.nameEn]) {
      if (value?.trim()) districtIdFor.set(normalize(value), d.id);
    }
  }
  const upazilaIdFor = new Map<string, string>();
  for (const u of upazilas) {
    for (const value of [u.name, u.nameBn, u.nameEn]) {
      if (value?.trim()) upazilaIdFor.set(key(u.districtId, value), u.id);
    }
  }

  const out = new Map<string, { districtId: string | null; upazilaId: string | null }>();
  for (const row of rows) {
    const districtId = districtIdFor.get(normalize(row.district)) ?? null;
    const upazilaId =
      (districtId ? upazilaIdFor.get(key(districtId, row.upazila)) : undefined) ?? null;
    out.set(`${row.districtId}|${row.upazilaId}`, { districtId, upazilaId });
  }
  return out;
}

async function geographyIds(
  db: Tx,
  rows: IndexRow[],
): Promise<Map<string, { districtId: string | null; upazilaId: string | null }>> {
  if (rows.length === 0) return new Map();
  const names = [...new Set(rows.flatMap((row) => [row.district, row.upazila]))];
  const [districts, upazilas] = await Promise.all([
    db.district.findMany({
      where: { OR: [{ name: { in: names } }, { nameBn: { in: names } }, { nameEn: { in: names } }] },
      select: { id: true, name: true, nameBn: true, nameEn: true },
    }),
    db.upazila.findMany({
      where: { OR: [{ name: { in: names } }, { nameBn: { in: names } }, { nameEn: { in: names } }] },
      select: { id: true, name: true, nameBn: true, nameEn: true, districtId: true },
    }),
  ]);
  return matchGeographyIds(rows, districts, upazilas);
}

/**
 * Rebuilds `AiTechnicianDivisionServiceArea` from `AiTechnicianProfileArea`. Delete-then-insert inside the caller's
 * transaction: an area the technician removed must stop matching on the same commit that removed it.
 */
export async function syncTechnicianCoverageIndex(
  tx: Tx,
  technicianProfileId: string,
): Promise<number> {
  const picks = await tx.aiTechnicianProfileArea.findMany({
    where: { aiTechnicianId: technicianProfileId },
    orderBy: { priority: 'asc' },
    select: { areaId: true },
  });
  const ids = picks.map((p) => p.areaId);
  const nodes = await loadNodes(tx, ids);
  const districtIds = [...nodes.values()].filter((n) => n.type === 'DISTRICT').map((n) => n.id);
  const upazilaChildren = new Map<string, string[]>();
  if (districtIds.length) {
    const children = await tx.area.findMany({
      where: { parentId: { in: districtIds }, type: 'UPAZILA', isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, parentId: true },
    });
    for (const child of children) {
      if (!child.parentId) continue;
      const list = upazilaChildren.get(child.parentId) ?? [];
      list.push(child.id);
      upazilaChildren.set(child.parentId, list);
    }
  }
  const rows = indexRowsFor(technicianProfileId, ids, nodes, upazilaChildren);
  const geo = await geographyIds(tx, rows);
  await tx.aiTechnicianDivisionServiceArea.deleteMany({ where: { aiTechnicianId: technicianProfileId } });
  if (rows.length) {
    await tx.aiTechnicianDivisionServiceArea.createMany({
      data: rows.map((row) => ({
        aiTechnicianId: row.aiTechnicianId,
        district: row.district,
        upazila: row.upazila,
        unionOrArea: row.unionOrArea,
        districtId: geo.get(`${row.districtId}|${row.upazilaId}`)?.districtId ?? null,
        upazilaId: geo.get(`${row.districtId}|${row.upazilaId}`)?.upazilaId ?? null,
        unionId: null,
      })),
    });
  }
  return rows.length;
}

const normalize = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');

const namesOf = (...values: (string | null | undefined)[]): Set<string> =>
  new Set(values.filter((v): v is string => Boolean(v?.trim())).map(normalize));

export type CoverageMatcher = (district: string, upazila: string, unionOrArea?: string | null) => boolean;

const NEVER: CoverageMatcher = () => false;

type CoverageRow = {
  district: string;
  upazila: string;
  unionOrArea: string | null;
  bdDistrict: { name: string; nameBn: string | null } | null;
  bdUpazila: { name: string; nameBn: string | null } | null;
  bdUnion: { name: string; nameBn: string | null } | null;
};

const coverageSelect = {
  district: true,
  upazila: true,
  unionOrArea: true,
  bdDistrict: { select: { name: true, nameBn: true } },
  bdUpazila: { select: { name: true, nameBn: true } },
  bdUnion: { select: { name: true, nameBn: true } },
} as const;

/** Builds the matcher from rows already fetched, so a list screen resolves coverage in one query, not one per row. */
export function buildCoverageMatcher(rows: CoverageRow[]): CoverageMatcher {
  if (rows.length === 0) return NEVER;
  const entries = rows.map((row) => ({
    districts: namesOf(row.district, row.bdDistrict?.name, row.bdDistrict?.nameBn),
    upazilas: namesOf(row.upazila, row.bdUpazila?.name, row.bdUpazila?.nameBn),
    unions: namesOf(row.unionOrArea, row.bdUnion?.name, row.bdUnion?.nameBn),
  }));
  return (district, upazila, unionOrArea) => {
    const d = normalize(district ?? '');
    const u = normalize(upazila ?? '');
    if (!d || !u) return false;
    const wanted = unionOrArea?.trim() ? normalize(unionOrArea) : null;
    return entries.some((entry) => {
      if (!entry.districts.has(d) || !entry.upazilas.has(u)) return false;
      if (entry.unions.size === 0 || !wanted) return true;
      for (const covered of entry.unions) {
        if (covered === wanted || covered.includes(wanted) || wanted.includes(covered)) return true;
      }
      return false;
    });
  };
}

/** Matchers for many technicians from a single query, keyed by technician profile id. */
export async function loadCoverageMatchers(
  technicianProfileIds: string[],
  db: Tx = getPrisma(),
): Promise<Map<string, CoverageMatcher>> {
  const ids = [...new Set(technicianProfileIds)];
  if (ids.length === 0) return new Map();
  const rows = await db.aiTechnicianDivisionServiceArea.findMany({
    where: { aiTechnicianId: { in: ids }, isActive: true },
    select: { aiTechnicianId: true, ...coverageSelect },
  });
  const grouped = new Map<string, CoverageRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.aiTechnicianId) ?? [];
    list.push(row);
    grouped.set(row.aiTechnicianId, list);
  }
  const matchers = new Map<string, CoverageMatcher>();
  for (const id of ids) matchers.set(id, buildCoverageMatcher(grouped.get(id) ?? []));
  return matchers;
}

/**
 * Loads a technician's active coverage once and answers coverage questions from it.
 *
 * Names come from the index row *and* from the area it points at, so a coverage row written in Bengali still matches
 * a request spelling the district in English (and the other way round). A row with no union means the whole upazila,
 * which is the old behaviour and still right.
 */
export async function loadTechnicianCoverage(
  technicianProfileId: string,
  db: Tx = getPrisma(),
): Promise<CoverageMatcher> {
  const rows = await db.aiTechnicianDivisionServiceArea.findMany({
    where: { aiTechnicianId: technicianProfileId, isActive: true },
    select: coverageSelect,
  });
  return buildCoverageMatcher(rows);
}

/** Idempotent rebuild for every technician profile; used by `scripts/backfill-technician-coverage-index.ts`. */
export async function backfillTechnicianCoverageIndex(
  db: PrismaClient = getPrisma(),
): Promise<{ profiles: number; rows: number }> {
  const profiles = await db.aiTechnicianProfile.findMany({ select: { id: true }, orderBy: { createdAt: 'asc' } });
  let rows = 0;
  for (const profile of profiles) {
    await db.$transaction((tx) => syncTechnicianCoverageIndex(tx, profile.id));
    rows += await db.aiTechnicianDivisionServiceArea.count({ where: { aiTechnicianId: profile.id } });
  }
  return { profiles: profiles.length, rows };
}
