/**
 * Co-administration and visit grouping (pure).
 *
 * Which vaccines may share a visit is clinical knowledge supplied by reviewed co-admin rules.
 * A pair with no PUBLISHED rule is treated as EVIDENCE_INSUFFICIENT and is NEVER combined.
 */
export type CoAdminState =
  | 'ALLOWED_SAME_VISIT'
  | 'ALLOWED_WITH_CONDITIONS'
  | 'SEPARATE_VISIT_REQUIRED'
  | 'DO_NOT_COADMINISTER'
  | 'EVIDENCE_INSUFFICIENT';

export interface CoAdminRuleRow {
  diseaseCodeA: string;
  diseaseCodeB: string;
  groupCode: string | null;
  state: CoAdminState;
  conditionsBn: string | null;
}

export interface VisitCandidate {
  key: string; // plan item identifier
  diseaseCode: string;
  dueOnKey: string;
}

export interface Visit {
  visitKey: string;
  dueOnKey: string;
  itemKeys: string[];
  conditionsBn: string[];
  /** True when an item could not join an earlier visit on its due day → vet must pick a date. */
  needsScheduling: boolean;
}

const pairId = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Group-specific rule beats a group-agnostic one; PUBLISHED-only rows must be passed in. */
export function pairState(rules: CoAdminRuleRow[], a: string, b: string, groupCode: string): { state: CoAdminState; conditionsBn: string | null } {
  const id = pairId(a, b);
  const match = (r: CoAdminRuleRow) => pairId(r.diseaseCodeA, r.diseaseCodeB) === id;
  const specific = rules.find((r) => match(r) && r.groupCode === groupCode);
  const generic = rules.find((r) => match(r) && r.groupCode === null);
  const hit = specific ?? generic;
  return hit ? { state: hit.state, conditionsBn: hit.conditionsBn } : { state: 'EVIDENCE_INSUFFICIENT', conditionsBn: null };
}

/**
 * Items due on the same day share a visit only if EVERY pair is allowed. Items on different
 * days are never merged (we do not move clinical dates).
 */
export function groupIntoVisits(items: VisitCandidate[], rules: CoAdminRuleRow[], groupCode: string): Visit[] {
  const sorted = [...items].sort((x, y) => (x.dueOnKey < y.dueOnKey ? -1 : x.dueOnKey > y.dueOnKey ? 1 : x.diseaseCode.localeCompare(y.diseaseCode)));
  const visits: Array<Visit & { diseases: string[] }> = [];
  for (const item of sorted) {
    let placed = false;
    for (const v of visits) {
      if (v.dueOnKey !== item.dueOnKey) continue;
      const checks = v.diseases.map((d) => pairState(rules, d, item.diseaseCode, groupCode));
      if (checks.every((c) => c.state === 'ALLOWED_SAME_VISIT' || c.state === 'ALLOWED_WITH_CONDITIONS')) {
        v.itemKeys.push(item.key);
        v.diseases.push(item.diseaseCode);
        for (const c of checks) if (c.state === 'ALLOWED_WITH_CONDITIONS' && c.conditionsBn && !v.conditionsBn.includes(c.conditionsBn)) v.conditionsBn.push(c.conditionsBn);
        placed = true;
        break;
      }
    }
    if (!placed) {
      const sameDay = visits.some((v) => v.dueOnKey === item.dueOnKey);
      visits.push({
        visitKey: `V${visits.length + 1}`,
        dueOnKey: item.dueOnKey,
        itemKeys: [item.key],
        conditionsBn: [],
        needsScheduling: sameDay,
        diseases: [item.diseaseCode],
      });
    }
  }
  return visits.map(({ diseases: _d, ...v }) => v);
}
