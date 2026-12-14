import { jsonOk } from "@/lib/api-response";
import { parseJsonBody, registryErrorResponse } from "@/lib/animal-registry/http";
import { createAnimalBodySchema } from "@/lib/animal-registry/schemas";
import { createAnimal, listAnimals } from "@/lib/animal-registry/service";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";

export async function GET(request: Request) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  try {
    const animals = await listAnimals(auth.ctx.customerProfileId, {
      farmId: url.searchParams.get("farmId") ?? undefined,
      kind: kind === "LARGE" || kind === "PET" ? kind : undefined,
      includeArchived: url.searchParams.get("includeArchived") === "true",
      unassigned: url.searchParams.get("unassigned") === "true",
    });
    return jsonOk({ animals });
  } catch (e) {
    return registryErrorResponse(e, "Could not load animals");
  }
}

export async function POST(request: Request) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;

  const body = await parseJsonBody(request, createAnimalBodySchema);
  if (!body.ok) return body.response;

  try {
    const animal = await createAnimal(auth.ctx.customerProfileId, body.data);
    return jsonOk({ animal }, { status: 201 });
  } catch (e) {
    return registryErrorResponse(e, "Could not create animal");
  }
}
