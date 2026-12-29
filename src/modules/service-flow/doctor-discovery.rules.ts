import { canTreat, competencyKeys, isGroupCode, offeringCoversSpecies, type BookingSpecies } from './policy.rules.js';
import { isBirdSpecies } from './bird-species.catalog.js';

/** A legacy pre-split row: only group codes, or the generic “bird” placeholder with no
 *  fine-grained member. Fine-grained rows like ['pet','cat'] or ['pet','bird_blue_gold_macaw']
 *  are valid and keep their group key (it is a competency key, not a legacy grouping). */
export function isLegacyGroupOffering(offeringSpecies: readonly string[]): boolean {
  const hasFineGrained = offeringSpecies.some((s) => {
    if (isGroupCode(s)) return false;
    return s !== 'bird';
  });
  return !hasFineGrained;
}

/** Discovery requires a specific pet species; generic pet offerings cannot imply approval.
 *  Legacy group-code rows (design 3.1 split) are never discoverable — the partner app must
 *  split them into fine-grained species first. */
export function discoverableDoctorOffering(
  species: BookingSpecies,
  offeringSpecies: readonly string[],
  approvedSpecies: readonly string[],
): boolean {
  const keys = competencyKeys(species);
  return !isLegacyGroupOffering(offeringSpecies) &&
    canTreat(approvedSpecies, species) && offeringCoversSpecies(offeringSpecies, species) &&
    (keys.length < 2 || offeringSpecies.includes(species) || isBirdSpecies(species));
}
