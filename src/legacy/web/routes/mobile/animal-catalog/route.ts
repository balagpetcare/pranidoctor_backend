import { jsonError, jsonOk } from "@/lib/api-response";
import { catalogQuerySchema } from "@/lib/animal-registry/schemas";
import { registryErrorResponse } from "@/lib/animal-registry/http";
import { listCatalog } from "@/lib/animal-registry/service";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";

function publicBaseUrl(request: Request): string {
  const fromEnv = process.env.APP_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const host = request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "http";
  return host ? `${proto}://${host}` : "http://localhost:3000";
}

/** Species + breeds with Bangla/English labels and the photo rules for each species. */
export async function GET(request: Request) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const parsed = catalogQuerySchema.safeParse({
    farmId: url.searchParams.get("farmId") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
  });
  if (!parsed.success) {
    return jsonError("VALIDATION_ERROR", "Invalid query parameters", 422, parsed.error.flatten());
  }
  try {
    const species = await listCatalog(auth.ctx.customerProfileId, parsed.data);
    const base = publicBaseUrl(request);
    return jsonOk({
      species: species.map((s) => ({
        ...s,
        breeds: s.breeds.map((b) => ({ ...b, imageUrl: b.imageUrl && b.imageUrl.startsWith("/") ? `${base}${b.imageUrl}` : b.imageUrl })),
      })),
    });
  } catch (e) {
    return registryErrorResponse(e, "Could not load animal catalog");
  }
}
