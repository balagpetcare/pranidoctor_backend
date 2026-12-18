import { requireAdminApiActor } from "@/lib/admin-auth/api-guard";
import { adminGetTechnicianById } from "@/lib/admin-ai-technicians/technician-admin-service";
import { adminSetCoverage } from '@modules/partner-auth/partner-coverage.service.js';
import { technicianMutationErrorResponse } from "@/lib/admin-ai-technicians/mutation-errors";
import { workingAreasBodySchema } from "@/lib/admin-ai-technicians/schemas";
import { jsonError, jsonOk } from "@/lib/api-response";

type RouteCtx = { params: Promise<{ id: string }> };

export async function PUT(request: Request, ctx: RouteCtx) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError("INVALID_JSON", "Request body must be JSON", 400);
  }

  const parsed = workingAreasBodySchema.safeParse(json);
  if (!parsed.success) {
    return jsonError(
      "VALIDATION_ERROR",
      "Invalid working areas payload",
      422,
      parsed.error.flatten(),
    );
  }

  try {
    const result = await adminSetCoverage('AI_TECHNICIAN', id, parsed.data.areaIds, auth.actor.id, auth.actor.role);
    if (!result.ok) return jsonError(result.code, result.message, result.httpStatus);
    const technician = await adminGetTechnicianById(id);
    if (!technician) {
      return jsonError("NOT_FOUND", "Technician not found", 404);
    }
    return jsonOk({ technician });
  } catch (e) {
    const mapped = technicianMutationErrorResponse(e);
    if (mapped) return mapped;
    throw e;
  }
}
