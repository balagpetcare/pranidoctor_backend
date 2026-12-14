import { requireAdminPanelApiAccess } from "@/lib/admin-auth/api-guard";

import { adminBankRoute } from "../admin-bank-route.js";

type Ctx = { params: Promise<{ kind: string }> };

export async function POST(request: Request, context: Ctx) {
  const authError = await requireAdminPanelApiAccess();
  if (authError) return authError;
  const { kind } = await context.params;
  return adminBankRoute(kind, "create", request);
}
