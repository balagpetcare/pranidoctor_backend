import { jsonError, jsonOk } from "@/lib/api-response";
import { requireMobileAiTechnicianActor } from "@/lib/mobile-ai-technician/mobile-module-guard";
import { aiEarningsFor } from "@modules/partner-auth/partner-ai-earnings.js";
import { getAiFeeSettings } from "@modules/partner-auth/partner-fee-settings.service.js";

/**
 * The technician's AI money in full: today, this week and this month, the per-day bars and the recent services.
 *
 * The dashboard carries the flattened totals for its cards; this route carries the whole breakdown, so the earnings
 * screen does not have to ask three questions to draw one page.
 */
export async function GET(request: Request) {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;

  try {
    const earnings = await aiEarningsFor(
      auth.ctx.technicianProfileId,
      await getAiFeeSettings(),
    );
    return jsonOk({ earnings });
  } catch {
    return jsonError("DATABASE_ERROR", "আয়ের হিসাব আনা যায়নি।", 500);
  }
}
