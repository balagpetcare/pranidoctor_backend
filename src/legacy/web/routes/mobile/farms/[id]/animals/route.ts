import { jsonOk } from "@/lib/api-response";
import { parseJsonBody, registryErrorResponse } from "@/lib/animal-registry/http";
import { assignAnimalsBodySchema } from "@/lib/animal-registry/schemas";
import { assignAnimalsToFarm, listAnimals } from "@/lib/animal-registry/service";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";

type RouteContext = { params: Promise<{ id: string }> };

/** Animals currently in this farm. */
export async function GET(request: Request, context: RouteContext) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  try {
    return jsonOk({ animals: await listAnimals(auth.ctx.customerProfileId, { farmId: id }) });
  } catch (e) {
    return registryErrorResponse(e, "Could not load farm animals");
  }
}

/** Adds registered animals to this farm. Only animals matching the farm type are accepted. */
export async function POST(request: Request, context: RouteContext) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const body = await parseJsonBody(request, assignAnimalsBodySchema);
  if (!body.ok) return body.response;
  try {
    const animals = await assignAnimalsToFarm(auth.ctx.customerProfileId, id, body.data.animalIds);
    return jsonOk({ animals });
  } catch (e) {
    return registryErrorResponse(e, "Could not add animals to farm");
  }
}
