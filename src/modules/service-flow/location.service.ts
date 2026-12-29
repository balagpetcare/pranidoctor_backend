import { getPrisma } from '../../shared/database/prisma.js';

import { haversineKm, validLatLng } from './geo.rules.js';
import { providersOfUser } from './provider.service.js';
import { fail, ok, type FlowResult } from './result.js';
import { getPolicy } from './settings.service.js';
import { recordLiveLocationPoll, recordLocationWrite } from '../../shared/monitoring/metrics/index.js';

const LIVE_STATUSES = ['ACCEPTED', 'ASSIGNED', 'IN_PROGRESS'];
const LIVE_MODES = ['EMERGENCY_HOME', 'HOME_VISIT', 'FIELD_SERVICE'];

/**
 * Provider app posts its position. Always updates the provider's last known spot (used for emergency
 * distance); while on an active on-site request the point is also kept in a short-lived trail.
 */
export async function postLocation(
  userId: string,
  input: { lat: number; lng: number; accuracyM?: number | null | undefined; serviceRequestId?: string | null | undefined },
  now = new Date(),
): Promise<FlowResult<{ shared: boolean }>> {
  if (!validLatLng(input.lat, input.lng)) {
    recordLocationWrite('denied');
    return fail(422, 'INVALID_LOCATION', 'অবস্থান সঠিক নয়।');
  }
  const refs = (await providersOfUser(userId)).filter((r) => r.active);
  if (refs.length === 0) {
    recordLocationWrite('denied');
    return fail(409, 'NOT_APPROVED', 'অনুমোদিত সেবাদাতা নন।');
  }
  const prisma = getPrisma();
  const policy = await getPolicy();
  const presences = await prisma.providerPresence.findMany({
    where: { OR: refs.map((r) => ({ kind: r.kind, providerId: r.providerId })) },
    select: { kind: true, providerId: true, locationSharingConsentAt: true, lat: true, lng: true, locationUpdatedAt: true },
  });
  const consented = presences.filter((p) => p.locationSharingConsentAt);
  if (consented.length === 0) {
    recordLocationWrite('denied');
    return fail(403, 'LOCATION_NOT_ENABLED', 'অবস্থান শেয়ারের সম্মতি প্রয়োজন।');
  }
  const activeRequest = input.serviceRequestId ? await prisma.serviceRequest.findFirst({
    where: {
      id: input.serviceRequestId, status: { in: LIVE_STATUSES as ('ACCEPTED' | 'ASSIGNED' | 'IN_PROGRESS')[] }, deliveryMode: { in: LIVE_MODES },
      OR: refs.map((r) => (r.kind === 'DOCTOR' ? { assignedDoctorId: r.providerId } : { assignedTechnicianId: r.providerId })),
    }, select: { id: true, assignedDoctorId: true, assignedTechnicianId: true },
  }) : null;
  if (input.serviceRequestId && !activeRequest) {
    recordLocationWrite('denied');
    return fail(403, 'BOOKING_NOT_AUTHORIZED', 'এই বুকিংয়ের জন্য অবস্থান শেয়ার করা যাবে না।');
  }
  const ref = activeRequest ? refs.find((r) => r.providerId === (activeRequest.assignedDoctorId ?? activeRequest.assignedTechnicianId)) : null;
  if (activeRequest && (!ref || !consented.some((p) => p.kind === ref.kind && p.providerId === ref.providerId))) {
    recordLocationWrite('denied');
    return fail(403, 'LOCATION_NOT_ENABLED', 'এই বুকিংয়ের জন্য অবস্থান শেয়ারের সম্মতি প্রয়োজন।');
  }
  const current = presences.find((p) => p.kind === ref?.kind && p.providerId === ref?.providerId) ?? consented[0];
  const thresholdM = activeRequest ? 20 : 75;
  const movedM = current?.lat != null && current.lng != null ? haversineKm({ lat: current.lat, lng: current.lng }, input) * 1000 : Infinity;
  const elapsedSec = current?.locationUpdatedAt ? (now.getTime() - current.locationUpdatedAt.getTime()) / 1000 : Infinity;
  if (movedM < thresholdM && elapsedSec < Math.max(30, policy.locationIntervalSec)) {
    recordLocationWrite('throttled');
    return ok({ shared: Boolean(activeRequest) });
  }
  await prisma.providerPresence.updateMany({
    where: current ? { kind: current.kind, providerId: current.providerId } : { OR: consented.map((p) => ({ kind: p.kind, providerId: p.providerId })) },
    data: { lat: input.lat, lng: input.lng, locationUpdatedAt: now, lastGpsAt: now },
  });
  if (!activeRequest || !ref) {
    recordLocationWrite('presence');
    return ok({ shared: false });
  }
  const last = await prisma.providerLocationPoint.findFirst({ where: { serviceRequestId: activeRequest.id }, orderBy: { recordedAt: 'desc' }, select: { recordedAt: true, lat: true, lng: true } });
  if (last && (now.getTime() - last.recordedAt.getTime() < 30_000 || haversineKm(last, input) * 1000 < thresholdM)) {
    recordLocationWrite('throttled');
    return ok({ shared: true });
  }
  await prisma.providerLocationPoint.create({
    data: { kind: ref.kind, providerId: ref.providerId, serviceRequestId: activeRequest.id, lat: input.lat, lng: input.lng, accuracyM: input.accuracyM ?? null, recordedAt: now },
  });
  recordLocationWrite('trail');
  return ok({ shared: true });
}

export type LiveLocationView = {
  status: string;
  lat: number; lng: number; at: string; ageSec: number;
  distanceKm: number | null;
  servicePin: { lat: number; lng: number } | null;
  pollIntervalSec: number;
};

/** Customer watches the provider on the map — only during an active on-site request of their own. */
export async function liveLocationForCustomer(customerProfileId: string, requestId: string, now = new Date()): Promise<FlowResult<LiveLocationView>> {
  const prisma = getPrisma();
  const policy = await getPolicy();
  const req = await prisma.serviceRequest.findFirst({
    where: { id: requestId, customerId: customerProfileId },
    select: { id: true, status: true, deliveryMode: true, serviceLat: true, serviceLng: true },
  });
  if (!req) return fail(404, 'NOT_FOUND', 'বুকিং পাওয়া যায়নি।');
  if (!LIVE_STATUSES.includes(req.status) || !LIVE_MODES.includes(req.deliveryMode ?? '')) {
    recordLiveLocationPoll('denied');
    return fail(409, 'NOT_LIVE', 'এখন লাইভ লোকেশন দেখা যাবে না।');
  }
  const p = await prisma.providerLocationPoint.findFirst({ where: { serviceRequestId: requestId }, orderBy: { recordedAt: 'desc' } });
  if (!p) {
    recordLiveLocationPoll('missing');
    return fail(404, 'NO_LOCATION', 'ডাক্তারের অবস্থান এখনো পাওয়া যায়নি।');
  }
  const pin = req.serviceLat != null && req.serviceLng != null ? { lat: req.serviceLat, lng: req.serviceLng } : null;
  const ageSec = Math.max(0, Math.round((now.getTime() - p.recordedAt.getTime()) / 1000));
  recordLiveLocationPoll(ageSec > 120 ? 'stale' : 'success');
  return ok({
    status: req.status, lat: p.lat, lng: p.lng, at: p.recordedAt.toISOString(), ageSec,
    distanceKm: pin ? Math.round(haversineKm(pin, p) * 10) / 10 : null, servicePin: pin, pollIntervalSec: policy.locationIntervalSec,
  });
}
