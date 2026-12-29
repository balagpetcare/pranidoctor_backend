import { jsonError, jsonOk } from "@/lib/api-response";
import { getTechnicianAiServiceRecordById } from "@/lib/mobile-ai-technician/technician-ai-requests-service";
import { requireMobileAiTechnicianActor } from "@/lib/mobile-ai-technician/mobile-module-guard";

type RouteContext = { params: Promise<{ recordId: string }> };

export async function GET(request: Request, ctx: RouteContext) {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;

  const { recordId } = await ctx.params;

  try {
    const record = await getTechnicianAiServiceRecordById({
      technicianProfileId: auth.ctx.technicianProfileId,
      recordId,
    });
    if (!record) {
      return jsonError("NOT_FOUND", "সেবার রেকর্ড পাওয়া যায়নি", 404);
    }
    return jsonOk({ record });
  } catch {
    return jsonError("DATABASE_ERROR", "রেকর্ড পড়া যায়নি", 500);
  }
}
