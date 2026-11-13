import { UploadedFileStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

import { deleteObjectBytes, getObjectBytes } from "./s3-client.js";
import { getSignedGetObjectUrl } from "./s3-client.js";
import { getStorageEnv, isS3Configured } from "./storage-env.js";

export async function getActiveUploadedFileOrNull(id: string) {
  return prisma.uploadedFile.findFirst({
    where: { id, status: UploadedFileStatus.ACTIVE },
  });
}

export async function getSignedDownloadUrlForUploadedFile(
  id: string,
  expiresInSeconds = 300,
): Promise<{ url: string } | "NOT_FOUND" | "NOT_CONFIGURED"> {
  const row = await getActiveUploadedFileOrNull(id);
  if (!row) return "NOT_FOUND";
  const env = getStorageEnv();
  if (!isS3Configured(env)) {
    return "NOT_CONFIGURED";
  }
  const url = await getSignedGetObjectUrl({
    env,
    key: row.storageKey,
    expiresIn: expiresInSeconds,
  });
  return { url };
}

/**
 * Reads the object through the API instead of redirecting to a presigned storage URL.
 * Phones cannot open presigned links that point at a LAN/localhost storage endpoint,
 * so public images (avatars, covers, ...) are streamed from here.
 */
export async function getUploadedFileBytes(
  id: string,
): Promise<
  | { body: Buffer; contentType: string }
  | "NOT_FOUND"
  | "NOT_CONFIGURED"
  | "READ_FAILED"
> {
  const row = await getActiveUploadedFileOrNull(id);
  if (!row) return "NOT_FOUND";
  const env = getStorageEnv();
  if (!isS3Configured(env)) return "NOT_CONFIGURED";
  try {
    const obj = await getObjectBytes({ env, key: row.storageKey });
    return {
      body: obj.body,
      contentType: row.mimeType || obj.contentType || "application/octet-stream",
    };
  } catch {
    return "READ_FAILED";
  }
}

export async function deleteUploadedFileById(
  id: string,
  ownerUserId: string,
): Promise<"OK" | "NOT_FOUND" | "NOT_CONFIGURED" | "DELETE_FAILED"> {
  const row = await prisma.uploadedFile.findFirst({
    where: { id, ownerUserId, status: UploadedFileStatus.ACTIVE },
  });
  if (!row) return "NOT_FOUND";

  const env = getStorageEnv();
  if (!isS3Configured(env)) return "NOT_CONFIGURED";

  try {
    await deleteObjectBytes({ env, key: row.storageKey });
    await prisma.uploadedFile.update({
      where: { id: row.id },
      data: { status: UploadedFileStatus.DELETED },
    });
    return "OK";
  } catch {
    return "DELETE_FAILED";
  }
}
