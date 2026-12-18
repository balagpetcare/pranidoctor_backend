import { canTreat, competencyKeys, offeringCoversSpecies, type BookingSpecies } from './policy.rules.js';

/** Discovery requires a specific pet species; generic pet offerings cannot imply approval. */
export function discoverableDoctorOffering(
  species: BookingSpecies,
  offeringSpecies: readonly string[],
  approvedSpecies: readonly string[],
): boolean {
  const keys = competencyKeys(species);
  return canTreat(approvedSpecies, species) && offeringCoversSpecies(offeringSpecies, species) &&
    (keys.length < 2 || offeringSpecies.includes(species));
}
