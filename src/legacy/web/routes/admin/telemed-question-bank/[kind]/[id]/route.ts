import { requireAdminPanelApiAccess } from "@/lib/admin-auth/api-guard";

import { adminBankRoute } from "../../admin-bank-route.js";

type Ctx = { params: Promise<{ kind: string; id: string }> };

export async function PATCH(request: Request, context: Ctx) {
  const authError = await requireAdminPanelApiAccess();
  if (authError) return authError;
  const { kind, id } = await context.params;
  return adminBankRoute(kind, "update", request, id);
}

export async function DELETE(request: Request, context: Ctx) {
  const authError = await requireAdminPanelApiAccess();
  if (authError) return authError;
  const { kind, id } = await context.params;
  return adminBankRoute(kind, "delete", request, id);
}
