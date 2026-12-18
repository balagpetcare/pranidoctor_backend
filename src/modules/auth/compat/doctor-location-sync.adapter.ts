import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { validLatLng } from '../../service-flow/geo.rules.js';

async function doctor(request: Request) {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth;
  const profile = await getPrisma().doctorProfile.findUnique({
    where: { userId: auth.userId }, select: { id: true, providerStatus: true, locationSyncConsentAt: true },
  });
  return profile ? { ok: true as const, profile } :
    { ok: false as const, response: jsonError('FORBIDDEN', 'ডাক্তারের প্রোফাইল প্রয়োজন।', 403) };
}

export async function getDoctorLocationSync(request: Request) {
  const auth = await doctor(request);
  if (!auth.ok) return auth.response;
  return jsonOk({ enabled: auth.profile.locationSyncConsentAt != null, active: auth.profile.providerStatus === 'ACTIVE' });
}

export async function setDoctorLocationSync(request: Request) {
  const auth = await doctor(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({ enabled: z.boolean() }).strict().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'সঠিক সম্মতি দিন।', 422);
  const enabled = parsed.data.enabled;
  await getPrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "DoctorProfile" WHERE id = ${auth.profile.id} FOR UPDATE`;
    await tx.doctorProfile.update({
      where: { id: auth.profile.id }, data: { locationSyncConsentAt: enabled ? new Date() : null },
    });
    if (!enabled) {
      await tx.providerPresence.updateMany({
        where: { kind: 'DOCTOR', providerId: auth.profile.id },
        data: { lat: null, lng: null, locationUpdatedAt: null },
      });
    }
  });
  return jsonOk({ enabled });
}

export async function syncDoctorLocation(request: Request) {
  const auth = await doctor(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({
    lat: z.number().finite(), lng: z.number().finite(),
  }).strict().safeParse(await request.json().catch(() => null));
  if (!parsed.success || !validLatLng(parsed.data.lat, parsed.data.lng)) {
    return jsonError('VALIDATION_ERROR', 'অবস্থান সঠিক নয়।', 422);
  }
  const { lat, lng } = parsed.data;
  const result = await getPrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "DoctorProfile" WHERE id = ${auth.profile.id} FOR UPDATE`;
    const profile = await tx.doctorProfile.findUnique({
      where: { id: auth.profile.id }, select: { providerStatus: true, locationSyncConsentAt: true },
    });
    if (!profile?.locationSyncConsentAt || profile.providerStatus !== 'ACTIVE') return false;
    const now = new Date();
    await tx.providerPresence.upsert({
      where: { kind_providerId: { kind: 'DOCTOR', providerId: auth.profile.id } },
      create: { kind: 'DOCTOR', providerId: auth.profile.id, isOnline: false, lat, lng, locationUpdatedAt: now },
      update: { lat, lng, locationUpdatedAt: now },
    });
    return true;
  });
  return result ? jsonOk({ synced: true }) :
    jsonError('LOCATION_NOT_ENABLED', 'অনুমোদন ও অবস্থান শেয়ারের সম্মতি প্রয়োজন।', 409);
}
