import { jsonError, jsonOk } from "@/lib/api-response";
import { listTechnicianPregnancyFollowUps } from "@/lib/mobile-ai-technician/technician-ai-requests-service";
import { requireMobileAiTechnicianActor } from "@/lib/mobile-ai-technician/mobile-module-guard";

const BUCKETS = ["overdue", "today", "upcoming", "done", "all"] as const;
type Bucket = (typeof BUCKETS)[number];

function bucketOf(raw: string | null): Bucket {
  return BUCKETS.find((value) => value === raw) ?? "all";
}

function intParam(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export async function GET(request: Request) {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);

  try {
    const result = await listTechnicianPregnancyFollowUps({
      technicianProfileId: auth.ctx.technicianProfileId,
      bucket: bucketOf(url.searchParams.get("bucket")),
      limit: intParam(url.searchParams.get("limit"), 30),
      offset: intParam(url.searchParams.get("offset"), 0),
    });
    return jsonOk(result);
  } catch {
    return jsonError("DATABASE_ERROR", "ফলোআপ তালিকা পড়া যায়নি", 500);
  }
}
