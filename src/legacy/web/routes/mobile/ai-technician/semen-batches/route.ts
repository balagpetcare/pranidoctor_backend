import { jsonError, jsonOk } from "@/lib/api-response";
import { requireMobileAiTechnicianModuleUser } from "@/lib/mobile-ai-technician/mobile-module-guard";
import {
  listBatchesForTechnician,
  listProvidersForBatchReport,
  reportSemenBatch,
  reportSemenBatchBodySchema,
} from "@/lib/mobile-ai-technician/semen-batch-service";

export async function GET(request: Request) {
  const auth = await requireMobileAiTechnicianModuleUser(request);
  if (!auth.ok) return auth.response;
  const providerId = new URL(request.url).searchParams.get("providerId")?.trim() || undefined;
  try {
    const [batches, providers] = await Promise.all([
      listBatchesForTechnician(auth.ctx.userId, providerId),
      listProvidersForBatchReport(),
    ]);
    return jsonOk({ batches, providers });
  } catch {
    return jsonError("DATABASE_ERROR", "লোড করা যায়নি", 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireMobileAiTechnicianModuleUser(request);
  if (!auth.ok) return auth.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError("INVALID_JSON", "অনুরোধ JSON হতে হবে", 400);
  }
  const parsed = reportSemenBatchBodySchema.safeParse(json);
  if (!parsed.success) return jsonError("VALIDATION_ERROR", "তথ্য সঠিক নয়", 422, parsed.error.flatten());
  try {
    const r = await reportSemenBatch(auth.ctx.userId, parsed.data);
    if (!r.ok) {
      return r.code === "PROVIDER_NOT_FOUND"
        ? jsonError("PROVIDER_NOT_FOUND", "সরবরাহকারী পাওয়া যায়নি", 404)
        : jsonError("BATCH_REJECTED", "এই ব্যাচটি গ্রহণযোগ্য নয়", 409);
    }
    return jsonOk({ batch: r.batch, created: r.created }, { status: r.created ? 201 : 200 });
  } catch {
    return jsonError("DATABASE_ERROR", "সংরক্ষণ করা যায়নি", 500);
  }
}
