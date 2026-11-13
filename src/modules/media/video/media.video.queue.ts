import { addJob, createWorker } from '../../../infra/queue/index.js';
import { QueueNames } from '../../../infra/queue/queue.types.js';
import { logError, logInfo } from '../../../shared/logger/logger.js';

import type { MediaReadStore } from '../media.read.store.js';
import { processVideoAsset } from './video.processor.js';
import type { VideoJobData, VideoProcessorDeps } from './video.processor.js';

export const VIDEO_JOB_NAME = 'media.video.hls';
const VIDEO_JOB_ATTEMPTS = 3;

/**
 * Queues HLS processing for a completed video. Idempotent per asset: the MediaProcessingJob row is
 * keyed on `video:<assetId>`, and the BullMQ jobId is the same key, so a retried completion cannot
 * create a second transcode.
 */
export async function enqueueVideoProcessing(reads: MediaReadStore, assetId: string): Promise<void> {
  const key = `video:${assetId}`;
  const { created } = await reads.createVideoJob(assetId, key);
  if (!created) return;
  const data: VideoJobData = { assetId, attempt: 0 };
  await addJob<VideoJobData>(QueueNames.MEDIA_VIDEO, VIDEO_JOB_NAME, data, {
    jobId: key,
    attempts: VIDEO_JOB_ATTEMPTS,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: { age: 86_400, count: 500 },
    removeOnFail: { age: 7 * 86_400, count: 1000 },
  });
  await reads.markJob(key, 'ACTIVE', 0).catch(() => undefined);
  logInfo('[media] video processing queued', { assetId });
}

/** Registers the worker. Called from the worker process, never from the API process. */
export function startVideoWorker(deps: VideoProcessorDeps & { reads: MediaReadStore }) {
  return createWorker<VideoJobData, { rungs: number[] }>(QueueNames.MEDIA_VIDEO, async (job) => {
    const attempt = job.attemptsMade + 1;
    const final = attempt >= VIDEO_JOB_ATTEMPTS;
    try {
      const result = await processVideoAsset({ assetId: job.data.assetId, attempt, final }, deps);
      await deps.reads.markJob(`video:${job.data.assetId}`, 'COMPLETED', attempt).catch(() => undefined);
      return result;
    } catch (err) {
      logError('[media] video processing failed', err, { assetId: job.data.assetId, attempt });
      throw err;
    }
  });
}
