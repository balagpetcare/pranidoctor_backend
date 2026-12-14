import { requireAdminPanelApiAccess } from "@/lib/admin-auth/api-guard";
import { jsonError, jsonOk } from "@/lib/api-response";

import { adminReadQuestionBank } from "../../../../../modules/telemed/service-care/question-bank.js";

export async function GET() {
  const authError = await requireAdminPanelApiAccess();
  if (authError) return authError;
  try {
    return jsonOk(await adminReadQuestionBank());
  } catch {
    return jsonError("DATABASE_ERROR", "Could not load the question bank", 500);
  }
}
