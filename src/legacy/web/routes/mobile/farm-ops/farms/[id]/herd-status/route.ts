import { jsonError, jsonOk } from "@/lib/api-response";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";
import { farmHerdStatus } from "@modules/farm-ops/herd-status.service.js";

/** Weight and pregnancy status of every active animal in one section. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const result = await farmHerdStatus(auth.ctx.customerProfileId, id);
  return result.ok ? jsonOk(result.data) : jsonError(result.code, result.message, result.httpStatus);
}
