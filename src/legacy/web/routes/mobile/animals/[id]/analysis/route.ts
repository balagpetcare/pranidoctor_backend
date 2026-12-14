import { jsonOk } from "@/lib/api-response";
import { registryErrorResponse } from "@/lib/animal-registry/http";
import { requestAnalysis } from "@/lib/animal-registry/service";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * The app calls this when the owner opens the animal profile. Registration never runs the AI;
 * this starts (or returns) the analysis that estimates weight and suggests next steps.
 */
export async function POST(request: Request, ctx: RouteParams) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  try {
    return jsonOk({ analysis: await requestAnalysis(auth.ctx.customerProfileId, id) });
  } catch (e) {
    return registryErrorResponse(e, "Could not start analysis");
  }
}
