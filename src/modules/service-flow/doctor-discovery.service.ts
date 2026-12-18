import { doctorDistancesWithinRadius } from './doctor-home-coverage.js';
import { validLatLng } from './geo.rules.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { customerAreaChain } from './provider.service.js';
import { canTreat, competencyKeys, type BookingSpecies } from './policy.rules.js';
import { discoverableDoctorOffering } from './doctor-discovery.rules.js';
import { presenceState } from './presence.rules.js';
import { getPolicy } from './settings.service.js';
import { deliveryAllowedForCategory } from './offering-delivery.rules.js';
import { offeringScopeApproved } from './doctor-offering-permission.js';
import { emergencyCoverage } from './doctor-emergency-review.rules.js';
import { emergencyMinimum } from './doctor-emergency-review.service.js';

export const DISCOVERY_MODES = ['ONLINE_CONSULTATION', 'HOME_VISIT', 'EMERGENCY_CALL', 'EMERGENCY_HOME'] as const;
export type DiscoveryMode = (typeof DISCOVERY_MODES)[number];

/** Search published offerings, with the same species and area rules used for booking. */
export async function discoverDoctorServices(species: BookingSpecies, mode: DiscoveryMode, areaId?: string, catalogId?: string, lat?: number, lng?: number) {
  const db = getPrisma();
  const onsite = mode === 'HOME_VISIT' || mode === 'EMERGENCY_HOME';
  const chain = onsite && areaId ? await customerAreaChain({ areaId }) : [];
  if (onsite && (!chain.length || !validLatLng(lat, lng))) return { items: [], locationRequired: true };
  const doctors = await db.doctorProfile.findMany({
    where: {
      providerStatus: 'ACTIVE', user: { status: 'ACTIVE' },
      ...(mode === 'EMERGENCY_CALL' ? { acceptsEmergency: true } : {}),
      ...(onsite ? { doctorProfileAreas: { some: { areaId: { in: chain } } } } : {}),
      ...(competencyKeys(species).length === 2 ? {
        tracks: { some: { kind: 'PET', status: 'ACTIVE', petSpecies: { has: species } } },
      } : {
        tracks: { some: { kind: competencyKeys(species)[0] === 'cattle_goat' ? 'CATTLE_GOAT' : 'POULTRY_DUCK', status: 'ACTIVE' } },
      }),
    },
    select: { id: true, displayName: true, degree: true, profilePhotoUrl: true, ratingAvg: true, ratingCount: true,
      userId: true, emergencyFeeBdt: true, emergencyReview: { select: { status: true, approvedScopes: true } },
      tracks: { where: { status: 'ACTIVE' }, select: { kind: true, petSpecies: true } } },
  });
  const minimum = mode === 'EMERGENCY_CALL' ? await emergencyMinimum() : 0;
  const coverageOf = (d: (typeof doctors)[number]) => emergencyCoverage(
    d.tracks.flatMap(t => t.kind === 'PET' ? ['pet', ...t.petSpecies] :
      [t.kind === 'CATTLE_GOAT' ? 'cattle_goat' : 'poultry_duck']),
    d.emergencyReview, minimum, species,
  );
  if (mode === 'EMERGENCY_CALL') {
    const eligible = doctors.filter(d => coverageOf(d).eligible);
    doctors.splice(0, doctors.length, ...eligible);
    doctors.sort((a, b) => coverageOf(b).count - coverageOf(a).count ||
      Number(b.ratingAvg) - Number(a.ratingAvg) || b.ratingCount - a.ratingCount || a.id.localeCompare(b.id));
  }
  let distances: Map<string, number> | null = null;
  if (onsite) {
    distances = await doctorDistancesWithinRadius(doctors.map((d) => d.id), lat, lng, chain);
    const covered = distances;
    doctors.splice(0, doctors.length, ...doctors.filter((d) => covered.has(d.id)));
  }
  if (!doctors.length) return { items: [], locationRequired: false };
  if (mode === 'EMERGENCY_CALL' || mode === 'EMERGENCY_HOME') {
    const [presence, policy] = await Promise.all([
      db.providerPresence.findMany({ where: { kind: 'DOCTOR', providerId: { in: doctors.map((d) => d.id) } } }),
      getPolicy(),
    ]);
    const now = new Date();
    const ready = new Set(presence.filter((p) => p.emergencyEnabled && !p.activeEmergencyRequestId &&
      presenceState(p, now, policy.heartbeatStaleSec).reachable &&
      (mode !== 'EMERGENCY_CALL' || presenceState(p, now, policy.heartbeatStaleSec).active)).map((p) => p.providerId));
    if (!ready.size) return { items: [], locationRequired: false };
    doctors.splice(0, doctors.length, ...doctors.filter((d) => ready.has(d.id)));
  }
  // The doctor's emergency toggle and fee enable a general instant consultation.
  // Catalog offerings remain available separately with their own reviewed prices.
  if (mode === 'EMERGENCY_CALL' && !catalogId) {
    return {
      items: doctors.flatMap((d) => {
        const scopes = d.tracks.flatMap((t) => t.kind === 'PET' ? ['pet', ...t.petSpecies] :
          [t.kind === 'CATTLE_GOAT' ? 'cattle_goat' : 'poultry_duck']);
        if (!d.emergencyFeeBdt?.gt(0) || !canTreat(scopes, species)) return [];
        return [{ doctorId: d.id, name: d.displayName, degree: d.degree, photoUrl: d.profilePhotoUrl,
          rating: Number(d.ratingAvg), ratingCount: d.ratingCount, offeringId: null,
          emergencyCoverage: coverageOf(d).count, emergencyTotal: coverageOf(d).total,
          title: 'জরুরি অনলাইন পরামর্শ', priceBdt: d.emergencyFeeBdt.toFixed(2), durationMinutes: null, mode }];
      }),
      locationRequired: false,
    };
  }
  const offerings = await db.providerServiceOffering.findMany({
    where: { kind: 'DOCTOR', providerId: { in: doctors.map((d) => d.id) }, mode,
      ...(catalogId ? { catalogId } : {}),
      isActive: true, adminHidden: false, approval: 'APPROVED' },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: { id: true, providerId: true, title: true, priceBdt: true, durationMinutes: true, species: true, catalogId: true, bookingModes: true },
  });
  const catalogIds = [...new Set(offerings.flatMap((o) => o.catalogId ? [o.catalogId] : []))];
  const catalog = await db.serviceCatalogItem.findMany({ where: { id: { in: catalogIds } }, select: { id: true, category: true } });
  const categories = new Map(catalog.map((c) => [c.id, c.category]));
  const byId = new Map(doctors.map((d) => [d.id, d]));
  const items = [];
  for (const offering of offerings) {
    const d = byId.get(offering.providerId);
    if (!d) continue;
    // General visits should not mix in procedures that require an explicit selection.
    if (!catalogId && offering.catalogId && categories.get(offering.catalogId) === 'SURGERY') continue;
    if (offering.catalogId && (!categories.has(offering.catalogId) || !deliveryAllowedForCategory(categories.get(offering.catalogId) ?? null, mode))) continue;
    const approved = d.tracks.flatMap((t) => t.kind === 'PET' ? ['pet', ...t.petSpecies] :
      [t.kind === 'CATTLE_GOAT' ? 'cattle_goat' : 'poultry_duck']);
    if (mode === 'EMERGENCY_CALL' && (!offeringScopeApproved(offering.species, approved) ||
      (offering.bookingModes.length > 0 && !offering.bookingModes.includes('INSTANT')) || !offering.priceBdt.gt(0))) continue;
    if (!discoverableDoctorOffering(species, offering.species, approved)) continue;
    items.push({ doctorId: d.id, name: d.displayName, degree: d.degree, photoUrl: d.profilePhotoUrl,
      rating: Number(d.ratingAvg), ratingCount: d.ratingCount, offeringId: offering.id, title: offering.title,
      priceBdt: offering.priceBdt.toFixed(2), durationMinutes: offering.durationMinutes, mode,
      emergencyCoverage: mode === 'EMERGENCY_CALL' ? coverageOf(d).count : null,
      emergencyTotal: mode === 'EMERGENCY_CALL' ? coverageOf(d).total : null });
  }
  if (distances) {
    const ranked = distances;
    items.sort((a, b) => (ranked.get(a.doctorId) ?? Infinity) - (ranked.get(b.doctorId) ?? Infinity));
  }
  if (mode === 'EMERGENCY_CALL') items.sort((a, b) =>
    (b.emergencyCoverage ?? 0) - (a.emergencyCoverage ?? 0) ||
    b.rating - a.rating || b.ratingCount - a.ratingCount || a.doctorId.localeCompare(b.doctorId));
  return { items, locationRequired: false };
}

export async function discoverDoctorCatalog(species: BookingSpecies, mode: DiscoveryMode) {
  return getPrisma().serviceCatalogItem.findMany({
    where: { isActive: true, archivedAt: null, providerKinds: { has: 'DOCTOR' }, mode,
      ...(mode !== 'HOME_VISIT' ? { category: { not: 'SURGERY' } } : {}),
      species: { hasEvery: competencyKeys(species) } },
    select: { id: true, titleBn: true, category: true },
    orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
  });
}
