import { isMultipartCapable } from './storage/interfaces/multipart-storage.interface.js';
import { getConfig } from '../../shared/config/index.js';
import { BaseModule } from '../../shared/module/base-module.js';
import type { ModuleMetadata } from '../../shared/module/module.types.js';
import { prisma } from '../../legacy/web/lib/prisma.js';
import {
  getStorage,
  getStorageRuntimeDegradeReason,
  initializeStorage,
  isStorageRuntimeDegraded,
} from './storage/index.js';
import { loadMediaPolicy } from './core/media.policy.js';
import { MediaController } from './media.controller.js';
import { MediaRepository } from './media.repository.js';
import { configureMediaRoutes } from './media.routes.js';
import { MediaService } from './media.service.js';
import { MediaError } from './core/media.errors.js';
import type { MultipartCapableStorage } from './storage/interfaces/multipart-storage.interface.js';
import { enqueueVideoProcessing } from './video/media.video.queue.js';
import { scanUploadedImage } from '../contact-guard/ocr.js';

let activeMediaModule: MediaModule | null = null;

/** The running MediaService (throws MediaError if storage is unavailable). For server-side callers such as service videos. */
export function getMediaService(): MediaService {
  if (!activeMediaModule) throw new MediaError('MEDIA_STORAGE_UNAVAILABLE', 'Media module is not running');
  return activeMediaModule.getService();
}

export class MediaModule extends BaseModule {
  private controller!: MediaController;
  private service: MediaService | null = null;
  private repo!: MediaRepository;

  get metadata(): ModuleMetadata {
    return {
      name: 'media',
      version: '2.0.0',
      dependencies: ['auth'],
      description: 'Centralized media storage: uploads, processing and secure playback',
    };
  }

  /** Built lazily so a missing storage backend fails the request, not the whole process. */
  getService(): MediaService {
    if (this.service) return this.service;
    const raw = getStorage();
    if (!isMultipartCapable(raw)) {
      if (isStorageRuntimeDegraded()) {
        // Boot-time probe failed (bad credentials / unreachable): an outage, not an unsupported driver.
        throw new MediaError('MEDIA_STORAGE_UNAVAILABLE', 'Object storage is unavailable', {
          reason: getStorageRuntimeDegradeReason(),
        });
      }
      throw new MediaError('MEDIA_STORAGE_UNSUPPORTED', 'Configured storage driver does not support media uploads');
    }
    const storage: MultipartCapableStorage = raw;
    const policy = loadMediaPolicy(process.env);
    this.service = new MediaService(this.repo.upload, this.repo.read, storage, policy, {
      apiBaseUrl: (process.env['PUBLIC_API_BASE_URL'] ?? '').replace(/\/+$/, ''),
      downloadTtlSeconds: Number(process.env['MEDIA_DOWNLOAD_TTL_SECONDS'] ?? 900),
      listLimit: 100,
    }, async (done, ownerUserId) => {
      if (done.kind === 'VIDEO') await enqueueVideoProcessing(this.repo.read, done.mediaId);
      if (done.kind === 'IMAGE') {
        // Contact Guard: OCR the image in the background; never blocks or fails the upload.
        void (async () => {
          try {
            const asset = await this.repo.read.getAsset(done.mediaId);
            if (!asset) return;
            const chunks: Buffer[] = [];
            for await (const c of await storage.getObjectStream(asset.originalKey)) chunks.push(Buffer.from(c as Buffer));
            await scanUploadedImage(ownerUserId, done.mediaId, Buffer.concat(chunks), { entityType: 'MediaAsset', entityId: done.mediaId });
          } catch {
            /* scan is best-effort */
          }
        })();
      }
    });
    return this.service;
  }

  protected registerServices(): void {
    activeMediaModule = this;
    const config = getConfig();
    initializeStorage(config);
    this.controller = new MediaController(() => this.getService());
    this.repo = new MediaRepository(prisma, config.storage.bucket);
    this.registerService(this.repo);
  }

  protected configureRoutes(): void {
    configureMediaRoutes(this.router, this.controller);
  }
}

export function createMediaModule(): MediaModule {
  return new MediaModule();
}
