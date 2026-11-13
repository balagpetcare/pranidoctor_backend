/**
 * ICAR-NIANP (2013) "Nutrient Requirements of Cattle and Buffalo" — reference rows used to
 * calibrate and test the requirement calculator.
 *
 * PROVENANCE (be honest about it): the primary ICAR PDF could not be opened from here. These rows were
 * read from (a) the MANAGE (Govt. of India) e-book "Practical Dairy Animal Nutrition", which labels its
 * maintenance table "ICAR 2013", and (b) lecture slides (Dr. Muneendra Kumar, DUVASU) that cite
 * "ICAR-2013". The two sources agree where they overlap. Verification status per block is recorded below
 * so the admin reviewer can tick them off against the primary book.
 */
export type VerificationStatus = 'SECONDARY_TWO_SOURCES_AGREE' | 'SECONDARY_ONE_SOURCE' | 'NOT_FOUND';

export const ICAR_2013_SOURCES = [
  { id: 'MANAGE', url: 'https://www.manage.gov.in/publications/eBooks/Practical%20Dairy%20Animal%20Nutrition.pdf' },
  { id: 'DUVASU_SLIDES', url: 'https://www.slideshare.net/slideshow/food-and-fodder-of-cattle-and-buffalo-animal/280315527' },
] as const;

/** Maintenance, per animal per day (cattle). TDN kg, ME Mcal, CP g, DM kg. */
export const ICAR_MAINTENANCE = {
  status: 'SECONDARY_TWO_SOURCES_AGREE' as VerificationStatus,
  rows: [
    { bw: 300, dm: 6.48, tdn: 2.62, me: 9.47, cp: 351 },
    { bw: 400, dm: 8.64, tdn: 3.27, me: 11.82, cp: 436 },
    { bw: 500, dm: 10.8, tdn: 3.88, me: 14.04, cp: 515 },
    { bw: 600, dm: 12.96, tdn: 4.47, me: 16.15, cp: 591 },
    { bw: 700, dm: 15.12, tdn: 5.03, me: 18.19, cp: 663 },
  ],
};

/** Per kg of milk (cattle) by fat %. */
export const ICAR_MILK_PER_KG = {
  status: 'SECONDARY_TWO_SOURCES_AGREE' as VerificationStatus, // 4% row seen in both; 3/5/6% in MANAGE only
  rows: [
    { fat: 3, dm: 0.45, tdn: 0.29, me: 1.05, cp: 96 },
    { fat: 4, dm: 0.51, tdn: 0.33, me: 1.2, cp: 96 },
    { fat: 5, dm: 0.57, tdn: 0.37, me: 1.34, cp: 96 },
    { fat: 6, dm: 0.64, tdn: 0.41, me: 1.5, cp: 96 },
  ],
};

/** Foetal-growth ADD-ON for cattle by month of gestation. */
export const ICAR_PREGNANCY = {
  status: 'SECONDARY_ONE_SOURCE' as VerificationStatus, // DUVASU slides only
  rows: [
    { month: '6-7', dm: 0.85, tdn: 0.64, me: 2.3, cp: 169 },
    { month: '7-8', dm: 0.99, tdn: 0.74, me: 2.67, cp: 216 },
    { month: '8-9', dm: 1.13, tdn: 0.84, me: 3.05, cp: 263 },
  ],
  /** Month 9-10 is listed for buffalo only in what could be read; the cow row is an extrapolation. */
  note: 'Cow month 9-10 not found; the calculator extrapolates it and warns.',
  caPerDay: { before190d: 1, from190d: 10 },
  pPerDay: { before190d: 1.5, from190d: 6 },
};

/** Total requirement (maintenance + gain) of young growing cattle; only 70 and 100 kg rows were readable. */
export const ICAR_GROWTH = {
  status: 'SECONDARY_ONE_SOURCE' as VerificationStatus,
  rows: [
    { bw: 70, adg: 0.2, dm: 1.6, tdn: 1.04, me: 3.76, cp: 263 },
    { bw: 70, adg: 0.3, dm: 1.8, tdn: 1.16, me: 4.19, cp: 335 },
    { bw: 70, adg: 0.4, dm: 1.8, tdn: 1.28, me: 4.63, cp: 406 },
    { bw: 100, adg: 0.2, dm: 2.9, tdn: 1.33, me: 4.78, cp: 288 },
    { bw: 100, adg: 0.3, dm: 2.9, tdn: 1.46, me: 5.28, cp: 357 },
    { bw: 100, adg: 0.4, dm: 3.0, tdn: 1.61, me: 5.8, cp: 423 },
    { bw: 100, adg: 0.5, dm: 3.1, tdn: 1.75, me: 6.32, cp: 487 },
    { bw: 100, adg: 0.6, dm: 3.1, tdn: 1.9, me: 6.84, cp: 549 },
  ],
  /** Heavier growing / fattening cattle: NOT found for ICAR 2013 — NRC beef equations are used instead. */
  heavierStatus: 'NOT_FOUND' as VerificationStatus,
};

/** Independent Indian meta-analysis (24 feeding trials, lactating crossbred/indigenous cattle) — cross-check only. */
export const INDIAN_META_ANALYSIS = {
  source: 'koreascience.kr JAKO200410103463245 (Asian-Aust. J. Anim. Sci. 2004)',
  maintenanceMeKjPerMetabolicKg: 598,
  maintenanceCpGPerMetabolicKg: 6.27,
  milkMeKjPerKgFcm: 5023,
  milkCpGPerKgFcm: 82,
};
