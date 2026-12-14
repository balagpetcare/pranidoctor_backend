import { jsonError, jsonOk } from "@/lib/api-response";
import { ZodError } from "zod";

import { BankError, adminWrite } from "../../../../../modules/telemed/service-care/question-bank.js";

const KINDS = { categories: "category", items: "item", sets: "set", groups: "group", terms: "term" } as const;

export async function adminBankRoute(
  kindParam: string,
  op: "create" | "update" | "delete",
  request: Request,
  id?: string,
): Promise<Response> {
  const kind = KINDS[kindParam as keyof typeof KINDS];
  if (!kind) return jsonError("NOT_FOUND", "Unknown kind", 404);
  let body: unknown = {};
  if (op !== "delete") {
    try {
      body = await request.json();
    } catch {
      return jsonError("INVALID_JSON", "Request body must be JSON", 400);
    }
  }
  try {
    const row = await adminWrite(kind, op, body, id);
    return jsonOk({ row }, { status: op === "create" ? 201 : 200 });
  } catch (e) {
    if (e instanceof ZodError) return jsonError("VALIDATION_ERROR", e.issues[0]?.message ?? "Invalid payload", 422, e.flatten());
    if (e instanceof BankError) {
      const status = e.code === "NOT_FOUND" ? 404 : 409;
      return jsonError(e.code, e.message, status);
    }
    return jsonError("DATABASE_ERROR", "Could not save", 500);
  }
}
