import { jsonError, jsonOk } from "@/lib/api-response";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";
import { getSiteForCustomer, updateSiteForCustomer } from "@/lib/mobile-farms/site-service";
import { updateSiteBodySchema } from "@/lib/mobile-farms/site-schemas";

/** The customer's one farm and its sections. */
export async function GET(request: Request) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  try {
    return jsonOk(await getSiteForCustomer(auth.ctx.customerProfileId));
  } catch {
    return jsonError("DATABASE_ERROR", "Could not load farm", 500);
  }
}

/** Edit the farm's name, photo and address (one place for all sections). */
export async function PUT(request: Request) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError("INVALID_JSON", "Request body must be JSON", 400);
  }
  const parsed = updateSiteBodySchema.safeParse(json);
  if (!parsed.success) {
    return jsonError("VALIDATION_ERROR", "Invalid farm payload", 422, parsed.error.flatten());
  }
  try {
    const site = await updateSiteForCustomer(auth.ctx.customerProfileId, parsed.data);
    return jsonOk({ site });
  } catch (e) {
    if (e instanceof Error && e.message === "SITE_NAME_REQUIRED") {
      return jsonError("VALIDATION_ERROR", "Farm name is required", 422);
    }
    return jsonError("DATABASE_ERROR", "Could not update farm", 500);
  }
}
