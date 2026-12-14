import type { Job } from 'bullmq';

import { createQueue, createWorker, scheduleRepeatingJob } from '../../infra/queue/queue.service.js';
import { QueueNames } from '../../infra/queue/queue.types.js';
import type { AppConfig } from '../../shared/config/index.js';
import { getLogger } from '../../shared/logger/logger.js';

import { currentMonth, previousMonth, rebuildAllAggregates } from './aggregate-builders.js';

export const PORTAL_AGGREGATE_JOB = 'portal-aggregates-nightly';

function enabled(): boolean {
  const v = process.env.PORTAL_AGGREGATES_CRON_ENABLED?.trim().toLowerCase();
  return v !== 'false' && v !== '0';
}

/** Rebuilds the current and the previous month (late follow-up results change last month's figures). */
export async function processPortalAggregateJob(_job: Job): Promise<unknown> {
  const now = currentMonth();
  const prev = previousMonth(now);
  const a = await rebuildAllAggregates(prev);
  const b = await rebuildAllAggregates(now);
  return { rebuilt: [a, b] };
}

export async function bootstrapPortalAggregateWorker(_config: AppConfig): Promise<void> {
  createQueue(QueueNames.PORTAL_AGGREGATES);
  createWorker(QueueNames.PORTAL_AGGREGATES, processPortalAggregateJob);
  if (!enabled()) {
    getLogger().warn({ msg: 'Portal aggregate cron skipped — PORTAL_AGGREGATES_CRON_ENABLED=false' });
    return;
  }
  // 21:10 UTC = 03:10 Dhaka.
  await scheduleRepeatingJob(QueueNames.PORTAL_AGGREGATES, PORTAL_AGGREGATE_JOB, { source: 'cron' }, '10 21 * * *', {
    jobId: 'portal-aggregates-nightly',
  });
  getLogger().info({ msg: 'Portal aggregate worker registered' });
}
