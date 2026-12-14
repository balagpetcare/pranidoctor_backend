/**
 * Animal history ("ইতিহাস") — one live, newest-first feed of everything that was set, used or changed for an animal:
 * registration, weight, vaccination, deworming, ration changes and daily check-ins.
 *
 * Pure: turns plain rows into display events. It reads nothing and writes nothing; the service fetches the rows.
 */
import { EMERGENCY_REASONS } from '../feed-formulation/core/ration-lock.js';

export type HistoryKind = 'REGISTERED' | 'WEIGHT' | 'VACCINE' | 'DEWORM' | 'RATION' | 'CHECKIN';
export type HistoryTone = 'GOOD' | 'INFO' | 'WARN';

export interface HistoryEvent {
  id: string;
  kind: HistoryKind;
  /** ISO instant used for ordering (a date-only event sits at noon of its day). */
  at: string;
  /** true when only the day is known (vaccination, deworming) — the client shows no clock time. */
  dateOnly: boolean;
  title: string;
  summary: string;
  facts: { label: string; value: string }[];
  tone: HistoryTone;
  /** Who recorded it: "মালিক" | "ডাক্তার" | "টেকনিশিয়ান" | "বিশেষজ্ঞ" | null. */
  by: string | null;
  /** true = verified, false = rejected, null = not applicable / not yet verified. */
  verified: boolean | null;
}

export interface HistoryRows {
  animal: { id: string; name: string | null; createdAt: Date };
  measurements: { id: string; source: string; weightKg: number | null; heartGirthCm: number | null; bodyLengthCm: number | null; measuredAt: Date; note: string | null }[];
  batchWeights: { id: string; weightKg: number; recordedAt: Date; method: string; note: string | null }[];
  vaccines: { id: string; administeredOn: Date; diseaseBn: string; productBn: string | null; doseNo: number | null; doseText: string | null; batchNo: string | null; source: string; verification: string; byName: string | null; notes: string | null }[];
  deworms: { id: string; administeredOn: Date; targetBn: string; productBn: string | null; typedName: string | null; weightKg: number | null; doseText: string | null; source: string; verification: string; byName: string | null; notes: string | null }[];
  rations: { id: string; createdAt: Date; selectedTier: string; costBdtPerDay: number; versionNo: number; source: string; kind: string | null; packageKey: string | null; lineNames: string[]; emergency: { reason: string; noteBn?: string | undefined } | null }[];
  checkins: { id: string; dayKey: string; status: string; signs: string[]; note: string | null; updatedAt: Date }[];
}

const SOURCE_BN: Record<string, string> = { OWNER: 'মালিক', TECHNICIAN: 'টেকনিশিয়ান', VET: 'ডাক্তার', IMPORTED: 'আমদানি', FARMER: 'মালিক', SPECIALIST: 'বিশেষজ্ঞ' };
const WEIGHT_SOURCE_BN: Record<string, string> = { TAPE: 'ফিতা দিয়ে মাপা', KNOWN: 'জানা ওজন', ESTIMATE: 'আনুমানিক', AI: 'ছবি থেকে (AI)', SCALE: 'পাল্লায় মাপা', OTHER: 'অন্য উপায়' };
const TIER_BN: Record<string, string> = { ECONOMY: 'সাশ্রয়ী', BALANCED: 'সুষম', HIGH: 'উচ্চ পুষ্টি' };
const PACKAGE_BN: Record<string, string> = { HIGH: 'উচ্চ', MEDIUM: 'মধ্যম', LOW: 'নিম্ন' };
const CHECKIN_BN: Record<string, { title: string; tone: HistoryTone }> = {
  WELL: { title: 'আজ সুস্থ আছে', tone: 'GOOD' },
  LESS_APPETITE: { title: 'খাওয়া কম', tone: 'WARN' },
  SICK: { title: 'অসুস্থ', tone: 'WARN' },
};
const SIGN_BN: Record<string, string> = {
  NOT_EATING: 'খাচ্ছে না',
  NO_RUMINATION: 'জাবর কাটছে না',
  FEVER: 'জ্বর',
  LOOSE_DUNG: 'গোবর পাতলা',
  LIMPING: 'খোঁড়াচ্ছে',
  MILK_DROP: 'দুধ কমেছে',
  DISCHARGE: 'নাক-চোখ-যোনি দিয়ে স্রাব',
  BLOATED: 'পেট ফোলা',
};

const noonOf = (d: Date): string => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 6, 0, 0)).toISOString();
const kg = (n: number): string => `${Math.round(n * 10) / 10} কেজি`;
const fact = (label: string, value: string | null | undefined): { label: string; value: string }[] => (value ? [{ label, value }] : []);

function verification(v: string): boolean | null {
  return v === 'VERIFIED' ? true : v === 'REJECTED' ? false : null;
}

export function buildHistory(rows: HistoryRows, limit = 200): HistoryEvent[] {
  const out: HistoryEvent[] = [];

  out.push({
    id: `reg:${rows.animal.id}`,
    kind: 'REGISTERED',
    at: rows.animal.createdAt.toISOString(),
    dateOnly: false,
    title: 'নিবন্ধিত হয়েছে',
    summary: rows.animal.name ?? '',
    facts: [],
    tone: 'INFO',
    by: null,
    verified: null,
  });

  // Weight: own measurements, then fattening-batch weigh-ins that are not the same reading.
  const ms = [...rows.measurements].filter((m) => m.weightKg !== null || m.heartGirthCm !== null).sort((a, b) => a.measuredAt.getTime() - b.measuredAt.getTime());
  let prev: number | null = null;
  for (const m of ms) {
    const facts = [...fact('মাপার উপায়', WEIGHT_SOURCE_BN[m.source] ?? m.source), ...fact('বুকের ঘের', m.heartGirthCm !== null ? `${m.heartGirthCm} ইঞ্চি` : null), ...fact('শরীরের দৈর্ঘ্য', m.bodyLengthCm !== null ? `${m.bodyLengthCm} ইঞ্চি` : null), ...fact('নোট', m.note)];
    let summary = m.weightKg !== null ? kg(m.weightKg) : 'ওজন হিসাব হয়নি';
    let tone: HistoryTone = 'INFO';
    if (m.weightKg !== null && prev !== null) {
      const d = Math.round((m.weightKg - prev) * 10) / 10;
      summary += d === 0 ? ' · আগের মতোই' : d > 0 ? ` · আগের চেয়ে ${d} কেজি বেশি` : ` · আগের চেয়ে ${Math.abs(d)} কেজি কম`;
      tone = d < 0 ? 'WARN' : 'GOOD';
    }
    if (m.weightKg !== null) prev = m.weightKg;
    out.push({ id: `wt:${m.id}`, kind: 'WEIGHT', at: m.measuredAt.toISOString(), dateOnly: false, title: 'ওজন নেওয়া হয়েছে', summary, facts, tone, by: null, verified: null });
  }
  for (const b of rows.batchWeights) {
    const dup = ms.some((m) => m.weightKg !== null && Math.abs(m.weightKg - b.weightKg) < 0.05 && Math.abs(m.measuredAt.getTime() - b.recordedAt.getTime()) < 24 * 3600 * 1000);
    if (dup) continue;
    out.push({ id: `bw:${b.id}`, kind: 'WEIGHT', at: b.recordedAt.toISOString(), dateOnly: false, title: 'ওজন নেওয়া হয়েছে', summary: kg(b.weightKg), facts: [...fact('মাপার উপায়', WEIGHT_SOURCE_BN[b.method] ?? b.method), ...fact('নোট', b.note)], tone: 'INFO', by: null, verified: null });
  }

  for (const v of rows.vaccines) {
    out.push({
      id: `vac:${v.id}`,
      kind: 'VACCINE',
      at: noonOf(v.administeredOn),
      dateOnly: true,
      title: `টিকা: ${v.diseaseBn}`,
      summary: [v.productBn, v.doseNo ? `${v.doseNo} নম্বর ডোজ` : null].filter(Boolean).join(' · '),
      facts: [...fact('ডোজ', v.doseText), ...fact('ব্যাচ নম্বর', v.batchNo), ...fact('দিয়েছেন', v.byName), ...fact('নোট', v.notes)],
      tone: v.verification === 'REJECTED' ? 'WARN' : 'GOOD',
      by: SOURCE_BN[v.source] ?? null,
      verified: verification(v.verification),
    });
  }

  for (const d of rows.deworms) {
    out.push({
      id: `dew:${d.id}`,
      kind: 'DEWORM',
      at: noonOf(d.administeredOn),
      dateOnly: true,
      title: `কৃমিনাশক: ${d.targetBn}`,
      summary: d.productBn ?? d.typedName ?? '',
      facts: [...fact('তখনকার ওজন', d.weightKg !== null ? kg(d.weightKg) : null), ...fact('ডোজ', d.doseText), ...fact('দিয়েছেন', d.byName), ...fact('নোট', d.notes)],
      tone: d.verification === 'REJECTED' ? 'WARN' : 'GOOD',
      by: SOURCE_BN[d.source] ?? null,
      verified: verification(d.verification),
    });
  }

  // Rations: every saved version is an event; compare with the one before it (same kind) to say what changed.
  const groups = new Map<string, HistoryRows['rations']>();
  for (const r of rows.rations) {
    const key = r.kind ?? 'ORDINARY';
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const list of groups.values()) {
    const asc = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    asc.forEach((r, i) => {
      const before = i > 0 ? asc[i - 1]! : null;
      const qurbani = r.kind === 'QURBANI';
      const tier = qurbani ? `${PACKAGE_BN[r.packageKey ?? ''] ?? ''} প্যাকেজ` : `${TIER_BN[r.selectedTier] ?? r.selectedTier} রেশন`;
      const facts: { label: string; value: string }[] = [...fact('দৈনিক খরচ', `৳${Math.round(r.costBdtPerDay)}`), ...fact('সংস্করণ', `${r.versionNo}`)];
      if (before) {
        const added = r.lineNames.filter((n) => !before.lineNames.includes(n));
        const removed = before.lineNames.filter((n) => !r.lineNames.includes(n));
        if (added.length) facts.push({ label: 'নতুন যোগ', value: added.join(', ') });
        if (removed.length) facts.push({ label: 'বাদ গেছে', value: removed.join(', ') });
        const dc = Math.round(r.costBdtPerDay - before.costBdtPerDay);
        if (dc !== 0) facts.push({ label: 'খরচের পরিবর্তন', value: `${dc > 0 ? '+' : '−'}৳${Math.abs(dc)}/দিন` });
      } else if (r.lineNames.length) facts.push({ label: 'খাবার', value: r.lineNames.join(', ') });
      if (r.emergency) facts.push({ label: 'জরুরি কারণ', value: `${EMERGENCY_REASONS[r.emergency.reason as keyof typeof EMERGENCY_REASONS] ?? r.emergency.reason}${r.emergency.noteBn ? ` — ${r.emergency.noteBn}` : ''}` });
      out.push({
        id: `rat:${r.id}`,
        kind: 'RATION',
        at: r.createdAt.toISOString(),
        dateOnly: false,
        title: before ? 'রেশন বদলানো হয়েছে' : 'রেশন চালু হয়েছে',
        summary: `${qurbani ? 'কোরবানি ' : ''}${tier}`,
        facts,
        tone: r.emergency ? 'WARN' : 'INFO',
        by: SOURCE_BN[r.source] ?? null,
        verified: null,
      });
    });
  }

  for (const c of rows.checkins) {
    const meta = CHECKIN_BN[c.status] ?? { title: c.status, tone: 'INFO' as HistoryTone };
    out.push({
      id: `chk:${c.id}`,
      kind: 'CHECKIN',
      at: c.updatedAt.toISOString(),
      dateOnly: false,
      title: meta.title,
      summary: c.signs.map((s) => SIGN_BN[s] ?? s).join(', '),
      facts: fact('নোট', c.note),
      tone: meta.tone,
      by: 'মালিক',
      verified: null,
    });
  }

  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1)).slice(0, limit);
}

export function countByKind(events: HistoryEvent[]): Record<HistoryKind, number> {
  const c: Record<HistoryKind, number> = { REGISTERED: 0, WEIGHT: 0, VACCINE: 0, DEWORM: 0, RATION: 0, CHECKIN: 0 };
  for (const e of events) c[e.kind]++;
  return c;
}
