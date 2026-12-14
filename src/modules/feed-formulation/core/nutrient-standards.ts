/**
 * Nutrient STANDARDS per feeding purpose (pure, no DB): the band a ration should sit in - minimum, ideal, maximum -
 * as concentrations in the ration dry matter (CP, TDN, NDF, Ca, P in % of DM; ME in MJ per kg DM).
 *
 * These are NOT the per-animal requirement (core/requirement.ts computes that from weight, gain, milk ...). They are
 * the reference band the admin sets and a farmer compares his ration against ("খাদ্য ও পুষ্টি" table).
 *
 * STATUS: seeded from the published tables listed in STANDARD_SOURCES (secondary extension / vet-manual copies of
 * NRC and ICAR work - the primary books were not opened). Every row says whether it was read straight from a table
 * (SOURCED) or is a rounded / bridged estimate (ESTIMATE). The owner confirmed the set for a first TEST run; an
 * admin re-confirms after any edit. Nothing here is a clinical value for an individual animal.
 */
import type { NutrientKey, NutrientReport } from './types.js';
import type { FeedingPurpose } from './requirement.js';

export type StandardConfidence = 'SOURCED' | 'ESTIMATE';
export type StandardsStatus = 'DRAFT' | 'CONFIRMED';

export interface StandardSource {
  id: string;
  title: string;
  url: string | null;
  noteBn: string;
}

export interface StandardRow {
  nutrient: NutrientKey;
  min: number | null;
  ideal: number | null;
  max: number | null;
  sourceIds: string[];
  confidence: StandardConfidence;
  noteBn: string;
}

export interface PurposeStandard {
  purpose: FeedingPurpose;
  labelBn: string;
  /** Who this row set is meant for (weight range etc.), shown to the admin. */
  basisBn: string;
  rows: StandardRow[];
}

export interface NutrientStandardsConfig {
  version: string;
  status: StandardsStatus;
  confirmedAt: string | null;
  confirmedBy: string | null;
  confirmNoteBn: string | null;
  sources: StandardSource[];
  purposes: PurposeStandard[];
}

export const STANDARD_NUTRIENTS: readonly NutrientKey[] = ['cp', 'tdn', 'me', 'ndf', 'ca', 'p'];
export const STANDARD_PURPOSES: readonly FeedingPurpose[] = ['FATTENING', 'DAIRY', 'HEIFER', 'GROWING', 'CALF', 'DRY_PREGNANT', 'DRY_OPEN'];

export const NUTRIENT_META: Record<NutrientKey, { labelBn: string; unitBn: string }> = {
  cp: { labelBn: 'প্রোটিন (CP)', unitBn: '% শুষ্ক খাবার' },
  tdn: { labelBn: 'শক্তি (TDN)', unitBn: '% শুষ্ক খাবার' },
  me: { labelBn: 'শক্তি (ME)', unitBn: 'MJ/কেজি শুষ্ক খাবার' },
  ndf: { labelBn: 'আঁশ (NDF)', unitBn: '% শুষ্ক খাবার' },
  ca: { labelBn: 'ক্যালসিয়াম', unitBn: '% শুষ্ক খাবার' },
  p: { labelBn: 'ফসফরাস', unitBn: '% শুষ্ক খাবার' },
};

export const PURPOSE_LABEL_BN: Record<FeedingPurpose, string> = {
  FATTENING: 'মোটাতাজা (মাংস)',
  DAIRY: 'দুধেল গাভী',
  HEIFER: 'বকনা (বাড়ন্ত স্ত্রী)',
  GROWING: 'বাড়ন্ত (ষাঁড়/বাছুর)',
  CALF: 'বাছুর (দুধ ছাড়ার পর)',
  DRY_PREGNANT: 'গর্ভবতী (দুধ বন্ধ)',
  DRY_OPEN: 'শুকনো (গর্ভবতী নয়)',
};

/** 1 kg TDN ~ 15.1 MJ ME (same factor as core/requirement.ts). */
const MJ_PER_KG_TDN = 15.1;

export const STANDARD_SOURCES: StandardSource[] = [
  {
    id: 'ACES-NRC-BEEF',
    title: 'Alabama Extension (ACES): Nutrient Requirements of Beef Cattle - Table 1, diet nutrient densities for growing/finishing cattle (NRC beef)',
    url: 'https://www.aces.edu/blog/topics/beef/nutrient-requirements-of-beef-cattle/',
    noteBn: 'মোটাতাজা/বাড়ন্ত গরুর TDN, CP, Ca, P: ওজন ৩০০–৬৫০ পাউন্ড, দৈনিক বৃদ্ধি ১–৩ পাউন্ড (০.৪৫–১.৩৬ কেজি)। একটি সারণিতে দুটি Ca সংখ্যায় ছাপার ভুল আছে, সেগুলো ধরা হয়নি।',
  },
  {
    id: 'MSD-DAIRY-2001',
    title: 'MSD/Merck Veterinary Manual: Feeding Guidelines for Large-Breed Dairy Cattle (NRC 2001 based)',
    url: 'https://www.msdvetmanual.com/multimedia/table/feeding-guidelines-for-large-breed-dairy-cattle',
    noteBn: 'দুধেল গাভী (প্রসব-পরবর্তী থেকে শেষ দিক), শুকনো, প্রসবের কাছাকাছি ও বকনার CP, NDF, Ca, P, ME/NEL (শুষ্ক খাবারের হিসাবে)।',
  },
  {
    id: 'MSD-HEIFER',
    title: 'MSD/Merck Veterinary Manual: Dietary Characteristics for Growing Replacement Heifers (700 kg mature weight)',
    url: 'https://www.msdvetmanual.com/multimedia/table/dietary-characteristics-for-growing-replacement-heifers-with-a-mature-body-weight-of-700-kg',
    noteBn: 'বকনার ওজন অনুযায়ী CP (ওজন ১১২→৫৬০ কেজিতে ১৯.৫%→১২.৭–১৩.৫%) ও ঘন-খাবার/ঘাসের ভাগ।',
  },
  {
    id: 'NRC-DAIRY-2001',
    title: 'NRC (2001) Nutrient Requirements of Dairy Cattle, 7th rev. ed. - requirement tables (copy: docs.ufpr.br)',
    url: 'https://docs.ufpr.br/~freitasjaf/artigos/nrc2001/tabelas.pdf',
    noteBn: 'NEL=০.০২৪৫×TDN−০.১২ সম্পর্ক ও বকনার সারণির কাঠামো। TDN↔শক্তি রূপান্তরে ব্যবহার।',
  },
  {
    id: 'NMSU-B118',
    title: 'NMSU Guide B-118: Management Considerations in Holstein Heifer Development',
    url: 'https://pubs.nmsu.edu/_b/B118/index.html',
    noteBn: 'বকনার খাবারে শক্তি ৬৪–৬৮% TDN।',
  },
  {
    id: 'DRYCOW-EXT',
    title: 'Dry-cow guidelines (Penn State/extension, core.ac.uk 228205858): CP not above 12-13% far-off, NDF at least 35-40%, Ca<100 g and P<45 g per day',
    url: 'https://core.ac.uk/download/228205858.pdf',
    noteBn: 'শুকনো গর্ভবতী গাভী: CP ১২–১৩% এর বেশি নয়, NDF অন্তত ৩৫–৪০%, Ca ও P-র দৈনিক সীমা।',
  },
  {
    id: 'KY-DRYCOW',
    title: 'University of Kentucky Extension: Proper transition cow nutrition (far-off dry: at least 12% CP, 0.60-0.63 Mcal NE/lb DM)',
    url: 'https://afs.ca.uky.edu/files/propertransitioncownutrition.pdf',
    noteBn: 'দূরের শুকনো গাভী: CP অন্তত ১২%, শক্তি ০.৬০–০.৬৩ Mcal NE/পাউন্ড।',
  },
  {
    id: 'OSU-BEEF-BASIC',
    title: 'Oregon State Extension: Basic nutrient requirements of beef cattle (example diet 10.4% CP, 59.5% TDN, 0.39% Ca, 0.21% P)',
    url: 'https://extension.oregonstate.edu/animals-livestock/beef/basic-nutrient-requirements-beef-cattle',
    noteBn: 'রক্ষণাবেক্ষণ-স্তরের উদাহরণ: CP ১০.৪%, TDN ৫৯.৫%, Ca ০.৩৯%, P ০.২১%।',
  },
  {
    id: 'PROJECT-ESTIMATE',
    title: 'প্রকল্পের আনুমানিক মান (উৎসের পরিসরের মাঝখানে গোল করা; সরাসরি কোনো সারণি থেকে নয়)',
    url: null,
    noteBn: 'যেখানে উৎসে সরাসরি সংখ্যা নেই, সেখানে নিকটতম সারণির মান থেকে গোল করে বসানো। অ্যাডমিন ও ডাক্তার মূল বই থেকে মিলিয়ে নেবেন।',
  },
];

const r1 = (v: number): number => Math.round(v * 10) / 10;

function row(
  nutrient: NutrientKey,
  min: number | null,
  ideal: number | null,
  max: number | null,
  sourceIds: string[],
  confidence: StandardConfidence,
  noteBn: string,
): StandardRow {
  return { nutrient, min, ideal, max, sourceIds, confidence, noteBn };
}

/** ME row derived from the TDN row (so the two energy rows never disagree). */
function meFrom(tdn: StandardRow): StandardRow {
  const f = (v: number | null): number | null => (v === null ? null : r1((v / 100) * MJ_PER_KG_TDN));
  return row('me', f(tdn.min), f(tdn.ideal), f(tdn.max), tdn.sourceIds, tdn.confidence, 'TDN থেকে হিসাব: ১ কেজি TDN ≈ ১৫.১ MJ ME');
}

function purposeStandard(purpose: FeedingPurpose, basisBn: string, cp: StandardRow, tdn: StandardRow, ndf: StandardRow, ca: StandardRow, p: StandardRow): PurposeStandard {
  return { purpose, labelBn: PURPOSE_LABEL_BN[purpose], basisBn, rows: [cp, tdn, meFrom(tdn), ndf, ca, p] };
}

export function defaultStandards(): NutrientStandardsConfig {
  const purposes: PurposeStandard[] = [
    purposeStandard(
      'FATTENING',
      'মোটাতাজা ষাঁড়/গরু, প্রায় ২৫০–৪০০ কেজি, দৈনিক বৃদ্ধি ০.৫–১.২ কেজি',
      row('cp', 10, 12, 15, ['ACES-NRC-BEEF'], 'SOURCED', 'ওজন ৫৫০–৭৭০ পাউন্ড, বৃদ্ধি ১–২.৫ পাউন্ডে CP প্রায় ৮.৬–১২.৬%; আদর্শ ১২% ধরা'),
      row('tdn', 58, 65, 78, ['ACES-NRC-BEEF'], 'SOURCED', 'বৃদ্ধি ০.৬৮–১.১৩ কেজি/দিনে TDN ৫৮.২–৬৮.৪%; ৭৫% এর বেশি হলে অ্যাসিডোসিসের ঝুঁকি, তাই সর্বোচ্চ ৭৮'),
      row('ndf', 28, 35, 50, ['MSD-DAIRY-2001', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'আঁশের ন্যূনতম ২৫–৩৩% (MSD); দেশি রেশনে ঘাস-খড় বেশি তাই ২৮–৫০ ধরা'),
      row('ca', 0.35, 0.45, 0.8, ['ACES-NRC-BEEF'], 'SOURCED', 'Ca ০.৩৫–০.৫২% (বৃদ্ধি ও ওজন অনুযায়ী)'),
      row('p', 0.2, 0.27, 0.45, ['ACES-NRC-BEEF'], 'SOURCED', 'P ০.১৮–০.২৭%; Ca:P প্রায় ১.৫–২:১ রাখা ভালো'),
    ),
    purposeStandard(
      'DAIRY',
      'দুধেল গাভী, প্রসবের পর থেকে শেষ দুধকাল, দিনে প্রায় ১৫–৩৫ কেজি দুধ',
      row('cp', 14, 16, 18.5, ['MSD-DAIRY-2001'], 'SOURCED', 'প্রসব-পরবর্তী ১৭–১৯.৫%, মাঝ ১৫.২%, শেষ ১৪.১%'),
      row('tdn', 62, 67, 72, ['MSD-DAIRY-2001', 'NRC-DAIRY-2001'], 'ESTIMATE', 'NEL ১.৩৬–১.৬১ Mcal/কেজি থেকে NRC সম্পর্কে TDN বের করা (প্রায় ৬১–৭১%)'),
      row('ndf', 28, 32, 45, ['MSD-DAIRY-2001'], 'SOURCED', 'ন্যূনতম NDF ২৫–৩৩% (দুধকালভেদে)'),
      row('ca', 0.55, 0.62, 1.0, ['MSD-DAIRY-2001'], 'SOURCED', 'দুধকালে Ca ০.৫৮–০.৬৪%'),
      row('p', 0.32, 0.37, 0.5, ['MSD-DAIRY-2001'], 'SOURCED', 'দুধকালে P ০.৩৫–০.৩৯%'),
    ),
    purposeStandard(
      'HEIFER',
      'বকনা (বাড়ন্ত স্ত্রী), প্রায় ১৫০–৩০০ কেজি',
      row('cp', 12, 14, 18, ['MSD-HEIFER', 'MSD-DAIRY-2001'], 'ESTIMATE', 'ওজন বাড়লে CP কমে: ২২৪ কেজিতে ১৫.৪%, ৩৩৬ কেজিতে ১৩.৬%, ৪২০ কেজিতে ১২.৭% (মাঝামাঝি ধরা)'),
      row('tdn', 60, 65, 72, ['NMSU-B118', 'MSD-HEIFER'], 'SOURCED', 'বকনার খাবারে ৬৪–৬৮% TDN'),
      row('ndf', 30, 35, 55, ['MSD-DAIRY-2001'], 'SOURCED', 'বকনার NDF ৩০–৩৩%'),
      row('ca', 0.4, 0.45, 0.8, ['MSD-DAIRY-2001'], 'SOURCED', 'বকনার Ca ০.৩৭–০.৪৪%'),
      row('p', 0.22, 0.3, 0.45, ['MSD-DAIRY-2001'], 'SOURCED', 'বকনার P ০.২১–০.৩২%'),
    ),
    purposeStandard(
      'GROWING',
      'বাড়ন্ত ষাঁড়/বাছুর (মোটাতাজা নয়), প্রায় ১৫০–৩০০ কেজি, দৈনিক বৃদ্ধি ০.৪–০.৮ কেজি',
      row('cp', 9.5, 11.5, 15, ['ACES-NRC-BEEF'], 'SOURCED', 'বৃদ্ধি ১–২ পাউন্ডে CP প্রায় ৮.৫–১৩%'),
      row('tdn', 55, 62, 72, ['ACES-NRC-BEEF'], 'SOURCED', 'বৃদ্ধি ০.৪৫–০.৯ কেজি/দিনে TDN ৫৩.৭–৬৩%'),
      row('ndf', 28, 38, 55, ['MSD-DAIRY-2001', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'আঁশ বেশি রাখার সুযোগ আছে, কারণ বৃদ্ধি কম'),
      row('ca', 0.35, 0.45, 0.8, ['ACES-NRC-BEEF'], 'SOURCED', 'Ca ০.৩০–০.৫২%'),
      row('p', 0.2, 0.27, 0.45, ['ACES-NRC-BEEF'], 'SOURCED', 'P ০.১৭–০.২৭%'),
    ),
    purposeStandard(
      'CALF',
      'দুধ ছাড়ানো বাছুর, প্রায় ৭০–১৫০ কেজি (৩ মাসের কম বয়সী বাছুর আলাদা নিয়মে)',
      row('cp', 15, 18, 22, ['MSD-HEIFER'], 'SOURCED', '১০০ কেজিতে CP ২১%, ১৫০ কেজিতে ২০%, ২০০ কেজিতে ১৮.৫%'),
      row('tdn', 65, 70, 78, ['NMSU-B118', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'ছোট বাছুরের ঘন শক্তি দরকার; ৬৪–৬৮% (বকনা) এর ওপরে ধরা'),
      row('ndf', 20, 28, 45, ['MSD-DAIRY-2001', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'ছোট বাছুরের পেট ছোট, তাই আঁশ কম'),
      row('ca', 0.45, 0.6, 1.0, ['MSD-DAIRY-2001', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'ছোট বাছুরের Ca একটু বেশি লাগে'),
      row('p', 0.25, 0.35, 0.5, ['MSD-DAIRY-2001', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'P ০.২৩–০.৩২% এর ওপরে ধরা'),
    ),
    purposeStandard(
      'DRY_PREGNANT',
      'গর্ভবতী গাভী, দুধ বন্ধ (প্রসবের ৬০ দিন আগে থেকে)',
      row('cp', 11, 12.5, 14.5, ['DRYCOW-EXT', 'KY-DRYCOW', 'MSD-DAIRY-2001'], 'SOURCED', 'দূরের শুকনো: অন্তত ১২%, ১২–১৩% এর বেশি নয়; প্রসবের কাছে ১৪%'),
      row('tdn', 57, 61, 66, ['KY-DRYCOW', 'NRC-DAIRY-2001'], 'ESTIMATE', 'NEL ১.৩২–১.৪৩ Mcal/কেজি থেকে TDN বের করা'),
      row('ndf', 35, 42, 55, ['DRYCOW-EXT'], 'SOURCED', 'শুকনো গাভীর রেশনে NDF অন্তত ৩৫–৪০%'),
      row('ca', 0.4, 0.45, 0.7, ['MSD-DAIRY-2001', 'DRYCOW-EXT'], 'SOURCED', 'Ca ০.৪৪–০.৪৮%; দিনে ১০০ গ্রামের বেশি নয়'),
      row('p', 0.22, 0.25, 0.35, ['MSD-DAIRY-2001', 'DRYCOW-EXT'], 'SOURCED', 'P ০.২২–০.২৫%; দিনে ৪৫ গ্রামের বেশি নয়'),
    ),
    purposeStandard(
      'DRY_OPEN',
      'শুকনো, গর্ভবতী নয়, রক্ষণাবেক্ষণের স্তর',
      row('cp', 9, 10.5, 13, ['OSU-BEEF-BASIC', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'রক্ষণাবেক্ষণ-স্তরের উদাহরণ ১০.৪%'),
      row('tdn', 52, 58, 65, ['OSU-BEEF-BASIC', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'রক্ষণাবেক্ষণ-স্তরের উদাহরণ ৫৯.৫%'),
      row('ndf', 35, 45, 65, ['DRYCOW-EXT', 'PROJECT-ESTIMATE'], 'ESTIMATE', 'বেশি আঁশ ঠিক আছে'),
      row('ca', 0.3, 0.39, 0.7, ['OSU-BEEF-BASIC'], 'SOURCED', 'উদাহরণ ০.৩৯%'),
      row('p', 0.18, 0.21, 0.35, ['OSU-BEEF-BASIC'], 'SOURCED', 'উদাহরণ ০.২১%'),
    ),
  ];
  return {
    version: 'STD-2026-11-29-1',
    status: 'CONFIRMED',
    confirmedAt: '2026-11-29T00:00:00.000Z',
    confirmedBy: 'OWNER_TEST',
    confirmNoteBn: 'মালিকের পরীক্ষামূলক কনফার্ম (২০২৬-১১-২৯)। উৎস-রেফারেন্স সংযুক্ত; মূল বই (NRC, ICAR) মিলিয়ে নেওয়া বাকি।',
    sources: STANDARD_SOURCES,
    purposes,
  };
}

// ---------------------------------------------------------------- validation / merge

export function validateStandards(cfg: NutrientStandardsConfig): string[] {
  const problems: string[] = [];
  const ids = new Set(cfg.sources.map((s) => s.id));
  const seen = new Set<string>();
  for (const p of cfg.purposes) {
    if (!STANDARD_PURPOSES.includes(p.purpose)) problems.push(`অজানা উদ্দেশ্য: ${p.purpose}`);
    if (seen.has(p.purpose)) problems.push(`${p.labelBn}: দুইবার আছে`);
    seen.add(p.purpose);
    const rowSeen = new Set<string>();
    for (const r of p.rows) {
      const where = `${p.labelBn} / ${NUTRIENT_META[r.nutrient]?.labelBn ?? r.nutrient}`;
      if (!STANDARD_NUTRIENTS.includes(r.nutrient)) problems.push(`${where}: অজানা পুষ্টি`);
      if (rowSeen.has(r.nutrient)) problems.push(`${where}: দুইবার আছে`);
      rowSeen.add(r.nutrient);
      const vals = [r.min, r.ideal, r.max];
      const cap = r.nutrient === 'me' ? 25 : 100;
      for (const v of vals) {
        if (v !== null && (!Number.isFinite(v) || v < 0 || v > cap)) problems.push(`${where}: মান ০ থেকে ${cap} এর মধ্যে হতে হবে`);
      }
      const present = vals.filter((v): v is number => v !== null);
      for (let i = 1; i < present.length; i += 1) {
        if (present[i]! < present[i - 1]! - 1e-9) {
          problems.push(`${where}: ন্যূনতম ≤ আদর্শ ≤ সর্বোচ্চ হতে হবে`);
          break;
        }
      }
      if (r.sourceIds.length === 0) problems.push(`${where}: অন্তত একটি উৎস দিতে হবে`);
      for (const id of r.sourceIds) if (!ids.has(id)) problems.push(`${where}: উৎস "${id}" তালিকায় নেই`);
    }
  }
  return problems;
}

/** Stored JSON -> config (defaults when nothing is stored or the stored shape is unusable). */
export function mergeStandards(stored: unknown): NutrientStandardsConfig {
  const base = defaultStandards();
  if (!stored || typeof stored !== 'object') return base;
  const s = stored as Partial<NutrientStandardsConfig>;
  if (!Array.isArray(s.purposes) || !Array.isArray(s.sources)) return base;
  const cfg: NutrientStandardsConfig = {
    version: typeof s.version === 'string' ? s.version : base.version,
    status: s.status === 'CONFIRMED' ? 'CONFIRMED' : 'DRAFT',
    confirmedAt: typeof s.confirmedAt === 'string' ? s.confirmedAt : null,
    confirmedBy: typeof s.confirmedBy === 'string' ? s.confirmedBy : null,
    confirmNoteBn: typeof s.confirmNoteBn === 'string' ? s.confirmNoteBn : null,
    sources: s.sources as StandardSource[],
    purposes: s.purposes as PurposeStandard[],
  };
  return validateStandards(cfg).length === 0 ? cfg : base;
}

// ---------------------------------------------------------------- comparison (ration vs standard)

export type NutritionState = 'LOW' | 'OK' | 'HIGH';

export interface NutritionRow {
  nutrient: NutrientKey;
  labelBn: string;
  unitBn: string;
  /** What THIS animal needs, as the engine computed it (same unit), when known. */
  requiredMin: number | null;
  requiredMax: number | null;
  stdMin: number | null;
  stdIdeal: number | null;
  stdMax: number | null;
  achieved: number;
  state: NutritionState;
  adviceBn: string;
  confidence: StandardConfidence;
  sourceIds: string[];
}

export interface NutritionComparison {
  purpose: FeedingPurpose;
  labelBn: string;
  basisBn: string;
  standardsVersion: string;
  confirmNoteBn: string | null;
  rows: NutritionRow[];
  /** Only the sources the rows use. */
  sources: StandardSource[];
  disclaimerBn: string;
}

const ADVICE: Record<NutrientKey, { LOW: string; HIGH: string }> = {
  cp: {
    LOW: 'প্রোটিন কম — সরিষার খৈল, সয়াবিন মিল বা ডালের ভুসির মতো প্রোটিনের খাবার বাড়ান',
    HIGH: 'প্রোটিন বেশি — খৈল কিছুটা কমান; অপচয় ও খরচ কমবে',
  },
  tdn: {
    LOW: 'শক্তি কম — ভুট্টা ভাঙ্গা, চালের কুঁড়া বা গমের ভুসির মতো শক্তির খাবার বাড়ান',
    HIGH: 'শক্তি বেশি — দানাদার কমিয়ে ঘাস-খড় বাড়ান (অ্যাসিডোসিসের ঝুঁকি)',
  },
  me: {
    LOW: 'শক্তি কম — ভুট্টা ভাঙ্গা, চালের কুঁড়া বা গমের ভুসির মতো শক্তির খাবার বাড়ান',
    HIGH: 'শক্তি বেশি — দানাদার কমিয়ে ঘাস-খড় বাড়ান (অ্যাসিডোসিসের ঝুঁকি)',
  },
  ndf: {
    LOW: 'আঁশ কম — ঘাস বা খড় বাড়ান; নইলে পেট ফাঁপা ও অ্যাসিডোসিসের ঝুঁকি',
    HIGH: 'আঁশ বেশি — পেট ভরে গেলেও শক্তি কমে; কিছু দানাদার বাড়ান',
  },
  ca: {
    LOW: 'ক্যালসিয়াম কম — ডাক্তারের পরামর্শে খনিজ মিশ্রণ বা চুনাপাথর দিন',
    HIGH: 'ক্যালসিয়াম বেশি — খনিজ মিশ্রণ কমান বা ঝুলিয়ে রাখা খনিজ ব্যবহার বন্ধ রাখুন',
  },
  p: {
    LOW: 'ফসফরাস কম — গমের ভুসি, চালের কুঁড়া বা ডাক্তারের পরামর্শে খনিজ মিশ্রণ দিন',
    HIGH: 'ফসফরাস বেশি — খনিজ মিশ্রণ কমান',
  },
};

const OK_BN = 'ঠিক আছে';
const eps = (v: number): number => Math.max(1e-6, Math.abs(v) * 1e-4);

export function compareWithStandards(
  nutrients: readonly NutrientReport[],
  purpose: FeedingPurpose,
  cfg: NutrientStandardsConfig,
): NutritionComparison | null {
  if (cfg.status !== 'CONFIRMED') return null;
  const std = cfg.purposes.find((p) => p.purpose === purpose);
  if (!std) return null;
  const rows: NutritionRow[] = [];
  for (const nutrient of STANDARD_NUTRIENTS) {
    const sr = std.rows.find((r) => r.nutrient === nutrient);
    const rep = nutrients.find((n) => n.nutrient === nutrient);
    if (!sr || !rep) continue;
    let state: NutritionState = 'OK';
    // This animal's OWN requirement (milk, weight, pregnancy) decides low / high; the standard band is the fallback when it has none.
    const lowLimit = rep.min ?? sr.min;
    const highLimit = rep.max ?? sr.max;
    if (lowLimit !== null && lowLimit !== undefined && rep.achieved < lowLimit - eps(lowLimit)) state = 'LOW';
    else if (highLimit !== null && highLimit !== undefined && rep.achieved > highLimit + eps(highLimit)) state = 'HIGH';
    rows.push({
      nutrient,
      labelBn: NUTRIENT_META[nutrient].labelBn,
      unitBn: NUTRIENT_META[nutrient].unitBn,
      requiredMin: rep.min ?? null,
      requiredMax: rep.max ?? null,
      stdMin: sr.min,
      stdIdeal: sr.ideal,
      stdMax: sr.max,
      achieved: rep.achieved,
      state,
      adviceBn: state === 'OK' ? OK_BN : ADVICE[nutrient][state],
      confidence: sr.confidence,
      sourceIds: sr.sourceIds,
    });
  }
  if (rows.length === 0) return null;
  const used = new Set(rows.flatMap((r) => r.sourceIds));
  return {
    purpose,
    labelBn: std.labelBn,
    basisBn: std.basisBn,
    standardsVersion: cfg.version,
    confirmNoteBn: cfg.confirmNoteBn,
    rows,
    sources: cfg.sources.filter((s) => used.has(s.id)),
    disclaimerBn: 'এটি সাধারণ নির্দেশিকা মান। নির্দিষ্ট প্রাণীর জন্য ওষুধ বা বিশেষ খাবার দেওয়ার আগে নিবন্ধিত ডাক্তারের পরামর্শ নিন।',
  };
}
