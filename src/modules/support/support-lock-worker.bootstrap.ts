import type { Job } from 'bullmq';

import { createQueue, createWorker, scheduleRepeatingJob } from '../../infra/queue/queue.service.js';
import { QueueNames } from '../../infra/queue/queue.types.js';
import type { AppConfig } from '../../shared/config/index.js';
import { getLogger } from '../../shared/logger/logger.js';

import { releaseExpiredLocks } from './support-admin.service.js';

export const SUPPORT_LOCK_JOB = 'support-lock-sweep';

/** Lifts temporary support locks whose time is over (max 72 h). Idempotent; safe if two workers overlap. */
export async function processSupportLockJob(_job: Job): Promise<unknown> {
  const r = await releaseExpiredLocks();
  if (r.released > 0) getLogger().info({ msg: 'Support locks released', released: r.released });
  return r;
}

export async function bootstrapSupportLockWorker(_config: AppConfig): Promise<void> {
  createQueue(QueueNames.SUPPORT_LOCKS);
  createWorker(QueueNames.SUPPORT_LOCKS, processSupportLockJob);
  await scheduleRepeatingJob(QueueNames.SUPPORT_LOCKS, SUPPORT_LOCK_JOB, { source: 'cron' }, '*/5 * * * *', { jobId: 'support-lock-sweep' });
  getLogger().info({ msg: 'Support lock worker registered (every 5 minutes)' });
}
