import { z } from 'zod';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { ALL_EMERGENCY_SCOPES, EMERGENCY_SCOPES } from '../../service-flow/doctor-emergency-review.rules.js';
import { decideEmergencyReview, emergencyMinimum, emergencyReviewView, EmergencyReviewError,
  saveEmergencyMinimum, submitEmergencyReview } from '../../service-flow/doctor-emergency-review.service.js';

const scopes = z.array(z.enum(ALL_EMERGENCY_SCOPES)).max(ALL_EMERGENCY_SCOPES.length);
const application = z.object({ scopes, note: z.string().trim().min(20).max(2000) }).strict();
const decision = z.object({ action: z.enum(['APPROVE', 'CHANGES_REQUESTED', 'REJECT']),
  scopes, note: z.string().trim().min(8).max(2000) }).strict();
const policy = z.object({ minimum: z.number().int().min(1).max(EMERGENCY_SCOPES.length) }).strict();
async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new EmergencyReviewError(422, 'তথ্য সঠিক নয়।');
  return parsed.data;
}
async function run(action: () => Promise<unknown>): Promise<Response> {
  try { return jsonOk(await action()); }
  catch (e) {
    if (e instanceof EmergencyReviewError) return jsonError('EMERGENCY_REVIEW', e.message, e.status);
    throw e;
  }
}
async function ownDoctor(userId: string) {
  const doctor = await getPrisma().doctorProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!doctor) throw new EmergencyReviewError(404, 'ডাক্তার প্রোফাইল পাওয়া যায়নি।');
  return doctor.id;
}
export async function partnerEmergencyGet(request: Request) {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return run(async () => emergencyReviewView(await ownDoctor(auth.userId)));
}
export async function partnerEmergencyPost(request: Request) {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return run(async () => {
    const id = await ownDoctor(auth.userId);
    const data = await body(request, application);
    return { review: await submitEmergencyReview(id, data.scopes, data.note) };
  });
}
type Ctx = { params: Promise<{ id: string }> };
export async function adminEmergencyGet(request: Request, ctx: Ctx) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  return run(async () => {
    const { id } = await ctx.params;
    if (!await getPrisma().doctorProfile.findUnique({ where: { id }, select: { id: true } }))
      throw new EmergencyReviewError(404, 'ডাক্তার পাওয়া যায়নি।');
    return emergencyReviewView(id);
  });
}
export async function adminEmergencyPost(request: Request, ctx: Ctx) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  return run(async () => {
    const { id } = await ctx.params;
    const data = await body(request, decision);
    return { review: await decideEmergencyReview(id, auth.actor.id, data.action, data.scopes, data.note) };
  });
}
export async function adminEmergencyPolicyGet(request: Request) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  return run(async () => ({ minimum: await emergencyMinimum() }));
}
export async function adminEmergencyPolicyPost(request: Request) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  return run(async () => {
    const data = await body(request, policy);
    await saveEmergencyMinimum(data.minimum, auth.actor.id);
    return data;
  });
}
