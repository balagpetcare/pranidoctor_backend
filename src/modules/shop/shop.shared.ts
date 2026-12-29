/**
 * Shared primitives for the shop module: money, stock, images, the prescription rule,
 * and the two shapes every route speaks.
 */
import type { Request } from 'express';

import { getPrisma } from '../../shared/database/prisma.js';

export type ShopKind = 'PRODUCT' | 'MEDICINE';
export type StockState = 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK' | 'UNKNOWN';

/**
 * What the app may do with a row. `NOT_FOR_SALE` is a real state, not an error: the catalogue row is
 * shown so its photos and facts stay reachable, and it can never be ordered.
 */
export type Availability = 'AVAILABLE' | 'OUT_OF_STOCK' | 'NOT_FOR_SALE';

export type ShopErrorBody = {
  error: { code: string; message: string; details?: unknown };
};

/** Thrown by services; the router turns it into one JSON body and never leaks a stack. */
export class ShopError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ShopError';
  }
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;
/** A price from the database: `null` stays `null`, so a row without our price never becomes ৳ 0. */
export const numberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
export const toNumber = (value: unknown): number => {
  if (value === null || value === undefined) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export const prisma = () => getPrisma();

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

/** Stored-`publicUrl` first, else an https `sourceUrl`. `http://` is never returned to the app. */
export function pickImageUrl(
  entries: Array<{ publicUrl?: string | null; sourceUrl?: string | null }> | undefined,
  limit = 6,
): string[] {
  const out: string[] = [];
  for (const entry of entries ?? []) {
    const url = entry.publicUrl?.trim() || entry.sourceUrl?.trim() || '';
    if (!url.startsWith('https://') && !url.startsWith('/api/mobile/uploads/')) continue;
    if (out.includes(url)) continue;
    out.push(url);
    if (out.length >= limit) break;
  }
  return out;
}

/** CatalogMedicineVariant.images is a JSON array of { url, sort, is_cover }. */
export function medicineImageUrls(raw: unknown, limit = 6): string[] {
  if (!Array.isArray(raw)) return [];
  const rows = raw
    .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
    .map((r) => ({
      url: typeof r['url'] === 'string' ? r['url'] : '',
      cover: r['is_cover'] === true || r['isCover'] === true,
      sort: typeof r['sort'] === 'number' ? r['sort'] : typeof r['sortOrder'] === 'number' ? r['sortOrder'] : 0,
    }))
    .filter((r) => r.url.startsWith('https://'))
    .sort((a, b) => Number(b.cover) - Number(a.cover) || a.sort - b.sort);
  const out: string[] = [];
  for (const row of rows) {
    if (!out.includes(row.url)) out.push(row.url);
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Prescription rule (HANDOFF section 3)
// ---------------------------------------------------------------------------

type MedicineLike = {
  prescriptionRequired?: boolean | null;
  productType?: string | null;
  generic?: { prescriptionRequired?: boolean | null } | null;
};

/**
 * The brand value first, then the generic value; if both are empty a MEDICINE counts as needed
 * and a SUPPLEMENT does not. A row with no product type is treated as a medicine: safer for the
 * customer and the rule the server enforces again when an order is placed.
 */
export function prescriptionRequired(medicine: MedicineLike): boolean {
  if (medicine.prescriptionRequired !== null && medicine.prescriptionRequired !== undefined) {
    return medicine.prescriptionRequired;
  }
  const generic = medicine.generic?.prescriptionRequired;
  if (generic !== null && generic !== undefined) return generic;
  return medicine.productType !== 'SUPPLEMENT';
}

/** Medicine department and sub-department, from product type and source category code. */
export function medicineDepartment(categoryCode: string | null | undefined, productType: string | null | undefined) {
  const code = (categoryCode ?? '').toUpperCase();
  if (code.startsWith('SUP_') || productType === 'SUPPLEMENT') {
    const sub =
      code === 'SUP_CALCIUM'
        ? 'vitamin-mineral:calcium'
        : code === 'SUP_ELECTROLYTE'
          ? 'vitamin-mineral:electrolyte'
          : code === 'SUP_VIT_MIN' || code === 'SUP_IMMUNE' || code === 'SUP_GROWTH' || code === 'SUP_PREMIX'
            ? 'vitamin-mineral:vitamin'
            : code === 'SUP_LIVER'
              ? 'vitamin-mineral:liver-tonic'
              : null;
    return { department: 'vitamin-mineral', sub };
  }
  const sub =
    code === 'MED_VET_PARASITE'
      ? 'medicine:dewormer'
      : code === 'MED_VET_ANTIBIOTIC'
        ? 'medicine:antibiotic'
        : code === 'MED_VET_PAIN'
          ? 'medicine:pain-fever'
          : code === 'MED_VET_SKIN'
            ? 'medicine:skin'
            : code === 'VACCINE'
              ? 'medicine:vaccine'
              : null;
  return { department: 'medicine', sub };
}

// ---------------------------------------------------------------------------
// Own stock
// ---------------------------------------------------------------------------

export async function stockFor(kind: ShopKind, variantIds: string[]): Promise<Map<string, StockState>> {
  if (!variantIds.length) return new Map();
  const rows = await prisma().shopVariantStock.findMany({
    where: { kind, variantId: { in: variantIds } },
    select: { variantId: true, state: true },
  });
  return new Map(rows.map((r) => [r.variantId, r.state as StockState]));
}

/** "মজুদ আছে" needs our own stock state. Unknown is never presented as available. */
export function isPurchasable(state: StockState): boolean {
  return state === 'IN_STOCK' || state === 'LIMITED';
}

/** Our price and purchasable stock -> buyable; our price without stock -> out of stock; no price at all. */
export function availabilityOf(priceBdt: number | null, stock: StockState): Availability {
  if (priceBdt === null) return 'NOT_FOR_SALE';
  return isPurchasable(stock) ? 'AVAILABLE' : 'OUT_OF_STOCK';
}

/** Sort order the app draws: buyable first, then priced but empty, then unpriced. */
export const AVAILABILITY_RANK: Record<Availability, number> = { AVAILABLE: 0, OUT_OF_STOCK: 1, NOT_FOR_SALE: 2 };

/**
 * B6: a comparison row is believable only when it is within three times, and at least a third of,
 * our own price. A missing decimal point puts a ৳ 450 brush at ৳ 45,000 — forty-five thousand is not
 * a comparison, it is a broken import, and it must never reach "cheapest" or "কম" either.
 */
export function isBelievableComparison(oursBdt: number | null, theirsBdt: number): boolean {
  if (oursBdt === null || !Number.isFinite(oursBdt) || oursBdt <= 0) return false;
  if (!Number.isFinite(theirsBdt) || theirsBdt <= 0) return false;
  return theirsBdt <= oursBdt * 3 && theirsBdt >= oursBdt / 3;
}

// ---------------------------------------------------------------------------
// Source text (B5)
// ---------------------------------------------------------------------------

/** Hosts whose names must never reach the customer app, whatever the source text says. */
const SOURCE_SITE_NAMES = [
  'mewmewshopbd',
  'petzonebd',
  'justpet',
  'pettownbd',
  'shokhertola80taka',
  'petelementsbd',
  'petelements',
  'agromukam',
  'petsworldbd',
];

/**
 * Plain, cleaned description text for a non-clinical catalogue row: no HTML, no links, no other
 * shop's name, no phone number, no price. Text that loses everything is dropped rather than shown empty.
 */
export function cleanSourceText(raw: string | null | undefined, limit = 4000): string | null {
  if (!raw) return null;
  let text = raw
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#\d+;/g, ' ');
  text = text.replace(/https?:\/\/\S+/gi, ' ');
  text = text.replace(/\bwww\.\S+/gi, ' ');
  for (const site of SOURCE_SITE_NAMES) {
    text = text.replace(new RegExp(site, 'gi'), ' ');
  }
  text = text.replace(/\b01[3-9]\d{8}\b/g, ' ').replace(/\+?8801[3-9]\d{8}/g, ' ');
  text = text.replace(/(?:৳|tk\.?|taka)\s*\d+(?:[.,]\d+)?/gi, ' ');
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  if (!text.trim()) return null;
  return text.slice(0, limit).trim();
}

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

export function queryString(req: Request, key: string): string | undefined {
  const raw = req.query[key];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return undefined;
}

export function queryNumber(req: Request, key: string): number | undefined {
  const raw = queryString(req, key);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export function queryBool(req: Request, key: string): boolean | undefined {
  const raw = queryString(req, key);
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return undefined;
}

type Res = { status: (code: number) => { json: (body: unknown) => void }; json: (body: unknown) => void };

/** The mobile app reads `{ ok: true, data }`; `authObject` throws on anything else. */
export function sendOk(res: Res, data: unknown, status = 200): void {
  res.status(status).json({ ok: true, data });
}

export function sendError(res: Res, error: unknown): void {
  if (error instanceof ShopError) {
    res.status(error.status).json({
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    });
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  // Log for the server owner; the app only ever sees a stable code.
  console.error('[shop] unexpected error:', message);
  res.status(500).json({ ok: false, error: { code: 'SHOP_ERROR', message: 'অনুরোধটি সম্পন্ন করা যায়নি।' } });
}

/** Parse a JSON body into an object, or an empty object. Never throws. */
export function bodyObject(req: Request): Record<string, unknown> {
  const b = req.body;
  return typeof b === 'object' && b !== null && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
}

// ---------------------------------------------------------------------------
// Rate limiting (per authenticated user or IP, in process)
// ---------------------------------------------------------------------------

const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > limit) {
    throw new ShopError(429, 'RATE_LIMITED', 'একটু পরে আবার চেষ্টা করুন।');
  }
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }
}
