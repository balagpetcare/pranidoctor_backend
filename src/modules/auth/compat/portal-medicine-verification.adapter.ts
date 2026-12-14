import { z } from 'zod';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { medicineEntityAction, medicineReviewers } from '../../portal/medicine-verification.service.js';
async function body(r: Request) { try { return await r.json(); } catch { return null; } }
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('SUBMIT') }), z.object({ action: z.literal('VET_PASS'), note: z.string().max(2000).optional() }), z.object({ action: z.literal('VET_REJECT'), note: z.string().min(3).max(2000) }), z.object({ action: z.literal('FINAL_APPROVE'), note: z.string().max(2000).optional() }), z.object({ action: z.literal('FINAL_REJECT'), note: z.string().min(3).max(2000) }),
]);
export async function handleMedicineReview(request: Request, entity: 'BRAND' | 'VACCINE', id: string) {
  const a = await requireAdminApiActor(request); if (!a.ok) return a.response;
  const parsed = action.safeParse(await body(request)); if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়।', 422);
  const r = await medicineEntityAction(entity, id, { id: a.actor.id, role: String(a.actor.role) }, parsed.data as any);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}
export async function handleMedicineReviewers(request: Request) {
  const a = await requireAdminApiActor(request); if (!a.ok) return a.response;
  const r = await medicineReviewers({ id: a.actor.id, role: String(a.actor.role) });
  return r.ok ? jsonOk({ reviewers: r.data }) : jsonError(r.code, r.message, r.httpStatus);
}
