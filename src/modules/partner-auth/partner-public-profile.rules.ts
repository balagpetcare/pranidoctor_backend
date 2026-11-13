/** Pure rules for the partner's customer-facing profile (no DB). */

export const VISIBILITY_KEYS = ['workplace', 'experience', 'education', 'address', 'languages'] as const;
export type VisibilityKey = (typeof VISIBILITY_KEYS)[number];
export type Visibility = Record<VisibilityKey, boolean>;

export type ExperienceItem = { title: string; organization: string; from: string | null; to: string | null; description: string | null };
export type EducationItem = { degree: string; institute: string; year: number | null };
/** Private verification links: only admins ever see these. */
export const LINK_KINDS = ['facebook', 'youtube', 'instagram', 'whatsapp', 'tiktok', 'linkedin', 'telegram', 'website'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export type LinksInput = Record<LinkKind, string | null>;

export const MAX_EXPERIENCES = 10;
export const MAX_EDUCATION = 8;
export const MAX_TAGS = 10;

export const defaultVisibility = (): Visibility => ({
  workplace: true,
  experience: true,
  education: true,
  address: true,
  languages: true,
});

export function normalizeVisibility(raw: unknown): Visibility {
  const base = defaultVisibility();
  if (raw && typeof raw === 'object') {
    for (const k of VISIBILITY_KEYS) {
      const v = (raw as Record<string, unknown>)[k];
      if (typeof v === 'boolean') base[k] = v;
    }
  }
  return base;
}

const HOSTS: Record<Exclude<LinkKind, 'website'>, string[]> = {
  facebook: ['facebook.com', 'fb.com', 'fb.me', 'm.me'],
  youtube: ['youtube.com', 'youtu.be'],
  instagram: ['instagram.com', 'instagr.am'],
  whatsapp: ['wa.me', 'whatsapp.com', 'api.whatsapp.com', 'chat.whatsapp.com'],
  tiktok: ['tiktok.com'],
  linkedin: ['linkedin.com', 'lnkd.in'],
  telegram: ['t.me', 'telegram.me', 'telegram.org'],
};
const LABEL_BN: Record<LinkKind, string> = {
  facebook: 'ফেসবুক',
  youtube: 'ইউটিউব',
  instagram: 'ইনস্টাগ্রাম',
  whatsapp: 'হোয়াটসঅ্যাপ',
  tiktok: 'টিকটক',
  linkedin: 'লিংকডইন',
  telegram: 'টেলিগ্রাম',
  website: 'ওয়েবসাইট',
};

const hostMatches = (host: string, allowed: string[]) => allowed.some((h) => host === h || host.endsWith(`.${h}`));

/** Returns a normalised https URL, null for empty input, or an error message (Bengali). */
export function checkLink(kind: LinkKind, raw: string | null | undefined): { ok: true; value: string | null } | { ok: false; message: string } {
  const text = (raw ?? '').trim();
  if (!text) return { ok: true, value: null };
  if (text.length > 300) return { ok: false, message: 'লিংক অনেক লম্বা।' };
  if (/^(mailto|tel|sms|javascript|data):/i.test(text)) return { ok: false, message: 'শুধু https লিংক দেওয়া যাবে।' };
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, message: 'লিংকটি সঠিক নয়।' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, message: 'শুধু https লিংক দেওয়া যাবে।' };
  url.protocol = 'https:';
  if (url.username || url.password) return { ok: false, message: 'লিংকটি সঠিক নয়।' };
  const host = url.hostname.toLowerCase();
  if (kind === 'website') {
    if (!host.includes('.')) return { ok: false, message: 'ওয়েবসাইটের লিংকটি সঠিক নয়।' };
  } else if (!hostMatches(host, HOSTS[kind])) {
    return { ok: false, message: `${LABEL_BN[kind]}-এর সঠিক লিংক দিন (${HOSTS[kind][0]})।` };
  }
  return { ok: true, value: url.toString() };
}

const clean = (v: string | null | undefined, max: number): string | null => {
  const t = (v ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};
export const cleanText = clean;

export function normalizeTags(list: string[] | undefined, max = MAX_TAGS): string[] | undefined {
  if (!list) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const t = clean(raw, 40);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function normalizeExperiences(items: Array<Partial<ExperienceItem>> | undefined): { ok: true; value: ExperienceItem[] | undefined } | { ok: false; message: string } {
  if (!items) return { ok: true, value: undefined };
  if (items.length > MAX_EXPERIENCES) return { ok: false, message: `সর্বোচ্চ ${MAX_EXPERIENCES}টি অভিজ্ঞতা দেওয়া যাবে।` };
  const out: ExperienceItem[] = [];
  for (const it of items) {
    const title = clean(it.title, 80);
    const organization = clean(it.organization, 120);
    if (!title || !organization) return { ok: false, message: 'অভিজ্ঞতার পদবি ও প্রতিষ্ঠানের নাম দিন।' };
    const from = it.from ? it.from.trim() : null;
    const to = it.to ? it.to.trim() : null;
    if ((from && !MONTH.test(from)) || (to && !MONTH.test(to))) return { ok: false, message: 'তারিখ YYYY-MM ফরম্যাটে দিন।' };
    if (from && to && to < from) return { ok: false, message: 'শেষের তারিখ শুরুর আগে হতে পারে না।' };
    out.push({ title, organization, from, to, description: clean(it.description, 400) });
  }
  return { ok: true, value: out };
}

export function normalizeEducation(items: Array<Partial<EducationItem>> | undefined): { ok: true; value: EducationItem[] | undefined } | { ok: false; message: string } {
  if (!items) return { ok: true, value: undefined };
  if (items.length > MAX_EDUCATION) return { ok: false, message: `সর্বোচ্চ ${MAX_EDUCATION}টি শিক্ষাগত যোগ্যতা দেওয়া যাবে।` };
  const out: EducationItem[] = [];
  const thisYear = new Date().getFullYear();
  for (const it of items) {
    const degree = clean(it.degree, 80);
    const institute = clean(it.institute, 120);
    if (!degree || !institute) return { ok: false, message: 'ডিগ্রি ও প্রতিষ্ঠানের নাম দিন।' };
    const year = it.year ?? null;
    if (year !== null && (!Number.isInteger(year) || year < 1950 || year > thisYear + 1)) return { ok: false, message: 'সাল সঠিক নয়।' };
    out.push({ degree, institute, year });
  }
  return { ok: true, value: out };
}

export type CompletenessInput = {
  hasPhoto: boolean;
  hasCover: boolean;
  displayName: string | null;
  bio: string | null;
  experienceYears: number | null;
  workplaceName: string | null;
  addressFilled: boolean;
  experienceCount: number;
  educationCount: number;
  languageCount: number;
  hasLink: boolean;
};

/** Weighted 0–100 score plus the Bengali labels of what is still missing. */
export function completeness(i: CompletenessInput): { percent: number; missing: string[] } {
  const parts: Array<[boolean, number, string]> = [
    [i.hasPhoto, 20, 'প্রোফাইল ছবি'],
    [i.hasCover, 5, 'কভার ছবি'],
    [!!i.displayName, 10, 'নাম'],
    [!!i.bio && i.bio.length >= 30, 15, 'পরিচিতি (বায়ো)'],
    [i.experienceYears !== null, 5, 'অভিজ্ঞতার বছর'],
    [!!i.workplaceName, 10, 'কর্মস্থল'],
    [i.addressFilled, 10, 'ঠিকানা'],
    [i.experienceCount > 0, 10, 'কাজের অভিজ্ঞতা'],
    [i.educationCount > 0, 10, 'শিক্ষাগত যোগ্যতা'],
    [i.languageCount > 0, 3, 'ভাষা'],
    [i.hasLink, 2, 'সামাজিক লিংক'],
  ];
  let percent = 0;
  const missing: string[] = [];
  for (const [ok, w, label] of parts) {
    if (ok) percent += w;
    else missing.push(label);
  }
  return { percent, missing };
}
