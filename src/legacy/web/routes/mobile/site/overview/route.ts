import { jsonError, jsonOk } from "@/lib/api-response";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";
import { farmSiteOverview } from "@modules/farm-ops/site-overview.service.js";

/** Summed numbers for every section of the customer's farm, for the farm home. */
export async function GET(request: Request) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  try {
    const result = await farmSiteOverview(auth.ctx.customerProfileId);
    if (!result.ok) return jsonError(result.code, result.message, result.httpStatus);
    return jsonOk(result.data);
  } catch {
    return jsonError("DATABASE_ERROR", "Could not load the farm overview", 500);
  }
}
