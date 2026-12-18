import { z } from 'zod';
import { getPrisma } from '../../../shared/database/prisma.js';

import { requireAdminPanelApiAccess, requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { publicMobileAssetBaseUrl } from '../../../legacy/web/lib/mobile-api/public-base-url.js';
import { contactBlockedResponse } from '../../contact-guard/http.js';
import { getHwServices, saveHwServices } from '../../partner-auth/partner-hw-services.service.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import {
  adminDecideMedia,
  adminGetPublicProfile,
  adminListPendingMedia,
  getMyPublicProfile,
  savePublicProfile,
  submitProfileMedia,
} from '../../partner-auth/partner-public-profile.service.js';
import type { AreaResult } from '../../partner-auth/partner-area.service.js';

function respond<T>(r: AreaResult<T>, status = 200): Response {
  return r.ok ? jsonOk(r.data, { status }) : jsonError(r.code, r.message, r.httpStatus);
}

async function readJson(request: Request): Promise<unknown | undefined> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

const str = (max: number) => z.string().max(max).nullable().optional();
const bodySchema = z
  .object({
    displayName: str(80),
    bio: str(1000),
    experienceYears: z.number().int().min(0).max(70).nullable().optional(),
    workplaceName: str(120),
    workplaceAddress: str(200),
    permanentAddress: z.object({ districtId: str(64), upazilaId: str(64), text: str(200) }).strict().optional(),
    presentAddress: z.object({ districtId: str(64), upazilaId: str(64), text: str(200) }).strict().optional(),
    languages: z.array(z.string().max(40)).max(20).optional(),
    specialities: z.array(z.string().max(40)).max(20).optional(),
    experiences: z
      .array(z.object({ title: z.string().max(80), organization: z.string().max(120), from: str(7), to: str(7), description: str(400) }).strict())
      .max(20)
      .optional(),
    education: z
      .array(z.object({ degree: z.string().max(80), institute: z.string().max(120), year: z.number().int().nullable().optional() }).strict())
      .max(20)
      .optional(),
    /** Private verification links (admin-only). */
    links: z
      .object({
        facebook: str(300),
        youtube: str(300),
        instagram: str(300),
        whatsapp: str(300),
        tiktok: str(300),
        linkedin: str(300),
        telegram: str(300),
        website: str(300),
      })
      .strict()
      .optional(),
    visibility: z
      .object({
        workplace: z.boolean().optional(),
        experience: z.boolean().optional(),
        education: z.boolean().optional(),
        address: z.boolean().optional(),
        languages: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/** GET /api/mobile/partner/public-profile */
export async function handleGetPublicProfile(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await getMyPublicProfile(auth.userId));
}

/** PUT /api/mobile/partner/public-profile */
export async function handlePutPublicProfile(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = bodySchema.safeParse(await readJson(request));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const out = await savePublicProfile(auth.userId, parsed.data as Parameters<typeof savePublicProfile>[1]);
  if ('blocked' in out) return contactBlockedResponse(out.blocked);
  return respond(out.result);
}

/** POST /api/mobile/partner/public-profile/media  multipart { kind: photo|cover, file } */
export async function handlePostProfileMedia(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError('INVALID_BODY', 'multipart/form-data প্রয়োজন', 400);
  }
  const kind = form.get('kind');
  const file = form.get('file');
  if (kind !== 'photo' && kind !== 'cover') return jsonError('VALIDATION_ERROR', 'kind হবে photo বা cover', 422);
  if (!(file instanceof File)) return jsonError('VALIDATION_ERROR', 'ছবি (file) প্রয়োজন', 422);
  return respond(
    await submitProfileMedia({
      userId: auth.userId,
      kind,
      file: { buffer: Buffer.from(await file.arrayBuffer()), name: file.name || 'photo.jpg', mime: file.type || null },
      appBaseUrl: publicMobileAssetBaseUrl(request),
    }),
    201,
  );
}

const hwSchema = z
  .object({
    services: z
      .array(z.object({ code: z.string().max(40).optional(), name: z.string().max(60), description: z.string().max(1000).optional(), feeBdt: z.number().nullable().optional(), active: z.boolean().optional() }).strict())
      .max(20),
  })
  .strict();

/** GET /api/mobile/partner/health-worker/services */
export async function handleGetHwServices(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await getHwServices(auth.userId));
}

/** PUT /api/mobile/partner/health-worker/services  { services } */
export async function handlePutHwServices(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = hwSchema.safeParse(await readJson(request));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const out = await saveHwServices(auth.userId, parsed.data.services);
  if ('blocked' in out) return contactBlockedResponse(out.blocked);
  return respond(out.result);
}

// ─────────── admin ───────────

const decisionSchema = z
  .object({ kind: z.enum(['photo', 'cover']), action: z.enum(['approve', 'reject']), note: z.string().trim().max(300).optional() })
  .strict()
  .refine((v) => v.action === 'approve' || Boolean(v.note), { message: 'note required' });

/** GET /api/admin/partner-media */
export async function handleAdminPendingMedia(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;
  const u = new URL(request.url);
  const limit = Math.min(Math.max(Number(u.searchParams.get('limit')) || 20, 1), 100);
  const offset = Math.max(Number(u.searchParams.get('offset')) || 0, 0);
  return jsonOk(await adminListPendingMedia(limit, offset));
}

type UserCtx = { params: Promise<{ userId: string }> };

/** GET /api/admin/partner-media/:userId — the partner's full profile as they see it. */
export async function handleAdminGetPartnerProfile(request: Request, ctx: UserCtx): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;
  const { userId } = await ctx.params;
  return respond(await adminGetPublicProfile(userId));
}

/** PATCH /api/admin/partner-media/:userId — edit the partner's profile details. */
export async function handleAdminPatchPartnerProfile(request: Request, ctx: UserCtx): Promise<Response> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const { userId } = await ctx.params;
  const user = await getPrisma().user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user || !['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'].includes(user.role)) {
    return jsonError('NOT_FOUND', 'পার্টনার পাওয়া যায়নি।', 404);
  }
  const parsed = bodySchema.omit({ displayName: true, bio: true, experienceYears: true })
    .safeParse(await readJson(request));
  if (!parsed.success || !Object.keys(parsed.data).length) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়।', 422);
  const out = await savePublicProfile(userId, parsed.data as Parameters<typeof savePublicProfile>[1], auth.actor);
  if ('blocked' in out) return contactBlockedResponse(out.blocked);
  return respond(out.result);
}

/** POST /api/admin/partner-media/:userId  { kind, action, note? } */
export async function handleAdminDecideMedia(request: Request, ctx: UserCtx): Promise<Response> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const parsed = decisionSchema.safeParse(await readJson(request));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'প্রত্যাখ্যানের কারণ লিখুন।', 422);
  const { userId } = await ctx.params;
  return respond(await adminDecideMedia(userId, parsed.data.kind, parsed.data.action, parsed.data.note, auth.actor.id));
}
