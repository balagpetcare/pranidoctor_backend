import { jsonError, jsonOk } from "@/lib/api-response";
import { requireMobileAiTechnicianActor } from "@/lib/mobile-ai-technician/mobile-module-guard";
import { pregnancyCheckBodySchema, recordPregnancyCheck } from "@/lib/mobile-ai-technician/semen-batch-service";

type Ctx = { params: Promise<{ recordId: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const { recordId } = await ctx.params;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError("INVALID_JSON", "অনুরোধ JSON হতে হবে", 400);
  }
  const parsed = pregnancyCheckBodySchema.safeParse(json);
  if (!parsed.success) return jsonError("VALIDATION_ERROR", "তথ্য সঠিক নয়", 422, parsed.error.flatten());
  try {
    const r = await recordPregnancyCheck(auth.ctx.technicianProfileId, auth.ctx.userId, recordId, parsed.data);
    if (!r.ok) {
      return r.code === "NOT_FOUND"
        ? jsonError("NOT_FOUND", "রেকর্ড পাওয়া যায়নি", 404)
        : jsonError("INVALID_DATE", "পরীক্ষার তারিখ সেবার আগে হতে পারে না", 422);
    }
    return jsonOk({ id: r.id }, { status: 201 });
  } catch {
    return jsonError("DATABASE_ERROR", "সংরক্ষণ করা যায়নি", 500);
  }
}
