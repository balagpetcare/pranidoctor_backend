import type { Readable } from 'node:stream';

import type { IStorageProvider } from './storage-provider.interface.js';

export interface StoredPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}

export interface ObjectHead {
  sizeBytes: number;
  etag?: string | undefined;
  contentType?: string | undefined;
}

export interface IncompleteUpload {
  key: string;
  uploadId: string;
  initiatedAt: Date;
}

/**
 * Capabilities the centralized media system needs beyond simple put/get:
 * multipart uploads, ranged reads (signature checks without downloading the file),
 * streaming (checksums, FFmpeg input) and prefix deletes (orphan cleanup).
 * Implemented by the S3/MinIO adapter; local/disabled adapters do not provide it.
 */
export interface IMultipartStorage {
  createMultipartUpload(input: {
    key: string;
    contentType: string;
    metadata?: Record<string, string> | undefined;
  }): Promise<{ uploadId: string }>;
  /** Presigned PUT for one part; uses the public endpoint when configured. */
  signUploadPart(input: {
    key: string;
    uploadId: string;
    partNumber: number;
    expiresIn: number;
  }): Promise<string>;
  /**
   * Uploads one part from this server. Needed where the browser cannot PUT to the storage endpoint
   * (the admin CSP allows only `connect-src 'self' https:`), so the part travels through our API.
   */
  uploadPart(input: {
    key: string;
    uploadId: string;
    partNumber: number;
    body: Buffer;
  }): Promise<StoredPart>;
  /** All parts storage actually holds (paginated internally). */
  listParts(input: { key: string; uploadId: string }): Promise<StoredPart[]>;
  completeMultipartUpload(input: {
    key: string;
    uploadId: string;
    parts: ReadonlyArray<{ partNumber: number; etag: string }>;
  }): Promise<{ etag?: string | undefined }>;
  abortMultipartUpload(input: { key: string; uploadId: string }): Promise<void>;
  listIncompleteUploads(input: { prefix: string }): Promise<IncompleteUpload[]>;

  headObject(key: string): Promise<ObjectHead | null>;
  /** Inclusive byte range, e.g. (0, 65535) for the first 64 KiB. */
  getObjectRange(key: string, start: number, endInclusive: number): Promise<Buffer>;
  getObjectStream(key: string): Promise<Readable>;
  putObjectStream(input: {
    key: string;
    body: Readable | Buffer;
    contentType: string;
    contentLength: number;
    cacheControl?: string | undefined;
  }): Promise<void>;
  /** Deletes up to 1000 keys per request; returns number deleted. */
  deleteObjects(keys: readonly string[]): Promise<number>;
  listKeys(prefix: string): Promise<string[]>;
}

export type MultipartCapableStorage = IStorageProvider & IMultipartStorage;

export function isMultipartCapable(p: IStorageProvider): p is MultipartCapableStorage {
  const c = p as Partial<IMultipartStorage>;
  return (
    typeof c.createMultipartUpload === 'function' &&
    typeof c.signUploadPart === 'function' &&
    typeof c.completeMultipartUpload === 'function' &&
    typeof c.getObjectRange === 'function'
  );
}
