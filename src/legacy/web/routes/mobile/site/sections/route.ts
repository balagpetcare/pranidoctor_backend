import { jsonError, jsonOk } from "@/lib/api-response";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";
import { typeErrorResponse } from "@/lib/mobile-farms/errors";
import { addSectionForCustomer } from "@/lib/mobile-farms/site-service";
import { createSectionBodySchema } from "@/lib/mobile-farms/site-schemas";

/** Adds a section (e.g. dairy, fattening, poultry). 409 FARM_TYPE_ALREADY_EXISTS when it already exists. */
export async function POST(request: Request) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError("INVALID_JSON", "Request body must be JSON", 400);
  }
  const parsed = createSectionBodySchema.safeParse(json);
  if (!parsed.success) {
    return jsonError("VALIDATION_ERROR", "Invalid section payload", 422, parsed.error.flatten());
  }
  try {
    const section = await addSectionForCustomer(auth.ctx.customerProfileId, parsed.data);
    return jsonOk({ section });
  } catch (e) {
    if (e instanceof Error && e.message === "SITE_NOT_FOUND") {
      return jsonError("NOT_FOUND", "Create your farm first", 404);
    }
    if (e instanceof Error && e.message === "SITE_ADDRESS_REQUIRED") {
      return jsonError("SITE_ADDRESS_REQUIRED", "Set your farm address first", 422);
    }
    if (e instanceof Error) {
      const m = typeErrorResponse(e.message);
      if (m) return m;
    }
    return jsonError("DATABASE_ERROR", "Could not add section", 500);
  }
}
