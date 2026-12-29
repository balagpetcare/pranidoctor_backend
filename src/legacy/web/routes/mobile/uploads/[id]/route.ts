import { MobileUploadPurpose, UploadedFileStatus } from "@/generated/prisma/client";
import { requireAdminPanelApiAccess } from "@/lib/admin-auth/api-guard";
import { jsonError } from "@/lib/api-response";
import { requireMobileAiTechnicianModuleUser } from "@/lib/mobile-ai-technician/mobile-module-guard";
import { prisma } from "@/lib/prisma";
import { requirePartnerUser } from "../../../../../../modules/partner-auth/partner-guard.js";
import {
  getSignedDownloadUrlForUploadedFile,
  getUploadedFileBytes,
} from "@/lib/storage/upload-download";

export const runtime = "nodejs";

/** Purposes safe to fetch without auth (opaque UUID; Image.network has no Bearer). */
const PUBLIC_DOWNLOAD_PURPOSES: MobileUploadPurpose[] = [
  MobileUploadPurpose.CUSTOMER_PROFILE_PHOTO,
  MobileUploadPurpose.CUSTOMER_COVER_IMAGE,
  MobileUploadPurpose.ANIMAL_PHOTO,
  MobileUploadPurpose.AI_TECHNICIAN_PROFILE_PHOTO,
  MobileUploadPurpose.AI_TECHNICIAN_COVER_IMAGE,
  MobileUploadPurpose.PARTNER_PROFILE_PHOTO,
  MobileUploadPurpose.PARTNER_PROFILE_COVER,
  // Breed photos managed by admin: shown to every farmer in the breed picker.
  MobileUploadPurpose.ADMIN_ANIMAL_BREED_IMAGE,
  // Product photos / videos / sheets of our own প্রাণী ডাক্তার products: shown to every farmer.
  MobileUploadPurpose.ADMIN_PD_PRODUCT_IMAGE,
  MobileUploadPurpose.ADMIN_PD_PRODUCT_VIDEO,
  MobileUploadPurpose.ADMIN_PD_PRODUCT_DOCUMENT,
  // Medicine pack photos managed by admin: shown to every farmer beside the suggested medicine.
  MobileUploadPurpose.ADMIN_DEWORM_LABEL,
  // Shop review photo: a customer attaches it to a review and every customer sees it on the product.
  MobileUploadPurpose.SHOP_REVIEW_PHOTO,
  MobileUploadPurpose.ADMIN_VACCINE_LABEL,
  // NID photos are identity documents: owner / admin only (see authorised branch below).
];

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!id?.trim()) {
    return jsonError("VALIDATION_ERROR", "আইডি প্রয়োজন", 400);
  }

  const row = await prisma.uploadedFile.findFirst({
    where: { id, status: UploadedFileStatus.ACTIVE },
    select: { ownerUserId: true, fileCategory: true },
  });
  if (!row) {
    return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
  }

  // Cropping and previewing an owned service image uses an authenticated response.
  if (new URL(request.url).searchParams.get("preview") === "1" &&
      row.fileCategory === MobileUploadPurpose.SERVICE_OFFERING_IMAGE) {
    const auth = await requirePartnerUser(request);
    if (!auth.ok) return auth.response;
    if (row.ownerUserId !== auth.userId) return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
    const file = await getUploadedFileBytes(id);
    if (file === "NOT_FOUND") return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
    if (file === "NOT_CONFIGURED" || file === "READ_FAILED") return jsonError("STORAGE_READ_FAILED", "ছবি খোলা যায়নি", 503);
    if (file.body.length > 8 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.contentType))
      return jsonError("INVALID_FILE", "ছবিটি প্রিভিউ করা যাচ্ছে না", 415);
    return new Response(new Uint8Array(file.body), { headers: {
      "Content-Type": file.contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  }

  const approvedServiceImage = row.fileCategory === MobileUploadPurpose.SERVICE_OFFERING_IMAGE
    ? await prisma.providerServiceImage.findFirst({ where: { uploadedFileId: id, approval: "APPROVED" }, select: { id: true } })
    : null;
  if (PUBLIC_DOWNLOAD_PURPOSES.includes(row.fileCategory) || approvedServiceImage) {
    // Stream the bytes (no redirect): a presigned link would point at the storage
    // host (LAN / 127.0.0.1 in dev), which the phone cannot reach.
    const file = await getUploadedFileBytes(id);
    if (file === "NOT_FOUND") {
      return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
    }
    if (file === "NOT_CONFIGURED") {
      return jsonError("STORAGE_NOT_CONFIGURED", "স্টোরেজ কনফিগার করা নেই", 503);
    }
    if (file === "READ_FAILED") {
      return jsonError("STORAGE_READ_FAILED", "ফাইল পড়া যায়নি", 502);
    }
    return new Response(new Uint8Array(file.body), {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.body.length),
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const SEMEN_TEMPLATE_MEDIA_DOWNLOAD_PURPOSES: MobileUploadPurpose[] = [
    MobileUploadPurpose.ADMIN_SEMEN_TEMPLATE_COVER,
    MobileUploadPurpose.ADMIN_SEMEN_TEMPLATE_GALLERY,
    MobileUploadPurpose.ADMIN_SEMEN_TEMPLATE_VIDEO,
  ];

  if (SEMEN_TEMPLATE_MEDIA_DOWNLOAD_PURPOSES.includes(row.fileCategory)) {
    const auth = await requireMobileAiTechnicianModuleUser(request);
    if (!auth.ok) return auth.response;
    const signed = await getSignedDownloadUrlForUploadedFile(id);
    if (signed === "NOT_FOUND") {
      return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
    }
    if (signed === "NOT_CONFIGURED") {
      return jsonError("STORAGE_NOT_CONFIGURED", "স্টোরেজ কনফিগার করা নেই", 503);
    }
    return Response.redirect(signed.url, 302);
  }

  // Private files (identity / verification documents, attachments): owner or admin panel only.
  const bearerAuth = await requirePartnerUser(request);
  let allowed = bearerAuth.ok && row.ownerUserId === bearerAuth.userId;
  if (!allowed && !bearerAuth.ok) {
    // No valid mobile bearer: an admin-panel session may review documents.
    allowed = (await requireAdminPanelApiAccess(request)) === null;
  }
  if (!allowed) {
    // 404 (not 403) so private file ids are not confirmable.
    return bearerAuth.ok
      ? jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404)
      : bearerAuth.response;
  }

  // Partner document previews stay on the authenticated API connection.
  // Never expose a private storage URL to the Flutter client.
  if (new URL(request.url).searchParams.get("preview") === "1" &&
      row.fileCategory === MobileUploadPurpose.PARTNER_DOCUMENT &&
      bearerAuth.ok && row.ownerUserId === bearerAuth.userId) {
    const file = await getUploadedFileBytes(id);
    if (file === "NOT_FOUND") return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
    if (file === "NOT_CONFIGURED" || file === "READ_FAILED") {
      return jsonError("STORAGE_READ_FAILED", "নথি খোলা যায়নি", 503);
    }
    if (file.body.length > 8 * 1024 * 1024 ||
        !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.contentType)) {
      return jsonError("INVALID_FILE", "ফাইলটি প্রিভিউ করা যাচ্ছে না", 415);
    }
    return new Response(new Uint8Array(file.body), {
      headers: {
        "Content-Type": file.contentType,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const signed = await getSignedDownloadUrlForUploadedFile(id);
  if (signed === "NOT_FOUND") {
    return jsonError("NOT_FOUND", "ফাইল পাওয়া যায়নি", 404);
  }
  if (signed === "NOT_CONFIGURED") {
    return jsonError("STORAGE_NOT_CONFIGURED", "স্টোরেজ কনফিগার করা নেই", 503);
  }

  return Response.redirect(signed.url, 302);
}
