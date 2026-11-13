/**
 * Small dense two-phase simplex solver (Bland's rule — no cycling).
 * Sized for ration problems (tens of variables / constraints). Pure; no I/O.
 *
 *   minimize   cost · x
 *   subject to rows (<=, >=, =), lower <= x <= upper
 */

export type LpRelation = 'le' | 'ge' | 'eq';

export interface LpRow {
  coeffs: number[];
  rel: LpRelation;
  rhs: number;
}

export interface LpModel {
  cost: number[];
  lower: number[];
  /** Use Infinity for "no upper bound". */
  upper: number[];
  rows: LpRow[];
}

export type LpStatus = 'optimal' | 'infeasible' | 'unbounded' | 'iteration_limit';

export interface LpResult {
  status: LpStatus;
  x: number[];
  objective: number;
}

const EPS = 1e-9;
const FEAS_TOL = 1e-7;
const MAX_ITER = 20000;

export function solveLp(model: LpModel): LpResult {
  const n = model.cost.length;
  const fail = (status: LpStatus): LpResult => ({ status, x: new Array(n).fill(0), objective: NaN });

  // 1) shift variables so every lower bound becomes 0:  x = lower + y, y >= 0
  const lower = model.lower;
  const rows: LpRow[] = model.rows.map((r) => {
    let shift = 0;
    for (let j = 0; j < n; j++) shift += r.coeffs[j]! * lower[j]!;
    return { coeffs: r.coeffs.slice(), rel: r.rel, rhs: r.rhs - shift };
  });

  // 2) upper bounds become explicit rows:  y_j <= upper - lower
  for (let j = 0; j < n; j++) {
    const u = model.upper[j]!;
    if (!Number.isFinite(u)) continue;
    const span = u - lower[j]!;
    if (span < -FEAS_TOL) return fail('infeasible');
    const coeffs = new Array(n).fill(0);
    coeffs[j] = 1;
    rows.push({ coeffs, rel: 'le', rhs: Math.max(0, span) });
  }

  // 3) rhs >= 0
  for (const r of rows) {
    if (r.rhs < 0) {
      r.coeffs = r.coeffs.map((v) => -v);
      r.rhs = -r.rhs;
      r.rel = r.rel === 'le' ? 'ge' : r.rel === 'ge' ? 'le' : 'eq';
    }
  }

  const m = rows.length;
  const nSlack = rows.filter((r) => r.rel !== 'eq').length;
  const nArt = rows.filter((r) => r.rel !== 'le').length;
  const artStart = n + nSlack;
  const cols = n + nSlack + nArt;

  const T: number[][] = rows.map(() => new Array(cols + 1).fill(0));
  const basis: number[] = new Array(m).fill(-1);
  let s = n;
  let a = artStart;
  rows.forEach((r, i) => {
    for (let j = 0; j < n; j++) T[i]![j] = r.coeffs[j]!;
    T[i]![cols] = r.rhs;
    if (r.rel === 'le') {
      T[i]![s] = 1;
      basis[i] = s;
      s++;
    } else if (r.rel === 'ge') {
      T[i]![s] = -1;
      s++;
      T[i]![a] = 1;
      basis[i] = a;
      a++;
    } else {
      T[i]![a] = 1;
      basis[i] = a;
      a++;
    }
  });

  const pivot = (pr: number, pc: number): void => {
    const row = T[pr]!;
    const pv = row[pc]!;
    for (let j = 0; j <= cols; j++) row[j] = row[j]! / pv;
    for (let i = 0; i < m; i++) {
      if (i === pr) continue;
      const f = T[i]![pc]!;
      if (Math.abs(f) < 1e-15) continue;
      const ti = T[i]!;
      for (let j = 0; j <= cols; j++) ti[j] = ti[j]! - f * row[j]!;
    }
    basis[pr] = pc;
  };

  const runPhase = (c: number[], allowedCols: number): LpStatus => {
    for (let iter = 0; iter < MAX_ITER; iter++) {
      // entering column: lowest index with negative reduced cost (Bland)
      let enter = -1;
      for (let j = 0; j < allowedCols; j++) {
        let rc = c[j]!;
        for (let i = 0; i < m; i++) rc -= c[basis[i]!]! * T[i]![j]!;
        if (rc < -EPS) {
          enter = j;
          break;
        }
      }
      if (enter < 0) return 'optimal';

      // leaving row: min ratio, ties -> lowest basis index
      let leave = -1;
      let best = Infinity;
      for (let i = 0; i < m; i++) {
        const v = T[i]![enter]!;
        if (v > EPS) {
          const ratio = T[i]![cols]! / v;
          if (ratio < best - 1e-12 || (Math.abs(ratio - best) <= 1e-12 && basis[i]! < basis[leave]!)) {
            best = ratio;
            leave = i;
          }
        }
      }
      if (leave < 0) return 'unbounded';
      pivot(leave, enter);
    }
    return 'iteration_limit';
  };

  // Phase 1 — minimise the sum of artificial variables
  if (nArt > 0) {
    const c1 = new Array(cols).fill(0);
    for (let j = artStart; j < cols; j++) c1[j] = 1;
    const st = runPhase(c1, cols);
    if (st === 'iteration_limit') return fail('iteration_limit');
    let infeas = 0;
    for (let i = 0; i < m; i++) if (basis[i]! >= artStart) infeas += T[i]![cols]!;
    if (infeas > FEAS_TOL) return fail('infeasible');
    // drive remaining (zero-level) artificials out of the basis where possible
    for (let i = 0; i < m; i++) {
      if (basis[i]! < artStart) continue;
      for (let j = 0; j < artStart; j++) {
        if (Math.abs(T[i]![j]!) > 1e-9) {
          pivot(i, j);
          break;
        }
      }
    }
  }

  // Phase 2 — real objective, artificial columns may not re-enter
  const c2 = new Array(cols).fill(0);
  for (let j = 0; j < n; j++) c2[j] = model.cost[j]!;
  const st2 = runPhase(c2, artStart);
  if (st2 !== 'optimal') return fail(st2);

  const x = lower.slice();
  for (let i = 0; i < m; i++) {
    const b = basis[i]!;
    if (b < n) x[b] = x[b]! + T[i]![cols]!;
  }
  let objective = 0;
  for (let j = 0; j < n; j++) objective += model.cost[j]! * x[j]!;
  return { status: 'optimal', x, objective };
}
