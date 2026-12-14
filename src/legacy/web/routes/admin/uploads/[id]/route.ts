import { jsonError } from "@/lib/api-response";
import { requireAdminApiActor } from "@/lib/admin-auth/api-guard";
import { UploadedFileStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getUploadedFileBytes } from "@/lib/storage/upload-download";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const admin = await requireAdminApiActor();
  if (!admin.ok) return admin.response;

  const { id } = await context.params;
  if (!id?.trim()) {
    return jsonError("VALIDATION_ERROR", "আইডি প্রয়োজন", 400);
  }

  const exists = await prisma.uploadedFile.findFirst({
    where: { id, status: UploadedFileStatus.ACTIVE },
    select: { id: true },
  });
  if (!exists) {
    return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
  }

  // Stream through the API: a presigned link would point at the storage host (127.0.0.1 / LAN), which the browser may not reach.
  const file = await getUploadedFileBytes(id);
  if (file === "NOT_FOUND") return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
  if (file === "NOT_CONFIGURED") return jsonError("STORAGE_NOT_CONFIGURED", "স্টোরেজ কনফিগার করা নেই", 503);
  if (file === "READ_FAILED") return jsonError("STORAGE_READ_FAILED", "ফাইল পড়া যায়নি — স্টোরেজ (MinIO) চালু আছে কি না দেখুন", 502);

  return new Response(new Uint8Array(file.body), {
    status: 200,
    headers: { "Content-Type": file.contentType, "Cache-Control": "private, max-age=300" },
  });
}
