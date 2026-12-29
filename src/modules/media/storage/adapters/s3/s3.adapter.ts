import type { Readable } from 'node:stream';

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { logDebug, logWarn } from '../../../../../shared/logger/logger.js';

import type {
  IMultipartStorage,
  IncompleteUpload,
  ObjectHead,
  StoredPart,
} from '../../interfaces/multipart-storage.interface.js';
import type {
  IStorageProvider,
  PutObjectInput,
  PutObjectResult,
  SignedUrlOptions,
  StorageConfig,
  StorageHealthResult,
} from '../../interfaces/storage-provider.interface.js';

export class S3StorageAdapter implements IStorageProvider, IMultipartStorage {
  readonly name: string = 'S3StorageAdapter';
  private client: S3Client | null = null;
  private presignClient: S3Client | null = null;

  constructor(private readonly config: StorageConfig) {}

  isConfigured(): boolean {
    return (
      Boolean(this.config.bucket) &&
      Boolean(this.config.accessKeyId) &&
      Boolean(this.config.secretAccessKey)
    );
  }

  protected getClient(): S3Client {
    if (!this.client) {
      const clientConfig: {
        region: string;
        forcePathStyle: boolean;
        credentials: { accessKeyId: string; secretAccessKey: string };
        endpoint?: string;
      } = {
        region: this.config.region,
        forcePathStyle: this.config.forcePathStyle,
        credentials: {
          accessKeyId: this.config.accessKeyId,
          secretAccessKey: this.config.secretAccessKey,
        },
      };

      if (this.config.endpoint) {
        clientConfig.endpoint = this.config.endpoint;
      }

      this.client = new S3Client(clientConfig);
    }
    return this.client;
  }

  /**
   * Client used ONLY to sign URLs handed to phones/browsers. Presigned URLs embed the host, so when the
   * storage endpoint is internal (LAN/Docker) a public HTTPS endpoint must be configured via
   * S3_PUBLIC_ENDPOINT. Optional checksums are disabled so plain HTTP clients can PUT without
   * computing CRC headers the signature would otherwise require.
   */
  protected getPresignClient(): S3Client {
    if (!this.presignClient) {
      const endpoint = process.env['S3_PUBLIC_ENDPOINT']?.trim() || this.config.endpoint;
      this.presignClient = new S3Client({
        region: this.config.region,
        forcePathStyle: this.config.forcePathStyle,
        credentials: {
          accessKeyId: this.config.accessKeyId,
          secretAccessKey: this.config.secretAccessKey,
        },
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        ...(endpoint ? { endpoint } : {}),
      });
    }
    return this.presignClient;
  }

  async putObject(input: PutObjectInput): Promise<PutObjectResult> {
    const client = this.getClient();

    const result = await client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        CacheControl: input.cacheControl ?? 'private, max-age=0, no-store',
        Metadata: input.metadata,
      })
    );

    logDebug('Object uploaded', {
      key: input.key,
      bucket: this.config.bucket,
      size: input.body.length,
    });

    const putResult: PutObjectResult = {
      key: input.key,
      bucket: this.config.bucket,
    };
    if (result.ETag) putResult.etag = result.ETag;
    return putResult;
  }

  async deleteObject(key: string): Promise<void> {
    const client = this.getClient();
    await client.send(
      new DeleteObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      })
    );
    logDebug('Object deleted', { key });
  }

  async objectExists(key: string): Promise<boolean> {
    const client = this.getClient();
    try {
      await client.send(
        new HeadObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
        })
      );
      return true;
    } catch {
      return false;
    }
  }

  async getSignedGetUrl(options: SignedUrlOptions): Promise<string> {
    const client = this.getPresignClient();
    const expiresIn = options.expiresIn ?? this.config.signedUrlExpirySeconds;
    const command = new GetObjectCommand({
      Bucket: this.config.bucket,
      Key: options.key,
    });
    return getSignedUrl(client, command, { expiresIn });
  }

  async getSignedPutUrl(options: SignedUrlOptions): Promise<string> {
    const client = this.getPresignClient();
    const expiresIn = options.expiresIn ?? this.config.signedUrlExpirySeconds;
    const command = new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: options.key,
    });
    return getSignedUrl(client, command, { expiresIn });
  }

  // ---- IMultipartStorage -------------------------------------------------------------------

  async createMultipartUpload(input: {
    key: string;
    contentType: string;
    metadata?: Record<string, string> | undefined;
  }): Promise<{ uploadId: string }> {
    const res = await this.getClient().send(
      new CreateMultipartUploadCommand({
        Bucket: this.config.bucket,
        Key: input.key,
        ContentType: input.contentType,
        CacheControl: 'private, max-age=0, no-store',
        ...(input.metadata ? { Metadata: input.metadata } : {}),
      })
    );
    if (!res.UploadId) throw new Error('Storage did not return an upload id');
    return { uploadId: res.UploadId };
  }

  async signUploadPart(input: {
    key: string;
    uploadId: string;
    partNumber: number;
    expiresIn: number;
  }): Promise<string> {
    return getSignedUrl(
      this.getPresignClient(),
      new UploadPartCommand({
        Bucket: this.config.bucket,
        Key: input.key,
        UploadId: input.uploadId,
        PartNumber: input.partNumber,
      }),
      { expiresIn: input.expiresIn }
    );
  }

  async uploadPart(input: { key: string; uploadId: string; partNumber: number; body: Buffer }): Promise<StoredPart> {
    const res = await this.getClient().send(
      new UploadPartCommand({
        Bucket: this.config.bucket,
        Key: input.key,
        UploadId: input.uploadId,
        PartNumber: input.partNumber,
        Body: input.body,
        ContentLength: input.body.length,
      })
    );
    return { partNumber: input.partNumber, etag: (res.ETag ?? '').replace(/"/g, ''), sizeBytes: input.body.length };
  }

  async listParts(input: { key: string; uploadId: string }): Promise<StoredPart[]> {    const parts: StoredPart[] = [];
    let marker: string | undefined;
    for (;;) {
      const res = await this.getClient().send(
        new ListPartsCommand({
          Bucket: this.config.bucket,
          Key: input.key,
          UploadId: input.uploadId,
          ...(marker ? { PartNumberMarker: marker } : {}),
        })
      );
      for (const p of res.Parts ?? []) {
        if (p.PartNumber !== undefined && p.ETag && p.Size !== undefined) {
          parts.push({ partNumber: p.PartNumber, etag: p.ETag.replace(/^"|"$/g, ''), sizeBytes: p.Size });
        }
      }
      if (!res.IsTruncated || res.NextPartNumberMarker === undefined) break;
      marker = String(res.NextPartNumberMarker);
    }
    return parts.sort((a, b) => a.partNumber - b.partNumber);
  }

  async completeMultipartUpload(input: {
    key: string;
    uploadId: string;
    parts: ReadonlyArray<{ partNumber: number; etag: string }>;
  }): Promise<{ etag?: string | undefined }> {
    const res = await this.getClient().send(
      new CompleteMultipartUploadCommand({
        Bucket: this.config.bucket,
        Key: input.key,
        UploadId: input.uploadId,
        MultipartUpload: {
          Parts: input.parts.map((p) => ({ PartNumber: p.partNumber, ETag: `"${p.etag.replace(/"/g, '')}"` })),
        },
      })
    );
    return { etag: res.ETag };
  }

  async abortMultipartUpload(input: { key: string; uploadId: string }): Promise<void> {
    try {
      await this.getClient().send(
        new AbortMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: input.key,
          UploadId: input.uploadId,
        })
      );
    } catch (error) {
      // Aborting an already-completed/aborted upload is not an error for callers.
      const name = (error as { name?: string }).name;
      if (name !== 'NoSuchUpload') throw error;
    }
  }

  async listIncompleteUploads(input: { prefix: string }): Promise<IncompleteUpload[]> {
    const out: IncompleteUpload[] = [];
    let keyMarker: string | undefined;
    let uploadIdMarker: string | undefined;
    for (;;) {
      const res = await this.getClient().send(
        new ListMultipartUploadsCommand({
          Bucket: this.config.bucket,
          Prefix: input.prefix,
          ...(keyMarker ? { KeyMarker: keyMarker } : {}),
          ...(uploadIdMarker ? { UploadIdMarker: uploadIdMarker } : {}),
        })
      );
      for (const u of res.Uploads ?? []) {
        if (u.Key && u.UploadId && u.Initiated) {
          out.push({ key: u.Key, uploadId: u.UploadId, initiatedAt: u.Initiated });
        }
      }
      if (!res.IsTruncated) break;
      keyMarker = res.NextKeyMarker;
      uploadIdMarker = res.NextUploadIdMarker;
      if (!keyMarker && !uploadIdMarker) break;
    }
    return out;
  }

  async headObject(key: string): Promise<ObjectHead | null> {
    try {
      const res = await this.getClient().send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: key })
      );
      return {
        sizeBytes: res.ContentLength ?? 0,
        etag: res.ETag?.replace(/^"|"$/g, ''),
        contentType: res.ContentType,
      };
    } catch (error) {
      const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
  }

  async getObjectRange(key: string, start: number, endInclusive: number): Promise<Buffer> {
    const res = await this.getClient().send(
      new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Range: `bytes=${start}-${endInclusive}`,
      })
    );
    if (!res.Body) return Buffer.alloc(0);
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async getObjectStream(key: string): Promise<Readable> {
    const res = await this.getClient().send(
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key })
    );
    if (!res.Body) throw new Error('Object has no body');
    return res.Body as Readable;
  }

  async putObjectStream(input: {
    key: string;
    body: Readable | Buffer;
    contentType: string;
    contentLength: number;
    cacheControl?: string | undefined;
  }): Promise<void> {
    await this.getClient().send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        ContentLength: input.contentLength,
        CacheControl: input.cacheControl ?? 'private, max-age=0, no-store',
      })
    );
  }

  async deleteObjects(keys: readonly string[]): Promise<number> {
    let deleted = 0;
    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000);
      const res = await this.getClient().send(
        new DeleteObjectsCommand({
          Bucket: this.config.bucket,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: false },
        })
      );
      if (res.Errors && res.Errors.length > 0) {
        throw new Error(`Storage failed to delete ${res.Errors.length} object(s)`);
      }
      deleted += res.Deleted?.length ?? 0;
    }
    return deleted;
  }

  async listKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const res = await this.getClient().send(
        new ListObjectsV2Command({
          Bucket: this.config.bucket,
          Prefix: prefix,
          ...(token ? { ContinuationToken: token } : {}),
        })
      );
      for (const o of res.Contents ?? []) if (o.Key) keys.push(o.Key);
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    return keys;
  }

  async checkHealth(): Promise<StorageHealthResult> {
    if (!this.isConfigured()) {
      return { healthy: false, error: 'Storage not configured' };
    }

    const start = Date.now();
    try {
      const client = this.getClient();
      await client.send(new HeadBucketCommand({ Bucket: this.config.bucket }));
      return { healthy: true, latency: Date.now() - start };
    } catch (error) {
      const http = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      const base = error instanceof Error ? error.message : 'Unknown error';
      // HEAD responses carry no body, so a rejected key surfaces as the opaque "UnknownError":
      // keep the HTTP status so callers can tell "credentials rejected" from "unreachable".
      const message = http === 401 || http === 403 ? `${base} (HTTP ${http}: access denied — check storage credentials)` : base;
      const isConnectionRefused =
        message.includes('ECONNREFUSED') || message.includes('ENOTFOUND');
      if (isConnectionRefused) {
        logWarn('Storage endpoint unreachable', { error: message });
      } else {
        logWarn('Storage health check failed', { error: message });
      }
      return {
        healthy: false,
        latency: Date.now() - start,
        error: message,
      };
    }
  }
}
