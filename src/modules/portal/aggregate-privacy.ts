/**
 * Aggregate privacy for organisation-facing numbers.
 *
 *  - A cell below MIN_CELL is suppressed.
 *  - Complementary suppression: if exactly one cell in a group is suppressed, the smallest visible
 *    sibling is hidden too, so the hidden value cannot be recovered from a displayed total.
 *  - At most MAX_DIMENSIONS grouping dimensions per query.
 *  - Rate limiting is counted from PortalAccessEvent rows (see `isRateLimited`).
 */
export const MIN_CELL = 5;
export const MAX_DIMENSIONS = 2;
export const QUERY_LIMIT_PER_HOUR = 120;
export const EXPORT_LIMIT_PER_DAY = 10;

export type Cell<K = string> = { key: K; count: number };
export type SuppressedCell<K = string> = { key: K; count: number | null; suppressed: boolean };

export function applyMinCell<K>(cells: readonly Cell<K>[], min: number = MIN_CELL): SuppressedCell<K>[] {
  const out: SuppressedCell<K>[] = cells.map((c) =>
    c.count < min ? { key: c.key, count: null, suppressed: true } : { key: c.key, count: c.count, suppressed: false },
  );
  const hidden = out.filter((c) => c.suppressed).length;
  // Only when the total is published alongside the cells does one hidden cell become recoverable.
  if (hidden === 1) {
    let idx = -1;
    let best = Number.POSITIVE_INFINITY;
    out.forEach((c, i) => {
      if (!c.suppressed && c.count !== null && c.count < best) {
        best = c.count;
        idx = i;
      }
    });
    const target = idx >= 0 ? out[idx] : undefined;
    if (target) out[idx] = { key: target.key, count: null, suppressed: true };
  }
  return out;
}

/** Total shown only when it is itself ≥ min and does not reveal a single suppressed cell. */
export function safeTotal<K>(cells: readonly Cell<K>[], min: number = MIN_CELL): number | null {
  const total = cells.reduce((a, c) => a + c.count, 0);
  if (total < min) return null;
  const hidden = cells.filter((c) => c.count < min).length;
  return hidden > 0 ? null : total;
}

export function dimensionsAllowed(dimensions: readonly string[]): boolean {
  return new Set(dimensions).size <= MAX_DIMENSIONS;
}

export function isRateLimited(kind: 'VIEW' | 'EXPORT', countInWindow: number): boolean {
  return kind === 'EXPORT' ? countInWindow >= EXPORT_LIMIT_PER_DAY : countInWindow >= QUERY_LIMIT_PER_HOUR;
}
