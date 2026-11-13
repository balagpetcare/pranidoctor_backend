/** Pure rules for the enterprise service catalog (no I/O, unit-testable). */

export const MAX_CATEGORY_DEPTH = 3; // root + two sub-levels
export const MAX_CATALOG_IMAGES = 8;
export const MAX_CATALOG_INCLUDES = 10;

/** Hard server-side ceiling for a service clip. Override with SERVICE_VIDEO_MAX_SECONDS. */
export const DEFAULT_SERVICE_VIDEO_MAX_SECONDS = 180;
export const MAX_SERVICE_VIDEO_BYTES = 200 * 1024 * 1024;

export function serviceVideoMaxSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number.parseInt(env['SERVICE_VIDEO_MAX_SECONDS'] ?? '', 10);
  return Number.isFinite(n) && n >= 10 && n <= 900 ? n : DEFAULT_SERVICE_VIDEO_MAX_SECONDS;
}

/** null = fine. Otherwise the failure code the worker stores on the asset. */
export function checkVideoDuration(durationSec: number, maxSec: number): 'VIDEO_TOO_LONG' | 'VIDEO_UNREADABLE' | null {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 'VIDEO_UNREADABLE';
  // 1 s of tolerance for container rounding.
  return durationSec > maxSec + 1 ? 'VIDEO_TOO_LONG' : null;
}

export const VIDEO_ERROR_BN: Record<string, string> = {
  VIDEO_TOO_LONG: 'ভিডিও অনেক লম্বা। সর্বোচ্চ সময়ের মধ্যে ছোট করে আবার দিন।',
  VIDEO_UNREADABLE: 'ভিডিও পড়া যায়নি। অন্য একটি ভিডিও দিন।',
};

export type CategoryNode = { id: string; parentId: string | null };

/** Depth of a node (root = 1) given every node by id; guards against cycles. */
export function depthOf(id: string, byId: Map<string, CategoryNode>): number {
  let d = 0;
  let cur: CategoryNode | undefined = byId.get(id);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    d += 1;
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return d;
}

function subtreeHeight(id: string, children: Map<string, string[]>): number {
  const kids = children.get(id) ?? [];
  return 1 + (kids.length ? Math.max(...kids.map((k) => subtreeHeight(k, children))) : 0);
}

/** Can `id` be placed under `newParentId` (null = root) without a cycle or exceeding the depth limit? */
export function checkCategoryMove(
  id: string | null,
  newParentId: string | null,
  nodes: CategoryNode[],
): { ok: true } | { ok: false; code: 'CYCLE' | 'TOO_DEEP' | 'PARENT_NOT_FOUND'; message: string } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (newParentId !== null && !byId.has(newParentId)) {
    return { ok: false, code: 'PARENT_NOT_FOUND', message: 'মূল ক্যাটাগরি পাওয়া যায়নি।' };
  }
  if (id !== null && newParentId !== null) {
    let cur: CategoryNode | undefined = byId.get(newParentId);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      if (cur.id === id) return { ok: false, code: 'CYCLE', message: 'নিজের ভেতরেই নিজেকে রাখা যায় না।' };
      seen.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  const children = new Map<string, string[]>();
  for (const n of nodes) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  const parentDepth = newParentId === null ? 0 : depthOf(newParentId, byId);
  const own = id === null ? 1 : subtreeHeight(id, children);
  if (parentDepth + own > MAX_CATEGORY_DEPTH) {
    return { ok: false, code: 'TOO_DEEP', message: `ক্যাটাগরি সর্বোচ্চ ${MAX_CATEGORY_DEPTH} স্তর পর্যন্ত হতে পারে।` };
  }
  return { ok: true };
}

/** Practice tracks of the chosen categories = tracks of their root ancestors. */
export function speciesFromCategories(
  categoryIds: string[],
  nodes: (CategoryNode & { speciesTrack: string | null })[],
): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Set<string>();
  for (const id of categoryIds) {
    let cur = byId.get(id);
    const seen = new Set<string>();
    while (cur && cur.parentId && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parentId);
    }
    if (cur?.speciesTrack) out.add(cur.speciesTrack);
  }
  return [...out];
}

export function newCatalogKey(rand: () => string): string {
  return `svc_${rand()}`;
}

export function normalizeKey(raw: string | undefined): string | null {
  const k = (raw ?? '').trim().toLowerCase();
  return /^[a-z0-9_]{3,64}$/.test(k) ? k : null;
}

// ───────────── defaults inheritance ─────────────

export type DefaultsSource = {
  description: string | null;
  includes: string[];
  images: string[];
  video: VideoRef | null;
};
export type VideoRef = { assetId: string; durationSec: number | null; ready: boolean };

export type OwnContent = {
  description: string | null;
  includes: string[];
  images: string[];
  video: VideoRef | null;
};

/** Own content wins field by field; an empty field falls back to the catalog default. */
export function effectiveContent(own: OwnContent, def: DefaultsSource | null): OwnContent & { inherits: { description: boolean; includes: boolean; images: boolean; video: boolean } } {
  const d = def;
  const useDesc = !own.description && !!d?.description;
  const useInc = own.includes.length === 0 && (d?.includes.length ?? 0) > 0;
  const useImg = own.images.length === 0 && (d?.images.length ?? 0) > 0;
  const useVid = !own.video && !!d?.video;
  return {
    description: useDesc ? d!.description : own.description,
    includes: useInc ? d!.includes : own.includes,
    images: useImg ? d!.images : own.images,
    video: useVid ? d!.video : own.video,
    inherits: { description: useDesc, includes: useInc, images: useImg, video: useVid },
  };
}

// ───────────── playback token (no Authorization header on HLS requests) ─────────────

export type PlaybackClaims = { a: string; exp: number };

export function encodePlaybackToken(claims: PlaybackClaims, sign: (payload: string) => string): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function decodePlaybackToken(
  token: string,
  sign: (payload: string) => string,
  nowSec: number,
  eq: (a: string, b: string) => boolean,
): PlaybackClaims | null {
  const [payload, mac] = token.split('.');
  if (!payload || !mac || !eq(sign(payload), mac)) return null;
  try {
    const c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as PlaybackClaims;
    if (typeof c.a !== 'string' || typeof c.exp !== 'number' || c.exp < nowSec) return null;
    return c;
  } catch {
    return null;
  }
}
