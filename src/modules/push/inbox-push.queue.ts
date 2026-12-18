import { createHash } from 'node:crypto';
import { addJob, QueueNames } from '../../infra/queue/index.js';
import { logWarn } from '../../shared/logger/logger.js';

/** The inbox is authoritative. A delayed job can observe the committed row
 * after a review transaction; a rolled-back row is never sent. */
export async function enqueueInboxPush(id: string | undefined): Promise<void> {
  if (!id) return;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const key = createHash('sha256').update(id).digest('hex');
    await Promise.race([
      addJob(QueueNames.PUSH, 'inbox-notification', { notificationId: id }, {
        jobId: 'inbox-' + key, delay: 2000,
        attempts: 5, backoff: { type: 'exponential', delay: 2000 },
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Queue unavailable')), 1500);
      }),
    ]);
  } catch {
    logWarn('Inbox push could not be queued; in-app notification remains available');
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
