import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { adminGetDoctorById, serializeDoctorDetail } from '../../../legacy/web/lib/admin-doctors/doctor-admin-service.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { decidePartnerApplication } from '../../partner-auth/partner-review.service.js';

async function approve(request: Request, ctx: { params: Promise<{ id: string }> }, action: 'approve' | 'reactivate') {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const { id } = await ctx.params;
  const result = await decidePartnerApplication({ role: 'DOCTOR', profileId: id, action, adminUserId: auth.actor.id });
  if (!result.ok) return jsonError('REVIEW_FAILED', result.message, result.httpStatus);
  const doctor = await adminGetDoctorById(id);
  return doctor ? jsonOk({ doctor: serializeDoctorDetail(doctor) }) : jsonError('NOT_FOUND', 'Doctor not found', 404);
}

export const handleAdminDoctorApprove = (request: Request, ctx: { params: Promise<{ id: string }> }) => approve(request, ctx, 'approve');
export const handleAdminDoctorReactivate = (request: Request, ctx: { params: Promise<{ id: string }> }) => approve(request, ctx, 'reactivate');
