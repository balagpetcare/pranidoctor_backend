/**
 * Shop catalogue reads: departments, listings, search, one product, comparison, reviews.
 *
 * Round 3: every active row is listed, priced or not. Our price (`CatalogProductVariant.sellPriceBdt`,
 * `CatalogMedicineVariant.priceSellBdt`) decides whether it can be bought, never whether it is shown.
 * A row without our price is `NOT_FOR_SALE` and can never be ordered. The imported reference price and
 * every other site's price stay out of the shop except in the comparison section, labelled with the site.
 *
 * The list is ONE SQL query over both catalogues (`UNION ALL`), one row per product, paged inside the
 * database, so 25,000 rows are served without loading them into memory.
 */
import { Prisma } from '../../generated/prisma/index.js';
import {
  availabilityOf,
  cleanSourceText,
  isBelievableComparison,
  isPurchasable,
  medicineDepartment,
  medicineImageUrls,
  pickImageUrl,
  prisma,
  prescriptionRequired,
  ShopError,
  stockFor,
  type Availability,
  type ShopKind,
  type StockState,
} from './shop.shared.js';
import { readShopSettings } from './shop.settings.js';

/** Decimal|null from a raw query: `null` stays `null`, never 0. */
function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export type ShopListItem = {
  kind: ShopKind;
  id: string;
  variantId: string;
  name: string;
  brand: string | null;
  pack: string | null;
  priceBdt: number | null;
  /** "৳ ১২০ থেকে" when the product has several priced variants at different prices. */
  priceFromBdt: number | null;
  variantCount: number;
  availability: Availability;
  photo: string | null;
  stock: StockState;
  needsPrescription: boolean;
  rating: { average: number; count: number } | null;
};

export type Department = {
  key: string;
  nameBn: string;
  nameEn: string;
  drawing: string;
  count: number;
  subs: Array<{ key: string; nameBn: string; nameEn: string; count: number }>;
};

// ---------------------------------------------------------------------------
// Animals (B4): eight tiles, derived from data rather than typed per row.
// ---------------------------------------------------------------------------

export type AnimalKey = 'cattle' | 'goat' | 'chicken' | 'duck' | 'cat' | 'dog' | 'rabbit' | 'other';

export const ANIMAL_KEYS: AnimalKey[] = ['cattle', 'goat', 'chicken', 'duck', 'cat', 'dog', 'rabbit', 'other'];

/** Words that put a row under an animal, matched as whole words. `other` has none on purpose. */
const ANIMAL_WORDS: Record<Exclude<AnimalKey, 'other'>, string[]> = {
  cattle: ['cattle', 'cow', 'cows', 'buffalo', 'bull', 'calf', 'calves', 'heifer', 'ox'],
  goat: ['goat', 'goats', 'sheep', 'lamb', 'lambkin'],
  chicken: ['chicken', 'chickens', 'broiler', 'layer', 'sonali', 'poultry', 'hen', 'chick'],
  duck: ['duck', 'ducks', 'duckling'],
  cat: ['cat', 'cats', 'kitten', 'kittens', 'feline'],
  dog: ['dog', 'dogs', 'puppy', 'puppies', 'canine'],
  rabbit: ['rabbit', 'rabbits', 'bunny'],
};

/** Source `animalTypes` values -> the tiles they belong to. "Poultry" means both hen and duck. */
const SOURCE_ANIMALS: Record<string, AnimalKey[]> = {
  cattle: ['cattle', 'goat'],
  poultry: ['chicken', 'duck'],
  'pets & birds': ['cat', 'dog', 'rabbit'],
  pet: ['cat', 'dog', 'rabbit'],
  fish: ['other'],
};

function animalPattern(key: AnimalKey): RegExp {
  const words = ANIMAL_WORDS[key as Exclude<AnimalKey, 'other'>];
  return new RegExp(`(^|[^a-z])(${words.join('|')})([^a-z]|$)`, 'i');
}

function animalsFromText(text: string): AnimalKey[] {
  const lower = text.toLowerCase();
  const out: AnimalKey[] = [];
  for (const key of ANIMAL_KEYS) {
    if (key === 'other') continue;
    if (animalPattern(key).test(lower)) out.push(key);
  }
  return out.length ? out : ['other'];
}

/** Animals of a product, from its category code and its name. */
export function animalsOfProduct(categoryCode: string | null | undefined, name: string): AnimalKey[] {
  return animalsFromText(`${categoryCode ?? ''} ${name}`);
}

/** Animals of a medicine, from `animalTypes`, `speciesHint` and its own name. */
export function animalsOfMedicine(animalTypes: string[], speciesHint: string[], name: string): AnimalKey[] {
  const set = new Set<AnimalKey>();
  for (const raw of animalTypes) {
    for (const key of SOURCE_ANIMALS[raw.trim().toLowerCase()] ?? []) set.add(key);
  }
  for (const hint of speciesHint) {
    for (const key of animalsFromText(hint)) if (key !== 'other') set.add(key);
  }
  if (set.size) return [...set];
  return animalsFromText(name);
}

/** SQL predicate for the animal filter, parameterised on word lists. */
function animalSql(column: Prisma.Sql, animal: AnimalKey): Prisma.Sql {
  if (animal === 'other') return Prisma.sql`NOT (${animalAnySql(column)})`;
  return animalAnySql(column, animal);
}

function animalAnySql(column: Prisma.Sql, only?: AnimalKey): Prisma.Sql {
  const keys = (only ? [only] : ANIMAL_KEYS.filter((k) => k !== 'other')) as Array<Exclude<AnimalKey, 'other'>>;
  const parts = keys.map((key) => Prisma.sql`${column} ~* ${`\\m(${ANIMAL_WORDS[key].join('|')})\\M`}`);
  return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
}

function animalFilter(animal: string | undefined): AnimalKey | undefined {
  if (!animal) return undefined;
  if (!ANIMAL_KEYS.includes(animal as AnimalKey)) {
    throw new ShopError(422, 'VALIDATION_ERROR', 'প্রাণীর ধরনটি সঠিক নয়।');
  }
  return animal as AnimalKey;
}

/** The `?animal=` value as a known key, or a 422 — never an unknown bucket silently treated as all. */
export function animalKeyOf(animal: string | undefined): AnimalKey | undefined {
  return animalFilter(animal);
}

// ---------------------------------------------------------------------------
// Helpers shared by every read
// ---------------------------------------------------------------------------

function productName(product: { nameBn: string | null; nameEn: string }): string {
  return (product.nameBn ?? '').trim() || product.nameEn;
}

/** Variant label for a product: the pack, else the variant name when it differs from the product name. */
function productPack(variant: { name: string; packSize: string | null; packUnit: string | null }, name: string): string | null {
  const size = [variant.packSize?.trim(), variant.packUnit?.trim()].filter(Boolean).join(' ');
  if (size) return size;
  return variant.name.trim() && variant.name.trim() !== name ? variant.name.trim() : null;
}

/** Variant label for a medicine: strength then pack, else the variant's own name. */
function medicinePack(variant: { name: string; strength: string | null; packSize: string | null; packUnit: string | null }): string | null {
  const bits = [variant.strength?.trim(), [variant.packSize?.trim(), variant.packUnit?.trim()].filter(Boolean).join(' ')].filter(Boolean);
  if (bits.length) return bits.join(' · ');
  return variant.name.trim() || null;
}

/** Covers at most one query per catalogue: the ids we already have, so the detail page can reuse them. */
export async function ratingMap(kind: ShopKind, catalogIds: string[]): Promise<Map<string, { average: number; count: number }>> {
  if (!catalogIds.length) return new Map();
  const rows = await prisma().shopReview.groupBy({
    by: ['catalogId'],
    where: { kind, catalogId: { in: catalogIds }, isHidden: false },
    _avg: { rating: true },
    _count: { _all: true },
  });
  return new Map(
    rows.map((r) => [r.catalogId, { average: Math.round((r._avg.rating ?? 0) * 10) / 10, count: r._count._all }]),
  );
}

// ---------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------

const departmentCache = new Map<string, { at: number; value: Department[] }>();
const DEPT_TTL_MS = 60_000;

/** Products per department (and sub), one row per product, with the per-product override respected. */
async function productCounts(animal?: AnimalKey): Promise<{ byDept: Map<string, number>; bySub: Map<string, number> }> {
  const animalClause = animal
    ? Prisma.sql`AND (${animalSql(Prisma.sql`p."nameEn"`, animal)} OR ${animalSql(Prisma.sql`COALESCE(p."nameBn", '')`, animal)} OR ${animalSql(Prisma.sql`COALESCE(c."code", '')`, animal)})`
    : Prisma.empty;
  const rows = await prisma().$queryRaw<Array<{ dept: string; sub: string | null; n: number }>>`
    SELECT COALESCE(pm."departmentKey", cm."departmentKey", 'other') AS dept,
           COALESCE(pm."subDepartmentKey", cm."subDepartmentKey") AS sub,
           COUNT(*)::int AS n
    FROM "CatalogProduct" p
    LEFT JOIN "ShopProductMap" pm ON pm."productId" = p.id
    LEFT JOIN "ShopCategoryMap" cm ON cm."categoryId" = p."categoryId"
    LEFT JOIN "CatalogProductCategory" c ON c.id = p."categoryId"
    WHERE p."isActive" = true AND p."archivedAt" IS NULL
      ${animalClause}
    GROUP BY 1, 2`;
  const byDept = new Map<string, number>();
  const bySub = new Map<string, number>();
  for (const row of rows) {
    byDept.set(row.dept, (byDept.get(row.dept) ?? 0) + row.n);
    if (row.sub) bySub.set(row.sub, (bySub.get(row.sub) ?? 0) + row.n);
  }
  return { byDept, bySub };
}

/** The animal clause for a medicine, shared by the counts and the listing so they cannot disagree. */
function medicineAnimalCondition(animal: AnimalKey): Prisma.Sql {
  const sources = Object.entries(SOURCE_ANIMALS)
    .filter(([, keys]) => keys.includes(animal))
    .map(([src]) => src);
  const words = ANIMAL_WORDS[animal as Exclude<AnimalKey, 'other'>];
  const sourceClause = sources.length ? Prisma.sql`m."animalTypes" && ${sources}::text[]` : Prisma.empty;
  if (!words) return sources.length ? Prisma.sql`NOT (${sourceClause})` : Prisma.empty;
  const pattern = `\\m(${words.join('|')})\\M`;
  const wordClause = Prisma.sql`(m."brandName" ~* ${pattern} OR m."displayName" ~* ${pattern} OR COALESCE(m."categoryCode", '') ~* ${pattern})`;
  return sources.length ? Prisma.sql`(${sourceClause} OR ${wordClause})` : wordClause;
}

/** Visible medicines per department, computed from the same rule the detail page uses. */
async function medicineCounts(animal?: AnimalKey): Promise<Map<string, Map<string, number>>> {
  const animalClause = animal ? Prisma.sql`AND ${medicineAnimalCondition(animal)}` : Prisma.empty;
  const rows = await prisma().$queryRaw<Array<{ categorycode: string | null; producttype: string | null; n: number }>>`
    SELECT m."categoryCode" AS categorycode, m."productType" AS producttype, COUNT(*)::int AS n
    FROM "CatalogMedicine" m
    WHERE m."isActive" = true AND m."reviewStatus" = 'ACTIVE'
      ${animalClause}
    GROUP BY 1, 2`;
  const out = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const { department, sub } = medicineDepartment(row.categorycode, row.producttype);
    const deptMap = out.get(department) ?? new Map<string, number>();
    deptMap.set(sub ?? '', (deptMap.get(sub ?? '') ?? 0) + row.n);
    out.set(department, deptMap);
  }
  return out;
}

/**
 * All active departments with live counts, including the ones with nothing in them — the app shows
 * every tile and an empty department opens its own page with "শিগগির আসছে".
 */
export async function listDepartments(animal?: AnimalKey): Promise<Department[]> {
  const cacheKey = animal ?? 'all';
  const cached = departmentCache.get(cacheKey);
  if (cached && Date.now() - cached.at < DEPT_TTL_MS) return cached.value;

  const [departments, product, medCounts] = await Promise.all([
    prisma().shopDepartment.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
      include: { subs: { orderBy: { sortOrder: 'asc' } } },
    }),
    productCounts(animal),
    medicineCounts(animal),
  ]);

  const value: Department[] = departments.map((department) => {
    const meds = medCounts.get(department.key);
    const medTotal = meds ? [...meds.values()].reduce((a, b) => a + b, 0) : 0;
    const subs = department.subs.map((sub) => ({
      key: sub.key,
      nameBn: sub.nameBn,
      nameEn: sub.nameEn,
      count: (product.bySub.get(sub.key) ?? 0) + (meds?.get(sub.key) ?? 0),
    }));
    return {
      key: department.key,
      nameBn: department.nameBn,
      nameEn: department.nameEn,
      drawing: department.drawing,
      count: (product.byDept.get(department.key) ?? 0) + medTotal,
      subs,
    };
  });

  departmentCache.set(cacheKey, { at: Date.now(), value });
  return value;
}

export async function getDepartment(key: string): Promise<Department> {
  const all = await listDepartments();
  const found = all.find((d) => d.key === key);
  if (!found) throw new ShopError(404, 'DEPARTMENT_NOT_FOUND', 'বিভাগটি পাওয়া যায়নি।');
  return found;
}

// ---------------------------------------------------------------------------
// Listings (A4, A5, A7): one SQL query over both catalogues
// ---------------------------------------------------------------------------

export type ListQuery = {
  department?: string | undefined;
  sub?: string | undefined;
  q?: string | undefined;
  animal?: string | undefined;
  brand?: string | undefined;
  minPrice?: number | undefined;
  maxPrice?: number | undefined;
  inStockOnly?: boolean | undefined;
  sort?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
};

const MAX_LIMIT = 40;

function pageArgs(query: ListQuery): { skip: number; take: number; page: number } {
  const page = Math.max(1, Math.floor(query.page ?? 1));
  const take = Math.min(MAX_LIMIT, Math.max(1, Math.floor(query.limit ?? 20)));
  return { skip: (page - 1) * take, take, page };
}

type ListRow = {
  kind: ShopKind;
  catalog_id: string;
  variant_id: string | null;
  name: string;
  brand: string | null;
  variant_name: string;
  pack_size: string | null;
  pack_unit: string | null;
  strength: string | null;
  price: string | number | null;
  variant_count: number;
  from_price: boolean;
  stock_state: string | null;
  avail_rank: number;
  needs_rx: boolean;
  total: number;
};

/** The category codes whose medicine department is the requested one, so the SQL filters by code. */
const medicineCodesCache = new Map<string, { at: number; codes: string[] }>();

async function medicineCodesFor(department: string, sub: string | undefined): Promise<string[]> {
  const cacheKey = `${department}|${sub ?? ''}`;
  const cached = medicineCodesCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 60_000) return cached.codes;
  const rows = await prisma().catalogMedicine.groupBy({ by: ['categoryCode', 'productType'] });
  const codes = new Set<string>();
  for (const row of rows) {
    const mapped = medicineDepartment(row.categoryCode, row.productType);
    if (mapped.department !== department) continue;
    if (sub && mapped.sub !== sub) continue;
    if (row.categoryCode) codes.add(row.categoryCode);
  }
  const list = [...codes];
  medicineCodesCache.set(cacheKey, { at: Date.now(), codes: list });
  return list;
}

/** Product conditions for one catalogue. Parameterised, never string-concatenated. */
function productConditions(query: ListQuery, animal: AnimalKey | undefined): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (query.department) {
    parts.push(Prisma.sql`COALESCE(pm."departmentKey", cm."departmentKey", 'other') = ${query.department}`);
    if (query.sub) parts.push(Prisma.sql`COALESCE(pm."subDepartmentKey", cm."subDepartmentKey") = ${query.sub}`);
  }
  if (query.q) {
    const like = `%${query.q}%`;
    parts.push(Prisma.sql`(p."nameEn" ILIKE ${like} OR COALESCE(p."nameBn", '') ILIKE ${like} OR COALESCE(p.brand, '') ILIKE ${like})`);
  }
  if (query.brand) parts.push(Prisma.sql`p.brand = ${query.brand}`);
  if (query.minPrice !== undefined) parts.push(Prisma.sql`v."sellPriceBdt" IS NOT NULL AND v."sellPriceBdt" >= ${query.minPrice}`);
  if (query.maxPrice !== undefined) parts.push(Prisma.sql`v."sellPriceBdt" IS NOT NULL AND v."sellPriceBdt" <= ${query.maxPrice}`);
  if (query.inStockOnly) parts.push(Prisma.sql`v."sellPriceBdt" IS NOT NULL AND s.state IN ('IN_STOCK', 'LIMITED')`);
  if (animal) {
    parts.push(
      Prisma.sql`(${animalSql(Prisma.sql`p."nameEn"`, animal)} OR ${animalSql(Prisma.sql`COALESCE(p."nameBn", '')`, animal)} OR ${animalSql(Prisma.sql`COALESCE(c."code", '')`, animal)})`,
    );
  }
  return parts.length ? Prisma.sql`AND ${Prisma.join(parts, ' AND ')}` : Prisma.empty;
}

function orderBy(sort: string | undefined): Prisma.Sql {
  if (sort === 'price_asc') return Prisma.sql`ORDER BY (price IS NULL), price ASC, avail_rank ASC, has_photo DESC, name ASC, catalog_id ASC`;
  if (sort === 'price_desc') return Prisma.sql`ORDER BY (price IS NULL), price DESC, avail_rank ASC, has_photo DESC, name ASC, catalog_id ASC`;
  if (sort === 'newest') return Prisma.sql`ORDER BY avail_rank ASC, has_photo DESC, created_at DESC, catalog_id ASC`;
  return Prisma.sql`ORDER BY avail_rank ASC, has_photo DESC, name ASC, catalog_id ASC`;
}

/** Medicine conditions. A department filter is turned into the category codes that map to it. */
async function medicineWhere(query: ListQuery, animal: AnimalKey | undefined): Promise<Prisma.Sql> {
  const parts: Prisma.Sql[] = [];
  if (query.department) {
    const codes = await medicineCodesFor(query.department, query.sub);
    if (!codes.length) return Prisma.sql`AND FALSE`;
    parts.push(Prisma.sql`m."categoryCode" = ANY(${codes}::text[])`);
  }
  if (query.q) {
    const like = `%${query.q}%`;
    parts.push(
      Prisma.sql`(m."brandName" ILIKE ${like} OR m."displayName" ILIKE ${like} OR COALESCE(m."manufacturer", '') ILIKE ${like})`,
    );
  }
  if (query.brand) parts.push(Prisma.sql`COALESCE(co.name, m.manufacturer) = ${query.brand}`);
  if (query.minPrice !== undefined) parts.push(Prisma.sql`v."priceSellBdt" IS NOT NULL AND v."priceSellBdt" >= ${query.minPrice}`);
  if (query.maxPrice !== undefined) parts.push(Prisma.sql`v."priceSellBdt" IS NOT NULL AND v."priceSellBdt" <= ${query.maxPrice}`);
  if (query.inStockOnly) parts.push(Prisma.sql`v."priceSellBdt" IS NOT NULL AND s.state IN ('IN_STOCK', 'LIMITED')`);
  if (animal) {
    const condition = medicineAnimalCondition(animal);
    parts.push(condition);
  }
  return parts.length ? Prisma.sql`AND ${Prisma.join(parts, ' AND ')}` : Prisma.empty;
}

/**
 * One page across both catalogues. One row per product: the cheapest priced variant is the default
 * (or the first variant when nothing is priced, so the page still opens).
 */
export async function listProducts(query: ListQuery): Promise<{
  items: ShopListItem[];
  total: number;
  page: number;
  hasMore: boolean;
  animals: Array<{ key: AnimalKey; count: number }>;
  brands: string[];
  priceRange: { min: number; max: number } | null;
}> {
  const started = Date.now();
  const { skip, take, page } = pageArgs(query);
  const animal = animalFilter(query.animal);
  const medWhere = await medicineWhere(query, animal);
  const listSql = Prisma.sql`
    WITH pv AS (
      SELECT DISTINCT ON (v."productId") v.id, v."productId", v.name, v."packSize", v."packUnit", v."sellPriceBdt"
      FROM "CatalogProductVariant" v
      WHERE v."isActive" = true
      ORDER BY v."productId", (v."sellPriceBdt" IS NULL) ASC, v."sellPriceBdt" ASC, v.name ASC
    ),
    pa AS (
      SELECT v."productId", COUNT(*)::int AS variant_count,
        MIN(v."sellPriceBdt") AS min_price, MAX(v."sellPriceBdt") AS max_price
      FROM "CatalogProductVariant" v WHERE v."isActive" = true GROUP BY v."productId"
    ),
    mv AS (
      SELECT DISTINCT ON (v."medicineId") v.id, v."medicineId", v.name, v.strength, v."packSize", v."packUnit", v."priceSellBdt", v.images
      FROM "CatalogMedicineVariant" v
      ORDER BY v."medicineId", (v."priceSellBdt" IS NULL) ASC, v."priceSellBdt" ASC, v.name ASC
    ),
    ma AS (
      SELECT v."medicineId", COUNT(*)::int AS variant_count,
        MIN(v."priceSellBdt") AS min_price, MAX(v."priceSellBdt") AS max_price
      FROM "CatalogMedicineVariant" v GROUP BY v."medicineId"
    ),
    prods AS (
      SELECT
        'PRODUCT'::text AS kind,
        p.id AS catalog_id,
        v.id AS variant_id,
        COALESCE(NULLIF(btrim(p."nameBn"), ''), p."nameEn") AS name,
        p.brand AS brand,
        COALESCE(v.name, '') AS variant_name,
        v."packSize" AS pack_size,
        v."packUnit" AS pack_unit,
        NULL::text AS strength,
        v."sellPriceBdt" AS price,
        COALESCE(a.variant_count, 0) AS variant_count,
        (a.min_price IS NOT NULL AND a.min_price <> a.max_price) AS from_price,
        s.state AS stock_state,
        (EXISTS (
          SELECT 1 FROM "CatalogProductImage" i
          WHERE i."productId" = p.id
            AND (i."publicUrl" LIKE 'https://%' OR i."publicUrl" LIKE '/api/mobile/uploads/%' OR i."sourceUrl" LIKE 'https://%')
        )) AS has_photo,
        CASE WHEN v."sellPriceBdt" IS NULL THEN 2 WHEN s.state IN ('IN_STOCK', 'LIMITED') THEN 0 ELSE 1 END AS avail_rank,
        false AS needs_rx,
        p."createdAt" AS created_at
      FROM "CatalogProduct" p
      LEFT JOIN pv v ON v."productId" = p.id
      LEFT JOIN pa a ON a."productId" = p.id
      LEFT JOIN "ShopProductMap" pm ON pm."productId" = p.id
      LEFT JOIN "ShopCategoryMap" cm ON cm."categoryId" = p."categoryId"
      LEFT JOIN "CatalogProductCategory" c ON c.id = p."categoryId"
      LEFT JOIN "ShopVariantStock" s ON s.kind = 'PRODUCT' AND s."variantId" = v.id
      WHERE p."isActive" = true AND p."archivedAt" IS NULL
      ${productConditions(query, animal)}
    ),
    meds AS (
      SELECT
        'MEDICINE'::text AS kind,
        m.id AS catalog_id,
        v.id AS variant_id,
        m."brandName" AS name,
        COALESCE(co.name, m.manufacturer) AS brand,
        COALESCE(v.name, '') AS variant_name,
        v."packSize" AS pack_size,
        v."packUnit" AS pack_unit,
        v.strength AS strength,
        v."priceSellBdt" AS price,
        COALESCE(a.variant_count, 0) AS variant_count,
        (a.min_price IS NOT NULL AND a.min_price <> a.max_price) AS from_price,
        s.state AS stock_state,
        (jsonb_array_length(COALESCE(v.images, '[]'::jsonb)) > 0) AS has_photo,
        CASE WHEN v."priceSellBdt" IS NULL THEN 2 WHEN s.state IN ('IN_STOCK', 'LIMITED') THEN 0 ELSE 1 END AS avail_rank,
        COALESCE(m."prescriptionRequired", g."prescriptionRequired", m."productType" IS DISTINCT FROM 'SUPPLEMENT') AS needs_rx,
        m."createdAt" AS created_at
      FROM "CatalogMedicine" m
      LEFT JOIN mv v ON v."medicineId" = m.id
      LEFT JOIN ma a ON a."medicineId" = m.id
      LEFT JOIN "CatalogMedicineCompany" co ON co.id = m."companyId"
      LEFT JOIN "CatalogMedicineGeneric" g ON g.id = m."genericId"
      LEFT JOIN "ShopVariantStock" s ON s.kind = 'MEDICINE' AND s."variantId" = v.id
      WHERE m."isActive" = true AND m."reviewStatus" = 'ACTIVE'
      ${medWhere}
    ),
    all_rows AS (
      SELECT * FROM prods
      UNION ALL
      SELECT * FROM meds
    )
    SELECT *, CAST(COUNT(*) OVER () AS int) AS total
    FROM all_rows
    ${orderBy(query.sort)}
    LIMIT ${take} OFFSET ${skip}`;

  if (process.env['SHOP_LIST_DEBUG']) console.log(`[shop.list.sql] ${listSql.sql.replace(/\s+/g, ' ')}`);
  const rows = await prisma().$queryRaw<ListRow[]>(listSql);
  if (!rows.length && skip > 0) {
    const head = await listProducts({ ...query, page: 1, limit: 1 });
    return { items: [], total: head.total, page, hasMore: false, animals: [], brands: [], priceRange: null };
  }
  const total = rows.length ? Number(rows[0]!.total) : 0;
  const photos = await photosForPage(rows);
  const items: Array<ShopListItem & { animals: AnimalKey[] }> = rows.map((row) => {
    const price = num(row.price);
    const stock = (row.stock_state ?? 'UNKNOWN') as StockState;
    const name = row.name;
    const pack =
      row.kind === 'PRODUCT'
        ? productPack({ name: row.variant_name, packSize: row.pack_size, packUnit: row.pack_unit }, name)
        : medicinePack({ name: row.variant_name, strength: row.strength, packSize: row.pack_size, packUnit: row.pack_unit });
    const animals =
      row.kind === 'PRODUCT' ? animalsOfProduct(null, `${name} ${row.brand ?? ''}`) : animalsFromText(`${name} ${row.brand ?? ''}`);
    return {
      kind: row.kind,
      id: row.catalog_id,
      variantId: row.variant_id ?? '',
      name,
      brand: row.brand,
      pack,
      priceBdt: price,
      priceFromBdt: price !== null && row.from_price ? price : null,
      variantCount: Number(row.variant_count),
      availability: availabilityOf(price, stock),
      photo: photos.get(`${row.kind}:${row.catalog_id}`) ?? null,
      stock,
      needsPrescription: Boolean(row.needs_rx),
      rating: null,
      animals,
    };
  });

  const [productRatings, medicineRatings] = await Promise.all([
    ratingMap('PRODUCT', [...new Set(items.filter((i) => i.kind === 'PRODUCT').map((i) => i.id))]),
    ratingMap('MEDICINE', [...new Set(items.filter((i) => i.kind === 'MEDICINE').map((i) => i.id))]),
  ]);
  const withRatings = items.map((item) => ({
    ...item,
    rating: (item.kind === 'PRODUCT' ? productRatings.get(item.id) : medicineRatings.get(item.id)) ?? null,
  }));

  const facets = buildFacets(withRatings);
  const elapsed = Date.now() - started;
  if (process.env['SHOP_LIST_DEBUG']) console.log(`[shop.list] ${elapsed} ms rows=${rows.length} total=${total}`);

  return {
    items: withRatings.map(({ animals: _animals, ...item }) => item),
    total,
    page,
    hasMore: skip + rows.length < total,
    ...facets,
  };
}

/**
 * Photos for the rows on this page only, in two queries. The cover photo of a product and the first
 * image of a medicine variant were two correlated scans per row before; on 25,000 rows that was most
 * of the page time.
 */
async function photosForPage(rows: ListRow[]): Promise<Map<string, string>> {
  const productIds = [...new Set(rows.filter((r) => r.kind === 'PRODUCT').map((r) => r.catalog_id))];
  const variantIds = [...new Set(rows.filter((r) => r.kind === 'MEDICINE' && r.variant_id).map((r) => r.variant_id as string))];
  const [images, variants] = await Promise.all([
    productIds.length
      ? prisma().catalogProductImage.findMany({
          where: { productId: { in: productIds } },
          orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }],
          select: { productId: true, publicUrl: true, sourceUrl: true },
        })
      : Promise.resolve([]),
    variantIds.length
      ? prisma().catalogMedicineVariant.findMany({
          where: { id: { in: variantIds } },
          select: { medicineId: true, images: true },
        })
      : Promise.resolve([]),
  ]);
  const out = new Map<string, string>();
  for (const id of productIds) {
    const forProduct = images.filter((i) => i.productId === id);
    const url = pickImageUrl(forProduct, 1)[0];
    if (url) out.set(`PRODUCT:${id}`, url);
  }
  for (const variant of variants) {
    const url = medicineImageUrls(variant.images, 1)[0];
    if (url) out.set(`MEDICINE:${variant.medicineId}`, url);
  }
  return out;
}

/** Facet values come from the rows in hand, so the filter sheet never offers a value with no product behind it. */
function buildFacets(items: Array<ShopListItem & { animals: AnimalKey[] }>): {
  animals: Array<{ key: AnimalKey; count: number }>;
  brands: string[];
  priceRange: { min: number; max: number } | null;
} {
  const brands = [...new Set(items.map((i) => i.brand).filter((b): b is string => Boolean(b)))].sort();
  const prices = items.map((i) => i.priceBdt).filter((p): p is number => p !== null);
  if (!items.length) return { animals: [], brands, priceRange: null };
  const counts = new Map<AnimalKey, number>();
  for (const item of items) {
    for (const key of new Set(item.animals)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    animals: ANIMAL_KEYS.filter((k) => (counts.get(k) ?? 0) > 0).map((k) => ({ key: k, count: counts.get(k) ?? 0 })),
    brands,
    priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
  };
}

/** S04: departments whose name matches, then products. Both halves fail independently at the call site. */
export async function searchDepartments(q: string): Promise<Array<{ key: string; nameBn: string; nameEn: string; drawing: string; subNameBn: string | null }>> {
  const needle = q.trim();
  if (needle.length < 2) return [];
  const all = await listDepartments();
  const out: Array<{ key: string; nameBn: string; nameEn: string; drawing: string; subNameBn: string | null }> = [];
  for (const department of all) {
    if (department.nameBn.includes(needle) || department.nameEn.toLowerCase().includes(needle.toLowerCase())) {
      out.push({ key: department.key, nameBn: department.nameBn, nameEn: department.nameEn, drawing: department.drawing, subNameBn: null });
      continue;
    }
    const sub = department.subs.find(
      (s) => s.nameBn.includes(needle) || s.nameEn.toLowerCase().includes(needle.toLowerCase()),
    );
    if (sub) {
      out.push({ key: department.key, nameBn: department.nameBn, nameEn: department.nameEn, drawing: department.drawing, subNameBn: sub.nameBn });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// One product
// ---------------------------------------------------------------------------

export type VariantView = {
  id: string;
  name: string;
  pack: string | null;
  priceBdt: number | null;
  stock: StockState;
  available: boolean;
  availability: Availability;
};

export type ProductDetail = {
  kind: ShopKind;
  id: string;
  name: string;
  brand: string | null;
  photos: string[];
  description: string | null;
  department: { key: string; nameBn: string; nameEn: string } | null;
  variants: VariantView[];
  needsPrescription: boolean;
  facts: Array<{ labelBn: string; labelEn: string; value: string }>;
  comparison: {
    variantId: string;
    rows: Array<{ siteName: string; priceBdt: number; lastSeenAt: string; differenceBdt: number }>;
    oursIsCheapest: boolean;
  } | null;
  delivery: { feeBdt: number | null; freeOverBdt: number | null };
  reviews: { average: number; count: number; distribution: Record<'1' | '2' | '3' | '4' | '5', number> };
  questions: Array<{ id: string; question: string; answer: string | null; askedAt: string }>;
  related: ShopListItem[];
};

async function productDetail(id: string, wantedVariantId?: string): Promise<ProductDetail> {
  const row = await prisma().catalogProduct.findFirst({
    where: { id, isActive: true, archivedAt: null },
    select: {
      id: true,
      nameBn: true,
      nameEn: true,
      brand: true,
      manufacturer: true,
      shortDescription: true,
      longDescription: true,
      description: true,
      uses: true,
      ingredients: true,
      instructions: true,
      warnings: true,
      contentVerifiedAt: true,
      categoryId: true,
      images: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], select: { publicUrl: true, sourceUrl: true, variantId: true } },
      variants: {
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, packSize: true, packUnit: true, strength: true, sellPriceBdt: true },
      },
    },
  });
  if (!row) throw new ShopError(404, 'PRODUCT_NOT_FOUND', 'পণ্যটি পাওয়া যায়নি।');

  const name = productName(row);
  const stock = await stockFor('PRODUCT', row.variants.map((v) => v.id));
  const variants: VariantView[] = row.variants.map((variant) => {
    const state = stock.get(variant.id) ?? 'UNKNOWN';
    const priceBdt = num(variant.sellPriceBdt);
    return {
      id: variant.id,
      name: variant.name,
      pack: productPack(variant, name),
      priceBdt,
      stock: state,
      available: isPurchasable(state),
      availability: availabilityOf(priceBdt, state),
    };
  });

  const primary = primaryOf(variants, wantedVariantId);
  const [departmentRow, comparisons, reviews, questions, related, settings] = await Promise.all([
    row.categoryId
      ? prisma().shopCategoryMap.findUnique({ where: { categoryId: row.categoryId }, select: { departmentKey: true } })
      : Promise.resolve(null),
    primary ? compareRows('PRODUCT', [primary.id], primary.priceBdt) : Promise.resolve(null),
    reviewSummary('PRODUCT', row.id),
    prisma().shopQuestion.findMany({
      where: { kind: 'PRODUCT', catalogId: row.id, isHidden: false },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, question: true, answer: true, createdAt: true },
    }),
    relatedProducts('PRODUCT', row.id, row.categoryId),
    readShopSettings(),
  ]);

  const override = await prisma().shopProductMap.findUnique({ where: { productId: row.id }, select: { departmentKey: true } });
  const departmentKey = override?.departmentKey ?? departmentRow?.departmentKey ?? 'other';
  const department = (await listDepartments()).find((d) => d.key === departmentKey) ?? null;

  // B5: a non-clinical row may show the cleaned source text. Behind `showSourceDescriptions`.
  const clinical = departmentKey === 'medicine' || departmentKey === 'vitamin-mineral';
  const rawDescription = row.longDescription ?? row.shortDescription ?? row.description ?? null;
  const description = clinical
    ? row.contentVerifiedAt
      ? cleanSourceText(rawDescription)
      : null
    : settings.showSourceDescriptions
      ? cleanSourceText(rawDescription)
      : null;

  const facts = productFacts(row, name, primary?.pack ?? null, department?.nameBn ?? null);

  return {
    kind: 'PRODUCT',
    id: row.id,
    name,
    brand: row.brand,
    photos: pickImageUrl(row.images, 8),
    description,
    department: department ? { key: department.key, nameBn: department.nameBn, nameEn: department.nameEn } : null,
    variants,
    needsPrescription: false,
    facts,
    comparison: comparisons,
    delivery: { feeBdt: settings.deliveryFeeBdt, freeOverBdt: settings.freeDeliveryMinBdt },
    reviews,
    questions: questions.map((q) => ({ id: q.id, question: q.question, answer: q.answer, askedAt: q.createdAt.toISOString() })),
    related,
  };
}

/** Everything useful the catalogue holds for a product, as label/value pairs the app can list. */
function productFacts(
  row: {
    brand: string | null;
    manufacturer: string | null;
    uses: string | null;
    ingredients: string | null;
    instructions: string | null;
    warnings: string | null;
  },
  name: string,
  pack: string | null,
  departmentBn: string | null,
): Array<{ labelBn: string; labelEn: string; value: string }> {
  const facts: Array<{ labelBn: string; labelEn: string; value: string }> = [];
  const push = (labelBn: string, labelEn: string, value: string | null | undefined) => {
    const text = (value ?? '').trim();
    if (text) facts.push({ labelBn, labelEn, value: text });
  };
  push('ব্র্যান্ড', 'Brand', row.brand);
  push('প্রস্তুতকারক', 'Manufacturer', row.manufacturer);
  push('বিভাগ', 'Department', departmentBn);
  push('প্যাক', 'Pack', pack);
  // B5: the source text the import holds, cleaned, so the page is not empty.
  push('উপাদান', 'Ingredients', cleanSourceText(row.ingredients, 1200));
  push('ব্যবহারের নিয়ম', 'How to use', cleanSourceText(row.instructions, 2000));
  push('সতর্কতা', 'Warnings', cleanSourceText(row.warnings, 1500));
  return facts;
}

async function medicineDetail(id: string, wantedVariantId?: string): Promise<ProductDetail> {
  const row = await prisma().catalogMedicine.findFirst({
    where: { id, isActive: true, reviewStatus: 'ACTIVE' },
    select: {
      id: true,
      brandName: true,
      displayName: true,
      manufacturer: true,
      dosageForm: true,
      categoryCode: true,
      productType: true,
      prescriptionRequired: true,
      withdrawalMilkDays: true,
      withdrawalMeatDays: true,
      sourceGroup: true,
      animalTypes: true,
      speciesHint: true,
      generic: { select: { name: true, prescriptionRequired: true } },
      company: { select: { name: true } },
      variants: {
        orderBy: { name: 'asc' },
        select: { id: true, name: true, strength: true, packSize: true, packUnit: true, priceSellBdt: true, images: true },
      },
    },
  });
  if (!row) throw new ShopError(404, 'PRODUCT_NOT_FOUND', 'ওষুধটি পাওয়া যায়নি।');

  const stock = await stockFor('MEDICINE', row.variants.map((v) => v.id));
  const variants: VariantView[] = row.variants.map((variant) => {
    const state = stock.get(variant.id) ?? 'UNKNOWN';
    const priceBdt = num(variant.priceSellBdt);
    return {
      id: variant.id,
      name: variant.name,
      pack: medicinePack(variant),
      priceBdt,
      stock: state,
      available: isPurchasable(state),
      availability: availabilityOf(priceBdt, state),
    };
  });

  const { department } = medicineDepartment(row.categoryCode, row.productType);
  const primary = primaryOf(variants, wantedVariantId);
  const [comparisons, reviews, questions, settings, allDepartments] = await Promise.all([
    primary ? compareRows('MEDICINE', [primary.id], primary.priceBdt) : Promise.resolve(null),
    reviewSummary('MEDICINE', row.id),
    prisma().shopQuestion.findMany({
      where: { kind: 'MEDICINE', catalogId: row.id, isHidden: false },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, question: true, answer: true, createdAt: true },
    }),
    readShopSettings(),
    listDepartments(),
  ]);

  // Facts a customer may see: generic, company, form, group, animals, packs. Never dose, indication or
  // any `sourceClinical` text — that stays out of the customer app. Withdrawal days only when a doctor set them.
  const facts: Array<{ labelBn: string; labelEn: string; value: string }> = [];
  if (row.generic?.name) facts.push({ labelBn: 'জেনেরিক', labelEn: 'Generic', value: row.generic.name });
  const companyName = row.company?.name ?? row.manufacturer;
  if (companyName) facts.push({ labelBn: 'কোম্পানি', labelEn: 'Company', value: companyName });
  if (row.dosageForm) facts.push({ labelBn: 'রূপ', labelEn: 'Form', value: row.dosageForm });
  if (row.sourceGroup) facts.push({ labelBn: 'গ্রুপ', labelEn: 'Group', value: row.sourceGroup });
  const packs = [...new Set(variants.map((v) => v.pack).filter((p): p is string => Boolean(p)))];
  if (packs.length) facts.push({ labelBn: 'প্যাক', labelEn: 'Packs', value: packs.join(', ') });
  const animalNames = animalsOfMedicine(row.animalTypes, row.speciesHint, row.brandName);
  if (animalNames.length) {
    facts.push({ labelBn: 'প্রাণী', labelEn: 'Animals', value: animalNames.map((k) => ANIMAL_BN[k]).join(', ') });
  }
  if (row.withdrawalMilkDays !== null) {
    facts.push({ labelBn: 'দুধ ছাড়ার সময়', labelEn: 'Milk withdrawal', value: `${row.withdrawalMilkDays} দিন` });
  }
  if (row.withdrawalMeatDays !== null) {
    facts.push({ labelBn: 'মাংস ছাড়ার সময়', labelEn: 'Meat withdrawal', value: `${row.withdrawalMeatDays} দিন` });
  }

  const found = allDepartments.find((d) => d.key === department) ?? null;

  return {
    kind: 'MEDICINE',
    id: row.id,
    name: row.brandName,
    brand: companyName ?? null,
    photos: medicineImageUrls(row.variants.flatMap((v) => (Array.isArray(v.images) ? v.images : [])), 8),
    description: null,
    department: found ? { key: found.key, nameBn: found.nameBn, nameEn: found.nameEn } : null,
    variants,
    needsPrescription: prescriptionRequired(row),
    facts,
    comparison: comparisons,
    delivery: { feeBdt: settings.deliveryFeeBdt, freeOverBdt: settings.freeDeliveryMinBdt },
    reviews,
    questions: questions.map((q) => ({ id: q.id, question: q.question, answer: q.answer, askedAt: q.createdAt.toISOString() })),
    related: await relatedMedicines(row.id, department, row.productType),
  };
}

export const ANIMAL_BN: Record<AnimalKey, string> = {
  cattle: 'গরু',
  goat: 'ছাগল',
  chicken: 'মুরগি',
  duck: 'হাঁস',
  cat: 'বিড়াল',
  dog: 'কুকুর',
  rabbit: 'খরগোশ',
  other: 'অন্যান্য',
};

export const ANIMAL_EN: Record<AnimalKey, string> = {
  cattle: 'Cattle',
  goat: 'Goat',
  chicken: 'Chicken',
  duck: 'Duck',
  cat: 'Cat',
  dog: 'Dog',
  rabbit: 'Rabbit',
  other: 'Other',
};

export async function productById(kind: ShopKind, id: string, variantId?: string): Promise<ProductDetail> {
  return kind === 'MEDICINE' ? medicineDetail(id, variantId) : productDetail(id, variantId);
}

/**
 * The variant the comparison and the delivery figures are quoted for: the one the customer picked,
 * or the first one with our price. Only one variant is ever compared.
 */
function primaryOf(variants: VariantView[], wanted?: string): VariantView | null {
  if (!variants.length) return null;
  if (wanted) {
    const found = variants.find((variant) => variant.id === wanted);
    if (found) return found;
  }
  return variants.find((v) => v.priceBdt !== null) ?? variants[0]!;
}

/**
 * S08 comparison for one variant. Only rows for the same variant, with a price and a date inside the
 * freshness window, and only with the real site name. B6: a row more than 3x or less than a third of
 * our price is a broken source price (a decimal point lost on the way in) and is hidden — it is never
 * used for "cheapest" or "কম" texts. With no price of ours there is no comparison at all.
 */
async function compareRows(
  kind: ShopKind,
  variantIds: string[],
  ourPrice: number | null,
): Promise<ProductDetail['comparison']> {
  if (ourPrice === null || ourPrice <= 0) return null;
  const settings = await readShopSettings();
  const primary = variantIds[0];
  if (!primary) return null;

  const cutoff = new Date(Date.now() - settings.comparisonFreshnessDays * 86_400_000);
  // CatalogProductSource only exists for product variants; a medicine has no other-site rows of its own.
  const sources = await prisma().catalogProductSource.findMany({
    where: {
      variantId: { in: variantIds },
      isActive: true,
      priceBdt: { not: null },
      lastSeenAt: { gte: cutoff },
    },
    select: { siteName: true, priceBdt: true, lastSeenAt: true },
    orderBy: { priceBdt: 'asc' },
    take: 10,
  });
  const rows = sources
    .filter((s) => s.lastSeenAt !== null && s.siteName.trim() && s.priceBdt !== null)
    .map((s) => ({ siteName: s.siteName.trim(), priceBdt: Number(s.priceBdt), lastSeenAt: s.lastSeenAt as Date }))
    .filter((r) => Number.isFinite(r.priceBdt) && r.priceBdt > 0)
    .filter((r) => isBelievableComparison(ourPrice, r.priceBdt))
    .sort((a, b) => a.priceBdt - b.priceBdt);
  if (!rows.length) return null;

  return {
    variantId: primary,
    rows: rows.map((r) => ({
      siteName: settings.showOtherSiteNames ? r.siteName : 'অন্য একটি সাইট',
      priceBdt: r.priceBdt,
      lastSeenAt: r.lastSeenAt.toISOString(),
      differenceBdt: Math.round((r.priceBdt - ourPrice) * 100) / 100,
    })),
    oursIsCheapest: rows.every((r) => ourPrice <= r.priceBdt),
  };
}

async function reviewSummary(kind: ShopKind, catalogId: string): Promise<ProductDetail['reviews']> {
  const rows = await prisma().shopReview.groupBy({
    by: ['rating'],
    where: { kind, catalogId, isHidden: false },
    _count: { _all: true },
  });
  const distribution: Record<'1' | '2' | '3' | '4' | '5', number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  let total = 0;
  let sum = 0;
  for (const row of rows) {
    const bucket = String(row.rating) as '1' | '2' | '3' | '4' | '5';
    if (bucket in distribution) distribution[bucket] = row._count._all;
    total += row._count._all;
    sum += row.rating * row._count._all;
  }
  return { average: total ? Math.round((sum / total) * 10) / 10 : 0, count: total, distribution };
}

type RelatedRow = {
  id: string;
  variant_id: string;
  name: string;
  brand: string | null;
  variant_name: string;
  pack_size: string | null;
  pack_unit: string | null;
  strength: string | null;
  price: string | number | null;
  variant_count: number;
  from_price: boolean;
  stock_state: string | null;
  photo: string | null;
  avail_rank: number;
  needs_rx: boolean;
};

function relatedItem(kind: ShopKind, row: RelatedRow, ratings: Map<string, { average: number; count: number }>): ShopListItem {
  const price = num(row.price);
  const stock = (row.stock_state ?? 'UNKNOWN') as StockState;
  const pack =
    kind === 'PRODUCT'
      ? productPack({ name: row.variant_name, packSize: row.pack_size, packUnit: row.pack_unit }, row.name)
      : medicinePack({ name: row.variant_name, strength: row.strength, packSize: row.pack_size, packUnit: row.pack_unit });
  return {
    kind,
    id: row.id,
    variantId: row.variant_id,
    name: row.name,
    brand: row.brand,
    pack,
    priceBdt: price,
    priceFromBdt: price !== null && row.from_price ? price : null,
    variantCount: Number(row.variant_count),
    availability: availabilityOf(price, stock),
    photo: row.photo,
    stock,
    needsPrescription: Boolean(row.needs_rx),
    rating: ratings.get(row.id) ?? null,
  };
}

async function relatedProducts(kind: ShopKind, id: string, categoryId: string | null): Promise<ShopListItem[]> {
  if (!categoryId) return [];
  const rows = await prisma().$queryRaw<RelatedRow[]>`
    WITH pv AS (
      SELECT v.id, v."productId", v.name, v."packSize", v."packUnit", v."sellPriceBdt",
        ROW_NUMBER() OVER (PARTITION BY v."productId" ORDER BY (v."sellPriceBdt" IS NULL) ASC, v."sellPriceBdt" ASC, v.name ASC) AS rn,
        COUNT(*) OVER (PARTITION BY v."productId") AS variant_count,
        MIN(v."sellPriceBdt") OVER (PARTITION BY v."productId") AS min_price,
        MAX(v."sellPriceBdt") OVER (PARTITION BY v."productId") AS max_price
      FROM "CatalogProductVariant" v WHERE v."isActive" = true
    )
    SELECT p.id AS id, v.id AS variant_id,
      COALESCE(NULLIF(btrim(p."nameBn"), ''), p."nameEn") AS name, p.brand AS brand,
      v.name AS variant_name, v."packSize" AS pack_size, v."packUnit" AS pack_unit, NULL::text AS strength,
      v."sellPriceBdt" AS price, v.variant_count::int AS variant_count,
      (v.min_price IS NOT NULL AND v.min_price <> v.max_price) AS from_price,
      s.state AS stock_state, img.url AS photo,
      CASE WHEN v."sellPriceBdt" IS NULL THEN 2 WHEN s.state IN ('IN_STOCK', 'LIMITED') THEN 0 ELSE 1 END AS avail_rank,
      false AS needs_rx
    FROM pv v
    JOIN "CatalogProduct" p ON p.id = v."productId"
    LEFT JOIN "ShopVariantStock" s ON s.kind = 'PRODUCT' AND s."variantId" = v.id
    LEFT JOIN LATERAL (
      SELECT COALESCE(NULLIF(i."publicUrl", ''), i."sourceUrl") AS url
      FROM "CatalogProductImage" i
      WHERE i."productId" = p.id
        AND (i."publicUrl" LIKE 'https://%' OR i."publicUrl" LIKE '/api/mobile/uploads/%' OR i."sourceUrl" LIKE 'https://%')
      ORDER BY i."isCover" DESC, i."sortOrder" ASC LIMIT 1
    ) img ON true
    WHERE v.rn = 1 AND p."isActive" = true AND p."archivedAt" IS NULL AND p."categoryId" = ${categoryId} AND p.id <> ${id}
    ORDER BY avail_rank ASC, (img.url IS NOT NULL) DESC, name ASC, p.id ASC
    LIMIT 6`;
  const ratings = await ratingMap('PRODUCT', [...new Set(rows.map((r) => r.id))]);
  return rows.map((row) => relatedItem(kind, row, ratings));
}

async function relatedMedicines(id: string, department: string, productType: string | null): Promise<ShopListItem[]> {
  const productTypes = productType
    ? [productType]
    : department === 'vitamin-mineral'
      ? ['SUPPLEMENT']
      : ['MEDICINE', 'SUPPLEMENT'];
  const rows = await prisma().$queryRaw<RelatedRow[]>`
    WITH mv AS (
      SELECT v.id, v."medicineId", v.name, v.strength, v."packSize", v."packUnit", v."priceSellBdt", v.images,
        ROW_NUMBER() OVER (PARTITION BY v."medicineId" ORDER BY (v."priceSellBdt" IS NULL) ASC, v."priceSellBdt" ASC, v.name ASC) AS rn,
        COUNT(*) OVER (PARTITION BY v."medicineId") AS variant_count,
        MIN(v."priceSellBdt") OVER (PARTITION BY v."medicineId") AS min_price,
        MAX(v."priceSellBdt") OVER (PARTITION BY v."medicineId") AS max_price
      FROM "CatalogMedicineVariant" v
    )
    SELECT m.id AS id, v.id AS variant_id, m."brandName" AS name,
      COALESCE(co.name, m.manufacturer) AS brand,
      v.name AS variant_name, v."packSize" AS pack_size, v."packUnit" AS pack_unit, v.strength AS strength,
      v."priceSellBdt" AS price, v.variant_count::int AS variant_count,
      (v.min_price IS NOT NULL AND v.min_price <> v.max_price) AS from_price,
      s.state AS stock_state, img.url AS photo,
      CASE WHEN v."priceSellBdt" IS NULL THEN 2 WHEN s.state IN ('IN_STOCK', 'LIMITED') THEN 0 ELSE 1 END AS avail_rank,
      COALESCE(m."prescriptionRequired", g."prescriptionRequired", m."productType" IS DISTINCT FROM 'SUPPLEMENT') AS needs_rx
    FROM mv v
    JOIN "CatalogMedicine" m ON m.id = v."medicineId"
    LEFT JOIN "CatalogMedicineCompany" co ON co.id = m."companyId"
    LEFT JOIN "CatalogMedicineGeneric" g ON g.id = m."genericId"
    LEFT JOIN "ShopVariantStock" s ON s.kind = 'MEDICINE' AND s."variantId" = v.id
    LEFT JOIN LATERAL (
      SELECT e->>'url' AS url
      FROM jsonb_array_elements(COALESCE(v.images, '[]'::jsonb)) e
      WHERE (e->>'url') LIKE 'https://%'
      ORDER BY (COALESCE(e->>'is_cover', e->>'isCover', '') IN ('true')) DESC, COALESCE((e->>'sort')::int, 0) ASC
      LIMIT 1
    ) img ON true
    WHERE v.rn = 1 AND m."isActive" = true AND m."reviewStatus" = 'ACTIVE' AND m.id <> ${id}
      AND (m."productType" = ANY(${productTypes}::text[]) OR (m."productType" IS NULL AND ${department !== 'vitamin-mineral'}))
    ORDER BY avail_rank ASC, (img.url IS NOT NULL) DESC, name ASC, m.id ASC
    LIMIT 6`;
  const ratings = await ratingMap('MEDICINE', [...new Set(rows.map((r) => r.id))]);
  return rows.map((row) => relatedItem('MEDICINE', row, ratings));
}

/** S09: newest first, photos kept as given, never a hidden review. */
export async function listReviews(kind: ShopKind, catalogId: string, page: number, limit: number) {
  const take = Math.min(30, Math.max(1, limit));
  const skip = (Math.max(1, page) - 1) * take;
  const [total, rows] = await Promise.all([
    prisma().shopReview.count({ where: { kind, catalogId, isHidden: false } }),
    prisma().shopReview.findMany({
      where: { kind, catalogId, isHidden: false },
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: { id: true, rating: true, body: true, photoUrls: true, createdAt: true, userId: true },
    }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      rating: r.rating,
      body: r.body,
      photos: r.photoUrls.filter((u) => u.startsWith('https://') || u.startsWith('/api/mobile/uploads/')),
      createdAt: r.createdAt.toISOString(),
    })),
    total,
    page: Math.max(1, page),
    hasMore: skip + rows.length < total,
  };
}
