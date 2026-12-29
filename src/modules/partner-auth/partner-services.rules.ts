import { grantedServiceRoles, type PartnerRole } from './partner-roles.js';
import { PET_SPECIES, PET_SPECIES_LABEL_BN, PET_SPECIES_LABEL_EN } from './service-modes.rules.js';
import { isBirdSpecies } from '../service-flow/bird-species.catalog.js';
import {
  BOOKING_SPECIES, GROUP_CODE_SPECIES, canTreat, isGroupCode, offeringCoversSpecies, type GroupCode,
} from '../service-flow/policy.rules.js';

export { GROUP_CODE_SPECIES, isGroupCode, type GroupCode };

export type ServiceMode =
  | 'ONLINE_CONSULTATION'
  | 'HOME_VISIT'
  | 'CLINIC_VISIT'
  | 'EMERGENCY'
  | 'FIELD_SERVICE';

/** Fine-grained species that a group code stands for. */
export function groupMembersSpecies(group: GroupCode): string[] {
  switch (group) {
    case 'cattle_goat': return ['cow', 'goat'];
    case 'poultry_duck': return ['hen', 'duck'];
    case 'pet': return [...PET_SPECIES];
  }
}

/** Proposed fine-grained species for a legacy group-code offering: the
 *  intersection of the group's members with the doctor's approved species.
 *  No guessing happens here — the doctor confirms in the partner app. */
export function splitSpeciesProposal(group: GroupCode, allowedSpecies: readonly string[]): string[] {
  const members = groupMembersSpecies(group);
  const allowed = new Set([...allowedSpecies, ...gigSpeciesFor(allowedSpecies)]);
  return members.filter((s) => allowed.has(s));
}

export type CatalogLite = {
  providerKinds: string[];
  species: string[];
  minPriceBdt: number | null;
  maxPriceBdt: number | null;
  isActive: boolean;
};

/** Species a partner may offer services for: doctors follow their approved tracks, others the field species. */
export function allowedSpeciesFor(
  role: PartnerRole,
  activeTrackSpecies: readonly string[],
): string[] {
  if (role === 'DOCTOR') return [...activeTrackSpecies];
  return ['cattle_goat', 'poultry_duck'];
}

const SPECIES_LABEL: Readonly<Record<string, readonly [string, string]>> = {
  cow: ['গরু', 'Cow'], goat: ['ছাগল', 'Goat'], hen: ['মুরগি', 'Chicken'], duck: ['হাঁস', 'Duck'],
  ...Object.fromEntries(PET_SPECIES.map((s) => [s, [PET_SPECIES_LABEL_BN[s], PET_SPECIES_LABEL_EN[s]] as const])),
};

export function speciesLabelBn(code: string): string {
  return SPECIES_LABEL[code]?.[0] ?? code;
}

export function speciesLabelEn(code: string): string {
  return SPECIES_LABEL[code]?.[1] ?? code;
}

/** Exact species a doctor may price one by one: every bookable species inside an approved
 *  track. The generic "bird" placeholder is left out because gigs name the bird itself. */
export function gigSpeciesFor(allowedSpecies: readonly string[]): string[] {
  return BOOKING_SPECIES.filter((s) => s !== 'bird' && canTreat(allowedSpecies, s));
}

/** Exact species a doctor may offer `item` for. */
export function catalogGigSpecies(item: Pick<CatalogLite, 'species'>, allowedSpecies: readonly string[]): string[] {
  return gigSpeciesFor(allowedSpecies).filter((s) => offeringCoversSpecies(item.species, s));
}

/** Whether the partner's role (incl. inherited services) and tracks can use a catalog item. */
export function catalogUsable(item: CatalogLite, role: PartnerRole, allowedSpecies: readonly string[]): boolean {
  if (!item.isActive) return false;
  const kinds = grantedServiceRoles(role) as string[];
  if (!item.providerKinds.some((k) => kinds.includes(k))) return false;
  const allowed = (s: string) => allowedSpecies.includes(s) ||
    (s === 'bird' && allowedSpecies.some(isBirdSpecies));
  if (!item.species.some(allowed)) return false;
  // A pet service aimed at specific pet species (cat, dog, ...) needs the doctor approved for each of them.
  const petSubs = item.species.filter((s) => (PET_SPECIES as readonly string[]).includes(s));
  return petSubs.every(allowed);
}

/** Species an offering created from `item` will carry. */
export function offeringSpeciesFromCatalog(item: CatalogLite, allowedSpecies: readonly string[]): string[] {
  return [...new Set(item.species.flatMap((s) => {
    if (allowedSpecies.includes(s)) return [s];
    return s === 'bird' ? allowedSpecies.filter(isBirdSpecies) : [];
  }))];
}

export type PriceCheck = { ok: true } | { ok: false; message: string };

export function checkPrice(item: Pick<CatalogLite, 'minPriceBdt' | 'maxPriceBdt'>, price: number): PriceCheck {
  if (!Number.isFinite(price) || price < 0) return { ok: false, message: 'দাম সঠিক নয়।' };
  if (item.minPriceBdt !== null && price < item.minPriceBdt) {
    return { ok: false, message: `সর্বনিম্ন দাম ${item.minPriceBdt} টাকা।` };
  }
  if (item.maxPriceBdt !== null && price > item.maxPriceBdt) {
    return { ok: false, message: `সর্বোচ্চ দাম ${item.maxPriceBdt} টাকা।` };
  }
  return { ok: true };
}

/** Custom services may only target species the partner is approved for. */
export function customSpeciesAllowed(
  species: readonly string[],
  allowedSpecies: readonly string[],
): PriceCheck {
  if (species.length === 0) return { ok: false, message: 'কোন প্রাণীর জন্য সেবা তা বেছে নিন।' };
  const bad = species.filter((s) => !allowedSpecies.includes(s));
  if (bad.length > 0) return { ok: false, message: 'যে প্রাণীর জন্য আপনি অনুমোদিত নন, তার সেবা যোগ করা যাবে না।' };
  return { ok: true };
}

export const FEE_MAX_BDT = 100000;

export type FeeInput = {
  onlineFeeBdt?: number | null | undefined;
  emergencyFeeBdt?: number | null | undefined;
  visitFeeBdt?: number | null | undefined;
  acceptsOnlineConsultation?: boolean | undefined;
  acceptsEmergency?: boolean | undefined;
};

/** A switched-on channel no longer needs a profile fee: fees live on offerings only. */
export function checkFees(current: FeeInput, patch: FeeInput): PriceCheck {
  const merged = { ...current, ...patch };
  for (const key of ['onlineFeeBdt', 'emergencyFeeBdt', 'visitFeeBdt'] as const) {
    const v = merged[key];
    if (v !== null && v !== undefined && (!Number.isFinite(v) || v < 0 || v > FEE_MAX_BDT)) {
      return { ok: false, message: `ফি ০ থেকে ${FEE_MAX_BDT} টাকার মধ্যে দিন।` };
    }
  }
  return { ok: true };
}
