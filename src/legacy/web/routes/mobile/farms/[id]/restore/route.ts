import { jsonError, jsonOk } from "@/lib/api-response";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";
import { restoreFarmForCustomer } from "@/lib/mobile-farms/farm-service";
import { typeErrorResponse } from "@/lib/mobile-farms/errors";

type RouteContext = { params: Promise<{ id: string }> };

/** Brings an archived farm back. Fails with 409 if the same type is already active. */
export async function POST(request: Request, context: RouteContext) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const farm = await restoreFarmForCustomer(auth.ctx.customerProfileId, id);
    return jsonOk({ farm });
  } catch (e) {
    if (e instanceof Error && e.message === "FARM_NOT_FOUND") {
      return jsonError("NOT_FOUND", "Archived farm not found", 404);
    }
    if (e instanceof Error) {
      const m = typeErrorResponse(e.message);
      if (m) return m;
    }
    return jsonError("DATABASE_ERROR", "Could not restore farm", 500);
  }
}
