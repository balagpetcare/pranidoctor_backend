import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { PET_SPECIES } from '../partner-auth/service-modes.rules.js';

/** An offering must explicitly identify every pet species and have all its scopes approved. */
export function offeringScopeApproved(scope: readonly string[], approved: readonly string[]): boolean {
  if (!scope.length) return false;
  const pets = scope.filter((s) => (PET_SPECIES as readonly string[]).includes(s));
  if (scope.includes('pet') && !pets.length) return false;
  const known = new Set<string>(['cattle_goat', 'poultry_duck', 'pet', ...PET_SPECIES]);
  return scope.every((s) => known.has(s) && approved.includes(s)) && (!pets.length || scope.includes('pet'));
}

export async function approvedDoctorScopes(doctorId: string, db: Pick<Prisma.TransactionClient, 'doctorTrack'> = getPrisma()) {
  const tracks = await db.doctorTrack.findMany({ where: { doctorProfileId: doctorId, status: 'ACTIVE' },
    select: { kind: true, petSpecies: true } });
  return tracks.flatMap((t) => t.kind === 'PET' ? ['pet', ...t.petSpecies] :
    [t.kind === 'CATTLE_GOAT' ? 'cattle_goat' : 'poultry_duck']);
}
