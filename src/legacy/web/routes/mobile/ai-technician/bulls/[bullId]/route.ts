import { jsonError, jsonOk } from "@/lib/api-response";
import { getApprovedBullForTechnician } from "@/lib/mobile-ai-technician/bull-dossier-service";
import { requireMobileAiTechnicianActor } from "@/lib/mobile-ai-technician/mobile-module-guard";

type RouteContext = { params: Promise<{ bullId: string }> };

/** GET /api/mobile/ai-technician/bulls/:bullId — the approved dossier of one bull, read-only. */
export async function GET(request: Request, ctx: RouteContext) {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;

  const { bullId } = await ctx.params;

  try {
    const bull = await getApprovedBullForTechnician(bullId);
    if (!bull) return jsonError("NOT_FOUND", "এই ষাঁড়ের অনুমোদিত তথ্য নেই", 404);
    return jsonOk({ bull });
  } catch {
    return jsonError("DATABASE_ERROR", "ষাঁড়ের তথ্য পড়া যায়নি", 500);
  }
}
