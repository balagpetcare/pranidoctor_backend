import { jsonOk } from "@/lib/api-response";
import { registryErrorResponse } from "@/lib/animal-registry/http";
import { archiveAnimal } from "@/lib/animal-registry/service";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";

type RouteParams = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: RouteParams) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  try {
    return jsonOk({ animal: await archiveAnimal(auth.ctx.customerProfileId, id) });
  } catch (e) {
    return registryErrorResponse(e, "Could not archive animal");
  }
}
