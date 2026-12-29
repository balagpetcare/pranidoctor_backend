import { doctorDistancesWithinRadius } from './doctor-home-coverage.js';
import { validLatLng } from './geo.rules.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { customerAreaChain } from './provider.service.js';
import { competencyKeys, type BookingSpecies } from './policy.rules.js';
import { discoverableDoctorOffering } from './doctor-discovery.rules.js';
import { presenceState } from './presence.rules.js';
import { homePlanDates } from './home-visit-plan.service.js';
import { getPolicy } from './settings.service.js';
import { deliveryAllowedForCategory } from './offering-delivery.rules.js';
import { offeringScopeApproved } from './doctor-offering-permission.js';
import { emergencyCoverage } from './doctor-emergency-review.rules.js';
import { emergencyMinimum } from './doctor-emergency-review.service.js';
import { isBirdSpecies } from './bird-species.catalog.js';
import { offeringCoversSpecies } from './policy.rules.js';
import { hiddenProviderIds } from '../partner-packages/partner-package.visibility.js';

export const DISCOVERY_MODES = ['ONLINE_CONSULTATION', 'HOME_VISIT', 'CLINIC_VISIT', 'EMERGENCY_CALL', 'EMERGENCY_HOME'] as const;
export type DiscoveryMode = (typeof DISCOVERY_MODES)[number];

/** Search published offerings, with the same species and area rules used for booking. */
export async function discoverDoctorServices(species: BookingSpecies, mode: DiscoveryMode, areaId?: string, catalogId?: string, lat?: number, lng?: number, areaPreview = false) {
  const db = getPrisma();
  const onsite = mode === 'HOME_VISIT' || mode === 'EMERGENCY_HOME';
  const chain = onsite && areaId ? await customerAreaChain({ areaId }) : [];
  const preview = areaPreview && mode === 'HOME_VISIT';
  if (onsite && (!chain.length || (!preview && !validLatLng(lat, lng)))) return { items: [], locationRequired: true };
  const unlisted = await hiddenProviderIds('DOCTOR');
  const doctors = await db.doctorProfile.findMany({
    where: {
      ...(unlisted.length ? { id: { notIn: unlisted } } : {}),
      providerStatus: 'ACTIVE', user: { status: 'ACTIVE' },
      ...(mode === 'EMERGENCY_CALL' && catalogId ? { acceptsEmergency: true } : {}),
      ...(mode === 'CLINIC_VISIT' ? { clinicAddress: { not: null } } : {}),
      ...(onsite ? { doctorProfileAreas: { some: { areaId: { in: chain } } } } : {}),
      ...(competencyKeys(species).length === 2 ? {
        tracks: { some: { kind: 'PET', status: 'ACTIVE', petSpecies: { has: species } } },
      } : {
        tracks: { some: { kind: competencyKeys(species)[0] === 'cattle_goat' ? 'CATTLE_GOAT' : 'POULTRY_DUCK', status: 'ACTIVE' } },
      }),
    },
    select: { id: true, displayName: true, degree: true, profilePhotoUrl: true, ratingAvg: true, ratingCount: true,
      userId: true, acceptsEmergency: true, acceptsOnlineConsultation: true, emergencyFeeBdt: true, onlineFeeBdt: true, visitFeeBdt: true, experienceYears: true, clinicName: true, clinicAddress: true, emergencyReview: { select: { status: true, approvedScopes: true } },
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
  if (preview) {
    // Area matches are candidates only. Booking still checks the exact coordinates.
    const bases = await db.doctorServiceBase.findMany({
      where: { doctorProfileId: { in: doctors.map(d => d.id) }, status: 'ACTIVE', areaId: { in: chain } },
      select: { doctorProfileId: true },
    });
    const covered = new Set(bases.map(b => b.doctorProfileId));
    doctors.splice(0, doctors.length, ...doctors.filter(d => covered.has(d.id)));
  } else if (onsite) {
    distances = await doctorDistancesWithinRadius(doctors.map((d) => d.id), lat, lng, chain);
    const covered = distances;
    doctors.splice(0, doctors.length, ...doctors.filter((d) => covered.has(d.id)));
  }
  // A doctor with a home-visit plan is offered only where the plan still has a day.
  const plan = mode === 'HOME_VISIT' ? await homePlanDates(doctors.map(d => d.id), chain) : null;
  if (plan) doctors.splice(0, doctors.length, ...doctors.filter(d => !plan.planned.has(d.id) || plan.dates.has(d.id)));
  const onlinePresence = mode === 'ONLINE_CONSULTATION'
    ? await (db.providerPresence?.findMany({ where: { kind: 'DOCTOR', providerId: { in: doctors.map(d => d.id) } } }) ?? [])
    : [];
  const policyOnline = await getPolicy();
  const onlineState = new Map(onlinePresence.map(p => [p.providerId, presenceState(p, new Date(), policyOnline.heartbeatStaleSec)]));
  const instantReady = new Map(onlinePresence.map(p => [p.providerId,
    p.instantPermission === true && p.emergencyEnabled === true]));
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
  const offerings = await db.providerServiceOffering.findMany({
    where: { kind: 'DOCTOR', providerId: { in: doctors.map((d) => d.id) }, mode,
      ...(catalogId ? { catalogId } : {}),
      isActive: true, adminHidden: false, approval: 'APPROVED' },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: { id: true, providerId: true, title: true, priceBdt: true, instantPriceBdt: true, durationMinutes: true, species: true, catalogId: true, bookingModes: true },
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
    if (Number(offering.priceBdt) <= 0) continue;
    if (!discoverableDoctorOffering(species, offering.species, approved)) continue;
    const onlineActive = onlineState.get(d.id)?.active ?? false;
    items.push({ doctorId: d.id, name: d.displayName, degree: d.degree, photoUrl: d.profilePhotoUrl,
      experienceYears: d.experienceYears, rating: Number(d.ratingAvg), ratingCount: d.ratingCount,
      onlineAvailable: mode === 'ONLINE_CONSULTATION' ? onlineActive : null,
      instantAvailable: mode === 'ONLINE_CONSULTATION' ? (onlineActive && instantReady.get(d.id) === true) : null,
      bookingModes: mode === 'ONLINE_CONSULTATION' ? offering.bookingModes : undefined,
      offeringId: offering.id, title: offering.title,
      priceBdt: offering.priceBdt.toFixed(2),
      instantPriceBdt: mode === 'ONLINE_CONSULTATION' ? (offering.instantPriceBdt ?? offering.priceBdt).toFixed(2) : undefined,
      category: offering.catalogId ? categories.get(offering.catalogId) ?? null : null,
      homeDates: plan?.dates.get(d.id)?.slice(0, 5),
      clinicName: mode === 'CLINIC_VISIT' ? d.clinicName : undefined,
      clinicAddress: mode === 'CLINIC_VISIT' ? d.clinicAddress : undefined,
      durationMinutes: offering.durationMinutes, mode,
      emergencyCoverage: mode === 'EMERGENCY_CALL' ? coverageOf(d).count : null,
      emergencyTotal: mode === 'EMERGENCY_CALL' ? coverageOf(d).total : null });
  }
  if (distances) {
    const ranked = distances;
    items.sort((a, b) => (ranked.get(a.doctorId) ?? Infinity) - (ranked.get(b.doctorId) ?? Infinity));
  }
  if (preview) items.sort((a, b) =>
    b.rating - a.rating || b.ratingCount - a.ratingCount || a.doctorId.localeCompare(b.doctorId));
  if (mode === 'ONLINE_CONSULTATION') items.sort((a, b) =>
    Number(b.onlineAvailable === true) - Number(a.onlineAvailable === true) ||
    b.rating - a.rating || b.ratingCount - a.ratingCount || a.doctorId.localeCompare(b.doctorId));
  if (mode === 'EMERGENCY_CALL') items.sort((a, b) =>
    (b.emergencyCoverage ?? 0) - (a.emergencyCoverage ?? 0) ||
    b.rating - a.rating || b.ratingCount - a.ratingCount || a.doctorId.localeCompare(b.doctorId));
  return { items, locationRequired: false };
}

export async function discoverDoctorCatalog(species: BookingSpecies, mode: DiscoveryMode) {
  const items = await getPrisma().serviceCatalogItem.findMany({
    where: { isActive: true, archivedAt: null, providerKinds: { has: 'DOCTOR' }, mode,
      ...(mode !== 'HOME_VISIT' && mode !== 'CLINIC_VISIT' ? { category: { not: 'SURGERY' } } : {}),
      ...(isBirdSpecies(species) ? { OR: [
        { species: { hasEvery: competencyKeys(species) } },
        { species: { hasEvery: ['pet', 'bird'] } },
      ] } : { species: { hasEvery: competencyKeys(species) } }) },
    select: { id: true, titleBn: true, category: true, species: true },
    orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
  });
  return items.filter(item => offeringCoversSpecies(item.species, species))
    .map(({ id, titleBn, category }) => ({ id, titleBn, category }));
}

type DiscoveryItem = Awaited<ReturnType<typeof discoverDoctorServices>>['items'][number];
type ProviderMode = 'ONLINE_CONSULTATION' | 'HOME_VISIT' | 'CLINIC_VISIT';
type DiscoveryProvider = Pick<DiscoveryItem, 'doctorId' | 'name' | 'degree' | 'photoUrl' | 'rating' | 'ratingCount'> & {
  modes: { mode: ProviderMode; items: DiscoveryItem[] }[];
};

/** Group public offerings by doctor. Home offerings use the same radius checks as booking. */
export async function discoverDoctorProviders(species: BookingSpecies, areaId?: string, lat?: number, lng?: number) {
  const hasLocation = !!areaId && validLatLng(lat, lng);
  const modes: ProviderMode[] = hasLocation
    ? ['ONLINE_CONSULTATION', 'HOME_VISIT', 'CLINIC_VISIT'] : ['ONLINE_CONSULTATION', 'CLINIC_VISIT'];
  const results = await Promise.all(modes.map(async mode => ({
    mode, result: await discoverDoctorServices(species, mode, areaId, undefined, lat, lng),
  })));
  const doctors = new Map<string, DiscoveryProvider>();
  for (const { mode, result } of results) {
    for (const item of result.items) {
      let doctor = doctors.get(item.doctorId);
      if (!doctor) {
        const { doctorId, name, degree, photoUrl, rating, ratingCount } = item;
        doctor = { doctorId, name, degree, photoUrl, rating, ratingCount, modes: [] };
        doctors.set(doctorId, doctor);
      }
      let group = doctor.modes.find(m => m.mode === mode);
      if (!group) {
        group = { mode, items: [] };
        doctor.modes.push(group);
      }
      group.items.push(item);
    }
  }
  return { doctors: [...doctors.values()],
    locationRequiredForHome: !hasLocation || results.some(r => r.result.locationRequired) };
}
