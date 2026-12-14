import { jsonOk } from "@/lib/api-response";
import { parseJsonBody, registryErrorResponse } from "@/lib/animal-registry/http";
import { patchAnimalBodySchema } from "@/lib/animal-registry/schemas";
import { getAnimal, patchAnimal } from "@/lib/animal-registry/service";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: RouteParams) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  try {
    return jsonOk({ animal: await getAnimal(auth.ctx.customerProfileId, id) });
  } catch (e) {
    return registryErrorResponse(e, "Could not load animal");
  }
}

export async function PATCH(request: Request, ctx: RouteParams) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;

  const body = await parseJsonBody(request, patchAnimalBodySchema);
  if (!body.ok) return body.response;

  try {
    return jsonOk({ animal: await patchAnimal(auth.ctx.customerProfileId, id, body.data) });
  } catch (e) {
    return registryErrorResponse(e, "Could not update animal");
  }
}
