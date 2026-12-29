import { getPrisma } from '../../shared/database/prisma.js';
import { hiddenProviderIds } from '../partner-packages/partner-package.visibility.js';

import { quote } from './booking.service.js';
import { rankEmergency, type Candidate } from './emergency.rules.js';
import { haversineKm, validLatLng } from './geo.rules.js';
import { presenceState } from './presence.rules.js';
import { BOOKING_SPECIES, canTreat, offeringCoversSpecies } from './policy.rules.js';
import { doctorWithinRadius } from './doctor-home-coverage.js';
import { allowedSpeciesOf, coversCustomer, customerAreaChain } from './provider.service.js';
import { fail, ok, type FlowResult } from './result.js';
import { getPolicy } from './settings.service.js';
import { checkDoctorEmergency } from './doctor-emergency-review.service.js';

export type EmergencyProviderView = {
  offeringId: string;
  providerId: string;
  name: string;
  photoUrl: string | null;
  priceBdt: number;
  label: 'ONLINE' | 'OFFLINE';
  /** Approximate distance band in km (never the exact position). */
  distanceBandKm: number | null;
  ratingAvg: number;
  ratingCount: number;
  prepayBdt: number;
  cashBdt: number;
  rule: string;
};

export type EmergencyListInput = {
  kind: 'CALL' | 'HOME';
  species: string;
  areaId?: string | null | undefined;
  villageId?: string | null | undefined;
  lat?: number | null | undefined;
  lng?: number | null | undefined;
};

/**
 * Doctors a customer can pick in an emergency, for the chosen animal type.
 * Only doctors with emergency service ON and approved for the species appear; those who switched
 * the toggle OFF never do. Home: nearest active first, else reachable-but-inactive with an offline label.
 */
export async function listEmergencyProviders(input: EmergencyListInput, now = new Date()): Promise<FlowResult<{ providers: EmergencyProviderView[]; scheduleHint: boolean }>> {
  if (!(BOOKING_SPECIES as readonly string[]).includes(input.species)) return fail(422, 'INVALID_SPECIES', 'প্রাণীর ধরন বেছে নিন।');
  const hasPin = validLatLng(input.lat, input.lng);
  if (input.kind === 'HOME' && (!hasPin || (!input.areaId && !input.villageId))) return fail(422, 'LOCATION_REQUIRED', 'আপনার এলাকা বেছে নিন।');
  const areaChain = input.kind === 'HOME' ? await customerAreaChain(input) : [];
  const prisma = getPrisma();
  const policy = await getPolicy();
  const modes = input.kind === 'CALL' ? ['EMERGENCY_CALL'] : ['EMERGENCY_HOME', 'EMERGENCY'];
  const offerings = await prisma.providerServiceOffering.findMany({
    where: { kind: 'DOCTOR', mode: { in: modes as ('EMERGENCY_CALL' | 'EMERGENCY_HOME' | 'EMERGENCY')[] }, isActive: true, adminHidden: false, approval: 'APPROVED' },
    take: 200,
  });
  const unlisted = new Set(await hiddenProviderIds('DOCTOR'));
  const usable = offerings.filter((o) => !unlisted.has(o.providerId) && offeringCoversSpecies(o.species, input.species));
  if (usable.length === 0) return ok({ providers: [], scheduleHint: true });

  const doctors = await prisma.doctorProfile.findMany({
    where: { id: { in: usable.map((o) => o.providerId) }, providerStatus: 'ACTIVE' },
    select: { id: true, userId: true, displayName: true, profilePhotoUrl: true },
  });
  const presRows = await prisma.providerPresence.findMany({
    where: { kind: 'DOCTOR', providerId: { in: doctors.map((d) => d.id) }, emergencyEnabled: true },
  });
  const presByDoc = new Map(presRows.map((p) => [p.providerId, p]));

  const candidates: (Candidate & { offeringId: string; name: string; photoUrl: string | null; price: number; rating: [number, number] })[] = [];
  const coverage = new Map<string, number>();
  for (const o of usable) {
    const d = doctors.find((x) => x.id === o.providerId);
    const p = presByDoc.get(o.providerId);
    if (!d || !p) continue;
    const allowed = await allowedSpeciesOf(d.userId);
    if (!canTreat(allowed, input.species)) continue;
    if (input.kind === 'CALL') {
      const result = await checkDoctorEmergency(d.id, input.species);
      if (!result.eligible) continue;
      coverage.set(d.id, result.count);
    }
    const st = presenceState(p, now, policy.heartbeatStaleSec);
    const covers = input.kind === 'CALL' ? true : await coversCustomer({ kind: 'DOCTOR', providerId: d.id }, { areaId: input.areaId, villageId: input.villageId });
    const radiusCovered = input.kind === 'CALL' || await doctorWithinRadius(d.id, input.lat, input.lng, areaChain);
    const distanceKm = hasPin && p.lat != null && p.lng != null ? haversineKm({ lat: input.lat as number, lng: input.lng as number }, { lat: p.lat, lng: p.lng }) : null;
    candidates.push({
      providerId: d.id, active: st.active, reachable: st.reachable, busy: !!p.activeEmergencyRequestId, distanceKm, covers: covers && radiusCovered,
      offeringId: o.id, name: d.displayName ?? 'ডাক্তার', photoUrl: d.profilePhotoUrl, price: Number(o.priceBdt),
      rating: [Number(o.ratingAvg), o.ratingCount],
    });
  }
  const ranked = rankEmergency(input.kind, candidates, policy.emergencyRadiiKm);
  if (input.kind === 'CALL') ranked.sort((a, b) =>
    (coverage.get(b.providerId) ?? 0) - (coverage.get(a.providerId) ?? 0) ||
    (candidates.find(c => c.providerId === b.providerId)?.rating[0] ?? 0) -
    (candidates.find(c => c.providerId === a.providerId)?.rating[0] ?? 0) ||
    a.providerId.localeCompare(b.providerId));
  const providers: EmergencyProviderView[] = [];
  for (const r of ranked) {
    const c = candidates.find((x) => x.providerId === r.providerId)!;
    const q = await quote(c.offeringId, input.species);
    providers.push({
      offeringId: c.offeringId, providerId: c.providerId, name: c.name, photoUrl: c.photoUrl, priceBdt: c.price,
      label: r.label, distanceBandKm: r.band, ratingAvg: c.rating[0], ratingCount: c.rating[1],
      prepayBdt: q.ok ? q.data.prepayBdt : 0, cashBdt: q.ok ? q.data.cashBdt : c.price, rule: q.ok ? q.data.rule : 'NONE',
    });
  }
  // Nobody available right now → the app offers a scheduled online consultation instead.
  return ok({ providers, scheduleHint: providers.length === 0 });
}
