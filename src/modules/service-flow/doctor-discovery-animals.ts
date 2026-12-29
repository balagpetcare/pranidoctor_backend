import { getPrisma } from '../../shared/database/prisma.js';
import { BOOKING_SPECIES, speciesGroup } from './policy.rules.js';
import { birdDiscoveryChoices } from './bird-species.catalog.js';

export function discoverySpecies(row: { bookingSpecies: string; group: string }): string | null {
  if (!(BOOKING_SPECIES as readonly string[]).includes(row.bookingSpecies)) return null;
  const expected = speciesGroup(row.bookingSpecies) === 'pet' ? 'PET' : 'FARM';
  return row.group === expected ? row.bookingSpecies : null;
}

export async function listDoctorDiscoveryAnimals() {
  const rows = await getPrisma().doctorDiscoveryAnimal.findMany({
    where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  });
  return rows.flatMap(row => {
    const bookingSpecies = discoverySpecies(row);
    return bookingSpecies ? [{ code: row.code, labelBn: row.labelBn, labelEn: row.labelEn,
      bookingSpecies, group: row.group, imageKey: row.imageKey,
      ...(bookingSpecies === 'bird' ? { children: birdDiscoveryChoices } : {}) }] : [];
  });
}
