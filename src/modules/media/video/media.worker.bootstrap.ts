import type { AppConfig } from '../../../shared/config/config.schema.js';
import { logInfo, logWarn } from '../../../shared/logger/logger.js';
import { prisma } from '../../../legacy/web/lib/prisma.js';
import { getStorage, initializeStorage } from '../storage/index.js';
import { isMultipartCapable } from '../storage/interfaces/multipart-storage.interface.js';
import { PrismaMediaReadStore } from '../media.read.store.js';

import { startVideoWorker } from './media.video.queue.js';

/**
 * Starts the `media:video` BullMQ worker inside the worker process. Missing storage does not stop
 * the worker: the queue simply has no consumer until storage is configured, and the warning says so.
 */
export async function bootstrapMediaVideoWorker(config: AppConfig): Promise<void> {
  initializeStorage(config);
  const storage = getStorage();
  if (!isMultipartCapable(storage)) {
    logWarn('[media] video worker not started: storage driver does not support media processing');
    return;
  }
  const worker = startVideoWorker({
    storage,
    reads: new PrismaMediaReadStore(prisma),
    ffmpegPath: process.env['FFMPEG_PATH'] ?? 'ffmpeg',
    ffprobePath: process.env['FFPROBE_PATH'] ?? 'ffprobe',
    ffmpegTimeoutMs: Number(process.env['FFMPEG_TIMEOUT_MS'] ?? 45 * 60 * 1000),
  });
  logInfo('[media] video worker started', { queue: worker.name });
}
