import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { PET_SPECIES } from '../partner-auth/service-modes.rules.js';
import { isBirdSpecies } from './bird-species.catalog.js';

/** Farm species are approved through their practice track. */
const FARM_TRACK: Readonly<Record<string, string>> = {
  cow: 'cattle_goat', goat: 'cattle_goat', hen: 'poultry_duck', duck: 'poultry_duck',
};

/** An offering must explicitly identify every pet species and have all its scopes approved.
 * Single-species gigs (['cat'], ['cow'], ['bird_scarlet_macaw']) need no group key of their own,
 * but the doctor must still hold the matching track and, for pets, that exact species. */
export function offeringScopeApproved(scope: readonly string[], approved: readonly string[]): boolean {
  if (!scope.length) return false;
  const pets = scope.filter((s) => (PET_SPECIES as readonly string[]).includes(s));
  if (scope.includes('pet') && !pets.length) return false;
  const known = new Set<string>(['cattle_goat', 'poultry_duck', 'pet', ...PET_SPECIES, ...Object.keys(FARM_TRACK)]);
  return scope.every((s) => known.has(s) && (approved.includes(s) || approved.includes(FARM_TRACK[s] ?? '') ||
    (s === 'bird' && approved.some(isBirdSpecies)))) && (!pets.length || scope.includes('pet') || approved.includes('pet'));
}

/** Older approved offerings may only contain the pet group. Resolve that group
 * against current, explicitly approved species before enabling it again. */
export function resolveOfferingActivationScope(scope: readonly string[], approved: readonly string[]): string[] | null {
  if (offeringScopeApproved(scope, approved)) return [...scope];
  const pets = PET_SPECIES as readonly string[];
  if (!scope.includes('pet') || scope.some(s => pets.includes(s)) || !approved.includes('pet')) return null;
  const approvedPets = pets.filter(s => approved.includes(s));
  const resolved = [...scope, ...approvedPets];
  return approvedPets.length && offeringScopeApproved(resolved, approved) ? resolved : null;
}

export async function approvedDoctorScopes(doctorId: string, db: Pick<Prisma.TransactionClient, 'doctorTrack'> = getPrisma()) {
  const tracks = await db.doctorTrack.findMany({ where: { doctorProfileId: doctorId, status: 'ACTIVE' },
    select: { kind: true, petSpecies: true } });
  return tracks.flatMap((t) => t.kind === 'PET' ? ['pet', ...t.petSpecies] :
    [t.kind === 'CATTLE_GOAT' ? 'cattle_goat' : 'poultry_duck']);
}
