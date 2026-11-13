import { getPrisma } from '../../shared/database/prisma.js';

import { haversineKm, validLatLng } from './geo.rules.js';
import { providersOfUser } from './provider.service.js';
import { fail, ok, type FlowResult } from './result.js';
import { getPolicy } from './settings.service.js';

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
  if (!validLatLng(input.lat, input.lng)) return fail(422, 'INVALID_LOCATION', 'অবস্থান সঠিক নয়।');
  const refs = (await providersOfUser(userId)).filter((r) => r.active);
  if (refs.length === 0) return fail(409, 'NOT_APPROVED', 'অনুমোদিত সেবাদাতা নন।');
  const prisma = getPrisma();
  const policy = await getPolicy();
  await Promise.all(
    refs.map((r) =>
      prisma.providerPresence.upsert({
        where: { kind_providerId: { kind: r.kind, providerId: r.providerId } },
        create: { kind: r.kind, providerId: r.providerId, isOnline: false, lat: input.lat, lng: input.lng, locationUpdatedAt: now },
        update: { lat: input.lat, lng: input.lng, locationUpdatedAt: now },
      }),
    ),
  );
  if (!input.serviceRequestId) return ok({ shared: false });

  const req = await prisma.serviceRequest.findFirst({
    where: {
      id: input.serviceRequestId, status: { in: LIVE_STATUSES as ('ACCEPTED' | 'ASSIGNED' | 'IN_PROGRESS')[] }, deliveryMode: { in: LIVE_MODES },
      OR: refs.map((r) => (r.kind === 'DOCTOR' ? { assignedDoctorId: r.providerId } : { assignedTechnicianId: r.providerId })),
    },
    select: { id: true, assignedDoctorId: true, assignedTechnicianId: true },
  });
  if (!req) return ok({ shared: false });
  const ref = refs.find((r) => r.providerId === (req.assignedDoctorId ?? req.assignedTechnicianId))!;
  // Ignore bursts faster than half the configured interval.
  const last = await prisma.providerLocationPoint.findFirst({ where: { serviceRequestId: req.id }, orderBy: { recordedAt: 'desc' }, select: { recordedAt: true } });
  if (last && now.getTime() - last.recordedAt.getTime() < (policy.locationIntervalSec * 1000) / 2) return ok({ shared: true });
  await prisma.providerLocationPoint.create({
    data: { kind: ref.kind, providerId: ref.providerId, serviceRequestId: req.id, lat: input.lat, lng: input.lng, accuracyM: input.accuracyM ?? null, recordedAt: now },
  });
  return ok({ shared: true });
}

export type LiveLocationView = {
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
    return fail(409, 'NOT_LIVE', 'এখন লাইভ লোকেশন দেখা যাবে না।');
  }
  const p = await prisma.providerLocationPoint.findFirst({ where: { serviceRequestId: requestId }, orderBy: { recordedAt: 'desc' } });
  if (!p) return fail(404, 'NO_LOCATION', 'ডাক্তারের অবস্থান এখনো পাওয়া যায়নি।');
  const pin = req.serviceLat != null && req.serviceLng != null ? { lat: req.serviceLat, lng: req.serviceLng } : null;
  return ok({
    lat: p.lat, lng: p.lng, at: p.recordedAt.toISOString(), ageSec: Math.max(0, Math.round((now.getTime() - p.recordedAt.getTime()) / 1000)),
    distanceKm: pin ? Math.round(haversineKm(pin, p) * 10) / 10 : null, servicePin: pin, pollIntervalSec: policy.locationIntervalSec,
  });
}
