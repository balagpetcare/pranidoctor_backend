import { z } from 'zod';
import { getPrisma } from '../../../shared/database/prisma.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { validLatLng } from '../../service-flow/geo.rules.js';
import { MAX_DOCTOR_RADIUS_KM } from '../../service-flow/doctor-home-coverage.js';
import { notifyDoctorDecision, notifyDoctorSubmission, recordDoctorReview } from '../../partner-auth/doctor-review-notifications.js';

const proposal = z.object({
  areaId: z.string().min(1).max(64),
  baseId: z.string().min(1).max(64).optional(),
  latitude: z.number().finite().min(-90).max(90).optional(),
  longitude: z.number().finite().min(-180).max(180).optional(),
  radiusKm: z.number().finite().positive().max(MAX_DOCTOR_RADIUS_KM),
  consent: z.literal(true),
}).strict();
const decision = z.object({
  action: z.enum(['approve', 'reject', 'suspend']),
  note: z.string().trim().max(1000).optional(),
}).strict();

async function owner(request: Request) {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth;
  const doctor = await getPrisma().doctorProfile.findUnique({
    where: { userId: auth.userId }, select: { id: true },
  });
  if (!doctor) return { ok: false as const, response: jsonError('FORBIDDEN', 'ডাক্তারের প্রোফাইল প্রয়োজন।', 403) };
  return { ok: true as const, id: doctor.id };
}

export async function handleServiceBasesRead(request: Request) {
  const auth = await owner(request);
  if (!auth.ok) return auth.response;
  const items = await getPrisma().doctorServiceBase.findMany({
    where: { doctorProfileId: auth.id }, orderBy: { createdAt: 'desc' },
    select: { id: true, areaId: true, radiusKm: true, status: true, reviewNote: true, createdAt: true },
  });
  return jsonOk({ items });
}

export async function handleServiceBasePropose(request: Request) {
  const auth = await owner(request);
  if (!auth.ok) return auth.response;
  const parsed = proposal.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (!parsed.data.baseId && !validLatLng(parsed.data.latitude, parsed.data.longitude)) ||
      (parsed.data.baseId && (!parsed.data.areaId || parsed.data.latitude != null || parsed.data.longitude != null)))
    return jsonError('VALIDATION_ERROR', 'সঠিক অবস্থান, রেডিয়াস ও সম্মতি দিন।', 422);
  const { areaId, baseId, radiusKm } = parsed.data;
  const result = await getPrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "DoctorProfile" WHERE id = ${auth.id} FOR UPDATE`;
    if (areaId) {
      const selected = await tx.doctorProfileArea.findFirst({
        where: { doctorId: auth.id, OR: [
          { areaId, area: { type: 'DISTRICT', isActive: true } },
          { area: { type: 'UPAZILA', isActive: true, parentId: areaId, parent: { type: 'DISTRICT', isActive: true } } },
        ] },
        select: { id: true },
      });
      if (!selected) return 'invalid_area' as const;
    }
    const previous = baseId ? await tx.doctorServiceBase.findFirst({
      where: { id: baseId, doctorProfileId: auth.id, areaId: areaId ?? null, status: 'ACTIVE' },
      select: { latitude: true, longitude: true },
    }) : null;
    if (baseId && !previous) return 'invalid_base' as const;
    const latitude = previous?.latitude ?? parsed.data.latitude!;
    const longitude = previous?.longitude ?? parsed.data.longitude!;
    const pending = await tx.doctorServiceBase.findFirst({
      where: { doctorProfileId: auth.id, areaId: areaId ?? null, status: 'PENDING_VERIFICATION' }, select: { id: true },
    });
    if (pending) return null;
    const item = await tx.doctorServiceBase.create({ data: { doctorProfileId: auth.id, areaId: areaId ?? null, latitude, longitude, radiusKm } });
    await notifyDoctorSubmission(tx, 'location', item.id);
    return { id: item.id, areaId: item.areaId, radiusKm: item.radiusKm, status: item.status };
  });
  if (result === 'invalid_area' || result === 'invalid_base') return jsonError('INVALID_AREA', 'নির্বাচিত জেলার অবস্থান পাওয়া যায়নি।', 422);
  if (!result) return jsonError('REVIEW_PENDING', 'আগের অবস্থানের আবেদন যাচাইাধীন আছে।', 409);
  return jsonOk({ item: result });
}

export async function handleServiceBaseDecision(request: Request, ctx: { params: Promise<{ role: string; id: string; baseId: string }> }) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN')
    return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const { role, id, baseId } = await ctx.params;
  if (role !== 'DOCTOR') return jsonError('VALIDATION_ERROR', 'Invalid role', 422);
  const parsed = decision.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.action !== 'approve' && !parsed.data.note))
    return jsonError('VALIDATION_ERROR', 'সিদ্ধান্তের কারণ লিখুন।', 422);
  const { action, note } = parsed.data;
  const result = await getPrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "DoctorProfile" WHERE id = ${id} FOR UPDATE`;
    const base = await tx.doctorServiceBase.findFirst({ where: { id: baseId, doctorProfileId: id } });
    if (!base) return 'missing';
    if ((action === 'suspend' && base.status !== 'ACTIVE') ||
        (action !== 'suspend' && base.status !== 'PENDING_VERIFICATION')) return 'conflict';
    if (action === 'approve') {
      const doctor = await tx.doctorProfile.findUnique({ where: { id }, select: { providerStatus: true } });
      if (doctor?.providerStatus !== 'ACTIVE') return 'inactive';
      await tx.doctorServiceBase.updateMany({
        where: { doctorProfileId: id, areaId: base.areaId ?? null, status: 'ACTIVE' },
        data: { status: 'SUSPENDED', reviewedAt: new Date(), reviewedById: auth.actor.id, reviewNote: 'নতুন অবস্থান অনুমোদিত হয়েছে।' },
      });
    }
    await tx.doctorServiceBase.update({ where: { id: baseId }, data: {
      status: action === 'approve' ? 'ACTIVE' : action === 'reject' ? 'REJECTED' : 'SUSPENDED',
      reviewedAt: new Date(), reviewedById: auth.actor.id, reviewNote: note || null,
    } });
    const doctor = await tx.doctorProfile.findUnique({ where: { id }, select: { userId: true } });
    await recordDoctorReview(tx, auth.actor.id, 'location', baseId, action);
    if (doctor) await notifyDoctorDecision(tx, doctor.userId, 'location', action, note);
    return 'done';
  });
  if (result === 'missing') return jsonError('NOT_FOUND', 'আবেদন পাওয়া যায়নি।', 404);
  if (result !== 'done') return jsonError('REVIEW_CONFLICT', 'আবেদনের অবস্থা পরিবর্তিত হয়েছে অথবা ডাক্তার সক্রিয় নন।', 409);
  return jsonOk({ done: true });
}

const adminProposal = z.object({
  baseId: z.string().min(1).max(64).optional(), areaId: z.string().min(1).max(64).nullable(),
  latitude: z.number().finite().min(-90).max(90), longitude: z.number().finite().min(-180).max(180),
  radiusKm: z.number().finite().positive().max(MAX_DOCTOR_RADIUS_KM), consent: z.literal(true),
}).strict();

/** Admin corrections are submitted for review; an active location remains live until approval. */
export async function handleAdminServiceBases(request: Request, ctx: { params: Promise<{ role: string; id: string }> }) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (!['ADMIN', 'SUPER_ADMIN'].includes(auth.actor.role)) return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const { role, id } = await ctx.params;
  if (role !== 'DOCTOR') return jsonError('VALIDATION_ERROR', 'ভূমিকা সঠিক নয়।', 422);
  const doctor = await getPrisma().doctorProfile.findUnique({ where: { id }, select: { user: { select: { role: true } } } });
  if (!doctor || !['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'].includes(doctor.user.role)) {
    return jsonError('NOT_FOUND', 'ডাক্তার পাওয়া যায়নি।', 404);
  }
  if (request.method === 'GET') {
    const areas = await getPrisma().doctorProfileArea.findMany({ where: { doctorId: id },
      select: { area: { select: { id: true, type: true, name: true, nameBn: true,
        parent: { select: { id: true, type: true, name: true, nameBn: true } } } } } });
    const districts = new Map<string, { id: string; name: string; nameBn: string | null }>();
    for (const { area } of areas) {
      const district = area.type === 'DISTRICT' ? area : area.type === 'UPAZILA' && area.parent?.type === 'DISTRICT' ? area.parent : null;
      if (district) districts.set(district.id, district);
    }
    return jsonOk({ areas: [...districts.values()].map(({ id: areaId, name, nameBn }) => ({ id: areaId, name, nameBn })) });
  }
  const parsed = adminProposal.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !validLatLng(parsed.data.latitude, parsed.data.longitude)) {
    return jsonError('VALIDATION_ERROR', 'অবস্থান, রেডিয়াস ও সম্মতির তথ্য দিন।', 422);
  }
  const input = parsed.data;
  const result = await getPrisma().$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "DoctorProfile" WHERE id = ${id} FOR UPDATE`;
    const base = input.baseId ? await tx.doctorServiceBase.findFirst({ where: { id: input.baseId, doctorProfileId: id } }) : null;
    if (input.baseId && (!base || base.areaId !== input.areaId || !['ACTIVE', 'PENDING_VERIFICATION'].includes(base.status))) return 'conflict';
    if (input.areaId) {
      const area = await tx.doctorProfileArea.findFirst({ where: { doctorId: id, OR: [
        { areaId: input.areaId, area: { type: 'DISTRICT', isActive: true } },
        { area: { type: 'UPAZILA', isActive: true, parentId: input.areaId, parent: { type: 'DISTRICT', isActive: true } } },
      ] }, select: { id: true } });
      if (!area) return 'area';
    } else if (!base) return 'area';
    const pending = await tx.doctorServiceBase.findFirst({ where: { doctorProfileId: id, areaId: input.areaId, status: 'PENDING_VERIFICATION' }, select: { id: true } });
    if (pending && pending.id !== base?.id) return 'conflict';
    const fields = { latitude: input.latitude, longitude: input.longitude, radiusKm: input.radiusKm,
      consentAt: new Date(), reviewedAt: null, reviewedById: null, reviewNote: null };
    const saved = base?.status === 'PENDING_VERIFICATION'
      ? await tx.doctorServiceBase.update({ where: { id: base.id }, data: fields })
      : await tx.doctorServiceBase.create({ data: { doctorProfileId: id, areaId: input.areaId, ...fields } });
    await recordDoctorReview(tx, auth.actor.id, 'location', saved.id, 'edit_location');
    return 'saved';
  });
  if (result === 'area') return jsonError('INVALID_AREA', 'ডাক্তারের সেবা এলাকায় এই জেলা যোগ করুন।', 422);
  if (result === 'conflict') return jsonError('REVIEW_CONFLICT', 'এই জেলার অবস্থান যাচাইাধীন বা পরিবর্তিত হয়েছে।', 409);
  return jsonOk({ saved: true });
}
