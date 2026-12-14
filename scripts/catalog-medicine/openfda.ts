/** openFDA drug-label lookup helpers. Pure except `defaultFetcher`, which can be swapped in tests. */

export type Section = {
  indications: string | null;
  dosage: string | null;
  contraindications: string | null;
  warnings: string | null;
  boxedWarning: string | null;
  pregnancy: string | null;
  adverseReactions: string | null;
  interactions: string | null;
};
export type ComponentRef = { name: string; status: 'FOUND' | 'NOT_FOUND'; url: string | null; query: string | null } & Partial<Section>;

export class RateLimitError extends Error {}

const SALTS = new Set([
  'hydrochloride', 'dihydrochloride', 'hcl', 'hydrobromide', 'sulfate', 'sulphate', 'phosphate', 'acetate', 'citrate',
  'maleate', 'tartrate', 'mesylate', 'besylate', 'succinate', 'fumarate', 'tromethamine', 'bromide', 'nitrate',
  'sodium', 'potassium', 'hemihydrate', 'sesquihydrate',
]);
const HYDRATES = new Set(['trihydrate', 'dihydrate', 'monohydrate', 'anhydrous', 'hydrate', 'bp', 'usp', 'ip']);

/** "Paracetamol + Caffeine" → ["paracetamol","caffeine"]; bracket notes such as [Elemental source] are dropped. */
export function splitComponents(name: string): string[] {
  return name
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .split('+')
    .map((p) => p.toLowerCase().replace(/[^a-z0-9 \-]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Search terms to try for one component, most specific first. */
export function searchTerms(component: string): string[] {
  const words = component.split(' ').filter((w) => !HYDRATES.has(w));
  const full = words.join(' ').trim();
  const base = words.filter((w) => !SALTS.has(w)).join(' ').trim();
  return [...new Set([full, base].filter((t) => t.length >= 3))];
}

const clean = (v: unknown, max = 4000): string | null => {
  const raw = Array.isArray(v) ? v.join('\n') : typeof v === 'string' ? v : '';
  const s = raw.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

type RawLabel = Record<string, unknown> & { set_id?: string };

export function extractSections(l: RawLabel): Section {
  return {
    indications: clean(l.indications_and_usage),
    dosage: clean(l.dosage_and_administration),
    contraindications: clean(l.contraindications),
    warnings: clean(l.warnings ?? l.warnings_and_cautions ?? l.warnings_and_precautions),
    boxedWarning: clean(l.boxed_warning),
    pregnancy: clean(l.pregnancy ?? l.use_in_specific_populations, 2500),
    adverseReactions: clean(l.adverse_reactions, 2500),
    interactions: clean(l.drug_interactions, 2500),
  };
}

export function pickLabel(results: RawLabel[]): RawLabel | null {
  let best: RawLabel | null = null;
  let bestScore = -1;
  for (const r of results) {
    const s = extractSections(r);
    const score = [s.contraindications, s.warnings, s.dosage, s.indications].filter(Boolean).length;
    if (score > bestScore) {
      best = r;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : null;
}

export type Fetcher = (url: string) => Promise<{ status: number; body: unknown }>;

export const defaultFetcher: Fetcher = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
};

export function queryUrl(term: string, apiKey?: string): string {
  const q = `openfda.generic_name:"${term}"+openfda.substance_name:"${term}"`;
  return `https://api.fda.gov/drug/label.json?search=${q.replace(/ /g, '+')}&limit=5${apiKey ? `&api_key=${apiKey}` : ''}`;
}

/** Looks one component up. `counter.n` is incremented per HTTP request so the caller can enforce a budget. */
export async function lookupComponent(
  component: string,
  opts: { apiKey?: string; fetcher?: Fetcher; counter: { n: number }; budget: number; delayMs?: number },
): Promise<ComponentRef> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  for (const term of searchTerms(component)) {
    if (opts.counter.n >= opts.budget) throw new RateLimitError('request budget used up');
    opts.counter.n += 1;
    const url = queryUrl(term, opts.apiKey);
    const { status, body } = await fetcher(url);
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    if (status === 429) throw new RateLimitError('openFDA rate limit (HTTP 429)');
    if (status === 404) continue;
    if (status !== 200) throw new Error(`openFDA HTTP ${status}`);
    const results = ((body as { results?: RawLabel[] } | null)?.results ?? []) as RawLabel[];
    const label = pickLabel(results);
    if (!label) continue;
    return {
      name: component,
      status: 'FOUND',
      query: term,
      url: label.set_id ? `https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=${label.set_id}` : url.replace(/&api_key=[^&]*/, ''),
      ...extractSections(label),
    };
  }
  return { name: component, status: 'NOT_FOUND', url: null, query: null };
}

export function overallStatus(parts: ComponentRef[]): 'FOUND' | 'PARTIAL' | 'NOT_FOUND' {
  const found = parts.filter((p) => p.status === 'FOUND').length;
  return found === 0 ? 'NOT_FOUND' : found === parts.length ? 'FOUND' : 'PARTIAL';
}
