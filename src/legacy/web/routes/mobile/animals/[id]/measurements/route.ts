import { jsonOk } from "@/lib/api-response";
import { parseJsonBody, registryErrorResponse } from "@/lib/animal-registry/http";
import { addMeasurementBodySchema } from "@/lib/animal-registry/schemas";
import { addMeasurement } from "@/lib/animal-registry/service";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: RouteParams) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;

  const body = await parseJsonBody(request, addMeasurementBodySchema);
  if (!body.ok) return body.response;

  try {
    const animal = await addMeasurement(auth.ctx.customerProfileId, id, body.data.measurement);
    return jsonOk({ animal }, { status: 201 });
  } catch (e) {
    return registryErrorResponse(e, "Could not save measurement");
  }
}
