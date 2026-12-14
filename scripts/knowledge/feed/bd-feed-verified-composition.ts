/**
 * Feed ingredient composition cross-checked against Feedipedia (INRA / CIRAD / AFZ / FAO feed tables),
 * accessed 2026-11-17. Every value is on a dry-matter basis except `dmPercent` (% of as-fed weight).
 *
 *  - Ca / P: Feedipedia g/kg DM ÷ 10 → % of DM.
 *  - ME: Feedipedia "ME ruminants" (MJ/kg DM; mostly an equation-derived average — noted by Feedipedia itself).
 *  - TDN is DERIVED from ME (NRC: ME = 0.82 × DE and DE[Mcal] = 0.04409 × TDN%), see `tdnFromMe`.
 *  - evidence 'VERIFIED' = the table is for this very feed. 'PROXY' = nearest table (stated in `note`).
 *
 * Ingredients that are NOT listed here keep 'EVIDENCE:UNVERIFIED' and are never offered by the formulation engine.
 */

/** MJ ME / kg DM → TDN % of DM. 0.82 × 0.04409 Mcal × 4.184 MJ/Mcal = 0.1513 MJ ME per TDN %. */
export const MJ_ME_PER_TDN_PERCENT = 0.82 * 0.04409 * 4.184;
export const tdnFromMe = (meMjPerKgDm: number): number => Math.round((meMjPerKgDm / MJ_ME_PER_TDN_PERCENT) * 10) / 10;

export type Evidence = 'VERIFIED' | 'PROXY';

export interface VerifiedComposition {
  evidence: Evidence;
  /** Feedipedia table node id(s). */
  nodes: number[];
  /** Plain-language description of the table used (and what is approximate). */
  note: string;
  dmPercent: number;
  cpPercent: number;
  ndfPercent?: number;
  adfPercent?: number;
  caPercent: number;
  pPercent: number;
  /** MJ ME / kg DM */
  meValueMjPerKg: number;
  titleBn?: string;
  titleEn?: string;
  localNamesBn?: string[];
  localNamesEn?: string[];
}

export const ACCESSED = '2026-11-17';

export const VERIFIED_COMPOSITION: Record<string, VerifiedComposition> = {
  BD_RICE_STRAW: { evidence: 'VERIFIED', nodes: [11646], note: 'Rice straw', dmPercent: 92.8, cpPercent: 4.2, ndfPercent: 69.1, adfPercent: 42.4, caPercent: 0.29, pPercent: 0.09, meValueMjPerKg: 5.8 },
  BD_NAPIER_GRASS: { evidence: 'VERIFIED', nodes: [12365], note: 'Elephant (napier) grass, aerial part, fresh — composition varies strongly with regrowth age', dmPercent: 17.9, cpPercent: 9.7, ndfPercent: 71.5, adfPercent: 42.5, caPercent: 0.36, pPercent: 0.29, meValueMjPerKg: 8.2 },
  BD_MAIZE_SILAGE: { evidence: 'VERIFIED', nodes: [12871], note: 'Maize silage, DM 30–35%', dmPercent: 32.5, cpPercent: 6.9, ndfPercent: 44.3, adfPercent: 23.3, caPercent: 0.19, pPercent: 0.17, meValueMjPerKg: 10.8 },
  BD_RICE_BRAN: {
    evidence: 'PROXY', nodes: [11639],
    note: 'Table = DEFATTED rice bran, fibre <11% (de-oiled rice bran, DORB) — not full-fat bran. Priced as DORB.',
    dmPercent: 89.7, cpPercent: 16.0, ndfPercent: 26.6, adfPercent: 12.5, caPercent: 0.08, pPercent: 1.21, meValueMjPerKg: 11.4,
    titleBn: 'ডি-অয়েল্ড চালের কুঁড়া (DORB)', titleEn: 'De-oiled Rice Bran (DORB)',
    localNamesBn: ['ডি-অয়েল্ড চালের কুঁড়া', 'চালের কুঁড়া', 'DORB'], localNamesEn: ['De-oiled Rice Bran', 'DORB', 'Defatted Rice Bran'],
  },
  BD_WHEAT_BRAN: { evidence: 'VERIFIED', nodes: [12751], note: 'Wheat bran', dmPercent: 87.0, cpPercent: 17.3, ndfPercent: 45.2, adfPercent: 13.4, caPercent: 0.14, pPercent: 1.11, meValueMjPerKg: 11.0 },
  BD_MAIZE_BROKEN: { evidence: 'VERIFIED', nodes: [11665], note: 'Maize grain, Asia & Australasia', dmPercent: 87.2, cpPercent: 9.7, ndfPercent: 13.2, adfPercent: 4.4, caPercent: 0.07, pPercent: 0.34, meValueMjPerKg: 13.5 },
  BD_MOLASSES: { evidence: 'VERIFIED', nodes: [12341], note: 'Sugarcane molasses (no NDF/ADF — sugar, treated as fibre-free)', dmPercent: 73.0, cpPercent: 5.5, caPercent: 0.92, pPercent: 0.07, meValueMjPerKg: 9.6 },
  BD_MUSTARD_CAKE: { evidence: 'PROXY', nodes: [12502], note: 'PROXY: rapeseed meal, 00 type, oil >5%, mechanical extraction (Bangladeshi mustard khoil is a similar expeller cake, but glucosinolates are higher — keep inclusion limits)', dmPercent: 92.0, cpPercent: 33.7, ndfPercent: 29.3, adfPercent: 19.5, caPercent: 0.82, pPercent: 1.19, meValueMjPerKg: 13.1 },
  BD_SOYBEAN_MEAL: { evidence: 'VERIFIED', nodes: [26068], note: 'Soybean meal, type 48 and similar', dmPercent: 88.0, cpPercent: 52.6, ndfPercent: 14.2, adfPercent: 8.4, caPercent: 0.38, pPercent: 0.71, meValueMjPerKg: 13.3 },
  BD_SESAME_CAKE: { evidence: 'VERIFIED', nodes: [12577], note: 'Sesame meal, mechanical extraction', dmPercent: 92.8, cpPercent: 44.9, ndfPercent: 24.6, adfPercent: 13.5, caPercent: 1.97, pPercent: 1.26, meValueMjPerKg: 12.5 },
  BD_FISH_MEAL: { evidence: 'PROXY', nodes: [11686], note: 'PROXY: fish meal 40–50% protein (Bangladeshi dry-fish meal varies widely in protein and ash)', dmPercent: 90.8, cpPercent: 49.4, caPercent: 9.02, pPercent: 4.43, meValueMjPerKg: 11.4 },
  BD_WHEAT_STRAW: { evidence: 'VERIFIED', nodes: [12758], note: 'Wheat straw', dmPercent: 91.0, cpPercent: 4.2, ndfPercent: 77.5, adfPercent: 50.0, caPercent: 0.48, pPercent: 0.07, meValueMjPerKg: 6.8 },
  BD_SUGARCANE_TOPS: { evidence: 'VERIFIED', nodes: [12654], note: 'Sugarcane tops, fresh', dmPercent: 26.8, cpPercent: 4.9, ndfPercent: 67.7, adfPercent: 39.2, caPercent: 0.28, pPercent: 0.12, meValueMjPerKg: 8.0 },
  BD_WATER_HYACINTH: { evidence: 'VERIFIED', nodes: [12732], note: 'Water hyacinth, aerial part, fresh (accumulates metals from polluted water — keep the inclusion cap)', dmPercent: 8.1, cpPercent: 13.5, ndfPercent: 64.7, adfPercent: 33.8, caPercent: 1.13, pPercent: 0.30, meValueMjPerKg: 7.1 },
  BD_COCONUT_CAKE: { evidence: 'VERIFIED', nodes: [11997], note: 'Coconut (copra) oil meal, expeller extraction', dmPercent: 91.5, cpPercent: 22.4, ndfPercent: 54.7, adfPercent: 28.7, caPercent: 0.12, pPercent: 0.58, meValueMjPerKg: 12.8 },
  BD_GROUNDNUT_CAKE: { evidence: 'VERIFIED', nodes: [12159], note: 'Peanut meal, oil >5% — aflatoxin risk: use only clean, dry, mould-free cake', dmPercent: 92.3, cpPercent: 49.1, ndfPercent: 18.1, adfPercent: 9.9, caPercent: 0.12, pPercent: 0.63, meValueMjPerKg: 14.0 },
};

/** Ingredients that are new to the seed (not in the original 24). */
export const VERIFIED_NEW_INGREDIENTS = [
  {
    ingredientCode: 'BD_NATIVE_GRASS',
    localNamesBn: ['দেশি কাঁচা ঘাস', 'দেশীয় ঘাস', 'দেশি ঘাস', 'মাঠের ঘাস'],
    localNamesEn: ['Native green grass', 'Local field grass'],
    titleBn: 'দেশি কাঁচা ঘাস',
    titleEn: 'Native green grass (mixed local field grass), fresh',
    // Same nutrient values as the ordinary field grass (BD_BERMUDA_GRASS proxy).
    dmPercent: 31.3, cpPercent: 9.8, ndfPercent: 66.7, adfPercent: 36.7, caPercent: 0.45, pPercent: 0.22, meValueMjPerKg: 8.1,
    tdnPercent: tdnFromMe(8.1),
    bdAvailability: 'WIDELY_AVAILABLE' as const,
    priceVolatility: 'STABLE' as const,
    maxInclusions: [],
    avgPriceBdtPerKg: 0,
    sourceAttributions: [`EVIDENCE:PROXY`, `Same nutrient values as ordinary grass (Feedipedia node 11847 Bermuda grass fresh, proxy for mixed local field grass)`, `ACCESSED:${ACCESSED}`],
  },
  {
    ingredientCode: 'BD_PARA_GRASS',
    localNamesBn: ['পারা ঘাস', 'para ঘাস'],
    localNamesEn: ['Para Grass', 'Brachiaria mutica'],
    titleBn: 'পারা ঘাস',
    titleEn: 'Para Grass',
    dmPercent: 27.7,
    cpPercent: 8.4,
    ndfPercent: 72.3,
    adfPercent: 41.7,
    caPercent: 0.34,
    pPercent: 0.24,
    meValueMjPerKg: 7.8,
    tdnPercent: tdnFromMe(7.8),
    bdAvailability: 'SEASONALLY_AVAILABLE' as const,
    priceVolatility: 'MODERATE' as const,
    maxInclusions: [],
    /** No catalogue price on purpose: the engine uses FeedPriceMain / the farmer's own price only. */
    avgPriceBdtPerKg: 0,
    sourceAttributions: [`EVIDENCE:VERIFIED`, `Feedipedia node 12427 — Para grass (Brachiaria mutica), aerial part, fresh`, `ACCESSED:${ACCESSED}`],
  },
  ...[
    {
      ingredientCode: 'BD_WHEAT_GRAIN', localNamesBn: ['গম', 'গম ভাঙা', 'গমের দানা'], localNamesEn: ['Wheat grain', 'Crushed wheat'], titleBn: 'গম (ভাঙা)', titleEn: 'Wheat Grain',
      dmPercent: 87.0, cpPercent: 12.6, ndfPercent: 13.9, adfPercent: 3.6, caPercent: 0.07, pPercent: 0.36, meValueMjPerKg: 13.1,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'MODERATE' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 30, reason: 'Rapidly fermentable starch — acidosis risk; grind coarsely' }],
      source: 'Feedipedia node 12754 — Wheat grain',
    },
    {
      ingredientCode: 'BD_BROKEN_RICE', localNamesBn: ['ভাঙা চাল', 'চালের খুদ', 'খুদ'], localNamesEn: ['Broken rice', 'Rice brokens'], titleBn: 'ভাঙা চাল / খুদ', titleEn: 'Broken Rice',
      dmPercent: 87.5, cpPercent: 9.0, ndfPercent: 6.2, adfPercent: 2.1, caPercent: 0.05, pPercent: 0.28, meValueMjPerKg: 13.4,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'MODERATE' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 30, reason: 'Very high starch — acidosis risk' }],
      source: 'Feedipedia node 24397 — Broken rice',
    },
    {
      ingredientCode: 'BD_MAIZE_BRAN', localNamesBn: ['ভুট্টার ভুসি', 'কর্ন ব্রান'], localNamesEn: ['Maize bran', 'Corn bran'], titleBn: 'ভুট্টার ভুসি', titleEn: 'Maize Bran',
      dmPercent: 88.7, cpPercent: 11.9, ndfPercent: 44.2, adfPercent: 14.5, caPercent: 0.47, pPercent: 0.34, meValueMjPerKg: 11.0,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'MODERATE' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 35, reason: 'Check for mould/aflatoxin; keep a roughage base' }],
      source: 'Feedipedia node 12280 — Maize bran (Ca value as listed; check against the local product)',
    },
    {
      ingredientCode: 'BD_SORGHUM_GREEN', localNamesBn: ['জোয়ার', 'সবুজ জোয়ার', 'জোয়ার ঘাস'], localNamesEn: ['Sorghum fodder', 'Green sorghum'], titleBn: 'জোয়ার (সবুজ ঘাস)', titleEn: 'Sorghum, aerial part, fresh',
      dmPercent: 28.1, cpPercent: 8.2, ndfPercent: 57.9, adfPercent: 35.0, caPercent: 0.41, pPercent: 0.2, meValueMjPerKg: 8.8,
      bdAvailability: 'SEASONALLY_AVAILABLE' as const, priceVolatility: 'MODERATE' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 40, reason: 'Prussic acid (HCN)/nitrate risk in young or drought-stressed sorghum — feed only after ~60 cm or wilted' }],
      source: 'Feedipedia node 12619 — Sorghum, aerial part, fresh',
    },
    {
      ingredientCode: 'BD_MAIZE_GREEN', localNamesBn: ['সবুজ ভুট্টা গাছ', 'ভুট্টার ঘাস', 'ভুট্টা ফডার'], localNamesEn: ['Green maize fodder', 'Maize green forage'], titleBn: 'সবুজ ভুট্টা (ফডার)', titleEn: 'Maize, aerial part, fresh',
      dmPercent: 23.3, cpPercent: 7.9, ndfPercent: 63.2, adfPercent: 31.3, caPercent: 0.36, pPercent: 0.21, meValueMjPerKg: 9.6,
      bdAvailability: 'SEASONALLY_AVAILABLE' as const, priceVolatility: 'MODERATE' as const,
      maxInclusions: [],
      source: 'Feedipedia node 22236 — Maize, aerial part, fresh',
    },
    {
      ingredientCode: 'BD_BERMUDA_GRASS', localNamesBn: ['দূর্বা ঘাস', 'মাঠের ঘাস', 'দুর্বা'], localNamesEn: ['Bermuda grass', 'Durba', 'Field grass'], titleBn: 'দূর্বা / মাঠের ঘাস', titleEn: 'Bermuda grass (Cynodon dactylon), aerial part, fresh',
      dmPercent: 31.3, cpPercent: 9.8, ndfPercent: 66.7, adfPercent: 36.7, caPercent: 0.45, pPercent: 0.22, meValueMjPerKg: 8.1,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'STABLE' as const,
      maxInclusions: [],
      source: 'Feedipedia node 11847 — Bermuda grass fresh (PROXY for mixed local field grass; quality varies by season)',
      evidence: 'PROXY' as const,
    },
    {
      ingredientCode: 'BD_DDGS', localNamesBn: ['ডিডিজিএস', 'ভুট্টার ডিস্টিলার্স গ্রেইন'], localNamesEn: ['Maize DDGS'], titleBn: 'ডিডিজিএস (ভুট্টার ডিস্টিলার্স গ্রেইন)', titleEn: 'Maize distillers dried grains with solubles',
      dmPercent: 89.0, cpPercent: 29.5, ndfPercent: 34.2, adfPercent: 13.6, caPercent: 0.16, pPercent: 0.79, meValueMjPerKg: 14.2,
      bdAvailability: 'SEASONALLY_AVAILABLE' as const, priceVolatility: 'HIGH' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 25, reason: 'Fat and sulphur load; high phosphorus' }],
      source: 'Feedipedia node 12282 — Maize distillers dried grains and solubles',
    },
    {
      ingredientCode: 'BD_RICE_POLISH', localNamesBn: ['চালের পলিশ', 'চালের কুঁড়া (লাল/অটো)', 'কুড়া'], localNamesEn: ['Rice polish', 'Full-fat rice bran'], titleBn: 'চালের পলিশ / কুঁড়া', titleEn: 'Rice bran, fibre < 4% (stands in for rice polish)',
      dmPercent: 90.0, cpPercent: 14.2, ndfPercent: 12.4, adfPercent: 3.2, caPercent: 0.06, pPercent: 1.39, meValueMjPerKg: 15.8, tdnCap: 85,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'MODERATE' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 30, reason: 'Oil ~13% — rancidity and rumen fat limit; check for rice-hull adulteration' }],
      source: 'Feedipedia node 11642 — Rice bran, fibre < 4% (equation ME overstates energy for oily bran, so TDN is capped at 85%)',
      evidence: 'PROXY' as const,
    },
    {
      ingredientCode: 'BD_CHICKPEA_HUSK', localNamesBn: ['ছোলার ভুসি', 'ছোলার খোসা'], localNamesEn: ['Chickpea husk', 'Gram bran'], titleBn: 'ছোলার ভুসি / খোসা', titleEn: 'Chickpea pod husks',
      dmPercent: 87.3, cpPercent: 6.2, ndfPercent: 67.1, adfPercent: 59.0, meValueMjPerKg: 8.6,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'MODERATE' as const,
      maxInclusions: [],
      source: 'Feedipedia node 17367 — Chickpea pod husks (one sample, gas-production ME; stands in for gram bran; Ca/P not listed)',
      evidence: 'PROXY' as const,
    },
    {
      ingredientCode: 'BD_FEED_ACI_CATTLE', localNamesBn: ['এসিআই গরুর ফিড'], localNamesEn: ['ACI cattle feed'], titleBn: 'এসিআই গরুর ফিড', titleEn: 'ACI cattle feed',
      dmPercent: 90.72, cpPercent: 17.39, ndfPercent: 31.13, adfPercent: 20.02, meValueMjPerKg: 11.52,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'HIGH' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 70, reason: 'Compound concentrate — keep a roughage base' }],
      source: 'Kamal et al. 2020, SAARC J. Agric. 18(1):197-208 (doi 10.3329/sja.v18i1.48393) — sample analysed value (label CP 18%); ME calculated, converted from kcal/kg at 239; batches and current formulas differ, so use the bag label via "add my feed" when it differs',
      evidence: 'PROXY' as const,
    },
    {
      ingredientCode: 'BD_FEED_PROVITA_CATTLE', localNamesBn: ['প্রভিটা গরুর ফিড'], localNamesEn: ['Provita cattle feed'], titleBn: 'প্রভিটা গরুর ফিড', titleEn: 'Provita cattle feed',
      dmPercent: 90.97, cpPercent: 20.72, ndfPercent: 32.92, adfPercent: 20.94, meValueMjPerKg: 11.26,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'HIGH' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 70, reason: 'Compound concentrate — keep a roughage base' }],
      source: 'Kamal et al. 2020, SAARC J. Agric. 18(1):197-208 (doi 10.3329/sja.v18i1.48393) — sample analysed value (label CP 17%); ME calculated, converted from kcal/kg at 239; batches and current formulas differ, so use the bag label via "add my feed" when it differs',
      evidence: 'PROXY' as const,
    },
    {
      ingredientCode: 'BD_FEED_LALTEER_CATTLE', localNamesBn: ['লাল তীর গরুর ফিড'], localNamesEn: ['Lal Teer cattle feed'], titleBn: 'লাল তীর গরুর ফিড', titleEn: 'Lal Teer cattle feed',
      dmPercent: 90.24, cpPercent: 14.89, ndfPercent: 33.11, adfPercent: 21.96, meValueMjPerKg: 11.49,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'HIGH' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 70, reason: 'Compound concentrate — keep a roughage base' }],
      source: 'Kamal et al. 2020, SAARC J. Agric. 18(1):197-208 (doi 10.3329/sja.v18i1.48393) — sample analysed value (label CP 15%); ME calculated, converted from kcal/kg at 239; batches and current formulas differ, so use the bag label via "add my feed" when it differs',
      evidence: 'PROXY' as const,
    },
    {
      ingredientCode: 'BD_FEED_FRESH_CATTLE', localNamesBn: ['ফ্রেশ গরুর ফিড'], localNamesEn: ['Fresh cattle feed'], titleBn: 'ফ্রেশ গরুর ফিড', titleEn: 'Fresh cattle feed',
      dmPercent: 91.04, cpPercent: 17.66, ndfPercent: 33.08, adfPercent: 17.66, meValueMjPerKg: 11.95,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'HIGH' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 70, reason: 'Compound concentrate — keep a roughage base' }],
      source: 'Kamal et al. 2020, SAARC J. Agric. 18(1):197-208 (doi 10.3329/sja.v18i1.48393) — sample analysed value (label CP 18%); ME calculated, converted from kcal/kg at 239; batches and current formulas differ, so use the bag label via "add my feed" when it differs',
      evidence: 'PROXY' as const,
    },
    {
      ingredientCode: 'BD_FEED_INDEX_CATTLE', localNamesBn: ['ইনডেক্স গরুর ফিড'], localNamesEn: ['Index cattle feed'], titleBn: 'ইনডেক্স গরুর ফিড', titleEn: 'Index cattle feed',
      dmPercent: 92.79, cpPercent: 18.03, ndfPercent: 31.94, adfPercent: 22.91, meValueMjPerKg: 12.04,
      bdAvailability: 'WIDELY_AVAILABLE' as const, priceVolatility: 'HIGH' as const,
      maxInclusions: [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 70, reason: 'Compound concentrate — keep a roughage base' }],
      source: 'Kamal et al. 2020, SAARC J. Agric. 18(1):197-208 (doi 10.3329/sja.v18i1.48393) — sample analysed value (label CP 18%); ME calculated, converted from kcal/kg at 239; batches and current formulas differ, so use the bag label via "add my feed" when it differs',
      evidence: 'PROXY' as const,
    },
  ].map((x) => ({
    ingredientCode: x.ingredientCode, localNamesBn: x.localNamesBn, localNamesEn: x.localNamesEn, titleBn: x.titleBn, titleEn: x.titleEn,
    dmPercent: x.dmPercent, cpPercent: x.cpPercent, ndfPercent: x.ndfPercent, adfPercent: x.adfPercent, caPercent: x.caPercent, pPercent: x.pPercent,
    meValueMjPerKg: x.meValueMjPerKg, tdnPercent: Math.min(tdnFromMe(x.meValueMjPerKg), 'tdnCap' in x ? x.tdnCap : 100),
    bdAvailability: x.bdAvailability, priceVolatility: x.priceVolatility, avgPriceBdtPerKg: 0, maxInclusions: x.maxInclusions,
    sourceAttributions: [`EVIDENCE:${'evidence' in x ? x.evidence : 'VERIFIED'}`, x.source, `ACCESSED:${ACCESSED}`],
  })),
];

/** Applies the verified composition (if any) to a seed entry; otherwise marks it UNVERIFIED. */
export function applyVerifiedComposition<T extends { ingredientCode: string; sourceAttributions: string[] }>(item: T): T {
  const v = VERIFIED_COMPOSITION[item.ingredientCode];
  if (!v) {
    const keep = item.sourceAttributions.filter((s) => !s.startsWith('EVIDENCE:'));
    return { ...item, sourceAttributions: [...keep, 'EVIDENCE:UNVERIFIED'] };
  }
  const { evidence, nodes, note, titleBn, titleEn, localNamesBn, localNamesEn, ...fields } = v;
  return {
    ...item,
    ...fields,
    tdnPercent: tdnFromMe(v.meValueMjPerKg),
    ...(titleBn ? { titleBn } : {}),
    ...(titleEn ? { titleEn } : {}),
    ...(localNamesBn ? { localNamesBn } : {}),
    ...(localNamesEn ? { localNamesEn } : {}),
    sourceAttributions: [
      `EVIDENCE:${evidence}`,
      `Feedipedia node ${nodes.join(',')} — ${note}`,
      `ACCESSED:${ACCESSED}`,
    ],
  };
}
