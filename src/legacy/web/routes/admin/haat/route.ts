import { requireAdminApiActor } from "@/lib/admin-auth/api-guard";
import { jsonError, jsonOk } from "@/lib/api-response";
import { readHaatAdmin, writeHaatAdmin } from "../../../../../modules/haat/haat.admin.js";
import { HaatError } from "../../../../../modules/haat/haat.errors.js";

export const runtime = "nodejs";

function failure(error: unknown): Response {
  if (error instanceof HaatError) return jsonError(error.code, error.messageBn, error.status);
  console.error("[admin/haat]", error);
  return jsonError("DATABASE_ERROR", "হাটের তথ্য আনা বা সংরক্ষণ করা যায়নি", 500);
}

export async function GET(request: Request) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  try {
    return jsonOk(await readHaatAdmin(new URL(request.url).searchParams));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return jsonOk(await writeHaatAdmin(body, { id: auth.actor.id, role: auth.actor.role }));
  } catch (error) {
    return failure(error);
  }
}
