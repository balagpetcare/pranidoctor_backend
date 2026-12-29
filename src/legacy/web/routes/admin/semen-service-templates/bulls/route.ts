import { adminListBullOptions } from "@/lib/admin-semen/templates-service";
import { jsonError, jsonOk } from "@/lib/api-response";
import { requireAdminPanelApiAccess } from "@/lib/admin-auth/api-guard";

/** The bull options for the template form, scoped to the provider the admin picked. */
export async function GET(request: Request) {
  const authError = await requireAdminPanelApiAccess();
  if (authError) return authError;

  const semenProviderId = new URL(request.url).searchParams.get("semenProviderId")?.trim();
  if (!semenProviderId) {
    return jsonError("VALIDATION_ERROR", "semenProviderId is required", 422);
  }

  try {
    return jsonOk({ bulls: await adminListBullOptions(semenProviderId) });
  } catch {
    return jsonError("DATABASE_ERROR", "Could not load bulls", 500);
  }
}
