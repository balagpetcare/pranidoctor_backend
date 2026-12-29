import { settlePendingOrders } from './courses.service.js';
import { syncVideoStatus } from './media.service.js';
import { requestPurge } from './messaging.service.js';
import { purgeOldNotifications } from './notifications.service.js';
import { flushCounters, publishDue, recountCounters } from './posts.service.js';
import { communityEnabled } from './settings.service.js';
import { runStorageTiering } from './storage-tier.service.js';

interface Job { name: string; everyMs: number; run: () => Promise<unknown>; last: number; busy: boolean }

/** Every step is a conditional update, so the API server and a separate worker can both run this safely. */
export function startCommunitySweeper(onError: (name: string, error: unknown) => void): () => void {
  const day = 24 * 60 * 60_000;
  const jobs: Job[] = [
    { name: 'counters', everyMs: 5_000, run: flushCounters },
    { name: 'publish', everyMs: 30_000, run: async (): Promise<void> => { await syncVideoStatus(); await publishDue(); } },
    { name: 'payments', everyMs: 5 * 60_000, run: () => settlePendingOrders() },
    { name: 'recount', everyMs: day, run: recountCounters },
    { name: 'notifications', everyMs: day, run: () => purgeOldNotifications() },
    { name: 'retention', everyMs: day, run: () => requestPurge('SYSTEM', 'RETENTION_ELAPSED') },
    { name: 'storage', everyMs: day, run: () => runStorageTiering() },
    // Daily jobs first run an hour after start, not at every restart.
  ].map((j) => ({ ...j, busy: false, last: j.everyMs === day ? Date.now() - day + 60 * 60_000 : 0 }));

  const timer = setInterval(() => {
    void (async (): Promise<void> => {
      const now = Date.now();
      const due = jobs.filter((j) => !j.busy && now - j.last >= j.everyMs);
      if (!due.length || !(await communityEnabled())) return;
      for (const job of due) {
        job.busy = true;
        job.last = now;
        void job.run().catch((error: unknown) => onError(job.name, error)).finally(() => { job.busy = false; });
      }
    })();
  }, 5_000);
  timer.unref();
  return () => clearInterval(timer);
}
