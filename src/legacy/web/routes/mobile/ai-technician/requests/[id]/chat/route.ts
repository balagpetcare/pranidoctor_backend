import { jsonError, jsonOk } from "@/lib/api-response";
import { openChatForAiRequest } from "@/lib/mobile-ai-technician/technician-ai-requests-service";
import { requireMobileAiTechnicianActor } from "@/lib/mobile-ai-technician/mobile-module-guard";

type RouteContext = { params: Promise<{ id: string }> };

/** The farmer chat thread for a job this technician holds. Messages go through the existing telemed chat routes. */
export async function POST(request: Request, ctx: RouteContext) {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;

  try {
    const result = await openChatForAiRequest({
      technicianProfileId: auth.ctx.technicianProfileId,
      requestId: id,
    });
    if (!result.ok) {
      if (result.code === "INVALID_STATUS") {
        return jsonError("INVALID_STATUS", "অনুরোধ গ্রহণের পর চ্যাট খুলবে।", 409);
      }
      return jsonError("NOT_FOUND", "অনুরোধটি পাওয়া যায়নি।", 404);
    }
    return jsonOk({ threadId: result.threadId });
  } catch {
    return jsonError("DATABASE_ERROR", "চ্যাট খোলা যায়নি।", 500);
  }
}
