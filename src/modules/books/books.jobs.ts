/**
 * The `books` queue: preparation of one uploaded PDF. Registered from `src/worker.ts` only, like the
 * video worker. A failed job can be queued again by staff (A5), and running the same job twice is
 * safe because preparation replaces rows instead of appending.
 */
import { prepareBookFile } from './books.prepare.js';
import { prisma } from './books.shared.js';
import { addJob, createWorker } from '../../infra/queue/index.js';
import { QueueNames } from '../../infra/queue/queue.types.js';
import { logError, logInfo } from '../../shared/logger/logger.js';

export const BOOK_PREPARE_JOB = 'books.prepare';

export interface BookJobData { fileId: string; samplePages?: [number, number]; replaceToc?: boolean }

export async function enqueueBookPreparation(data: BookJobData): Promise<void> {
  await addJob<BookJobData>(QueueNames.BOOKS, BOOK_PREPARE_JOB, data, {
    jobId: `book:${data.fileId}:${Date.now()}`,
    attempts: 2,
    backoff: { type: 'fixed', delay: 10_000 },
    removeOnComplete: { age: 7 * 86_400, count: 200 },
    removeOnFail: { age: 7 * 86_400, count: 200 },
  });
  await prisma()
    .bookFile.update({ where: { id: data.fileId }, data: { status: 'PREPARING', progress: 1, error: null } })
    .catch(() => undefined);
  logInfo('[books] preparation queued', { fileId: data.fileId });
}

export function startBooksWorker(): void {
  createWorker<BookJobData, { pageCount: number }>(QueueNames.BOOKS, async (job) => {
    try {
      const result = await prepareBookFile(job.data.fileId, {
        ...(job.data.samplePages ? { samplePages: job.data.samplePages } : {}),
        ...(job.data.replaceToc ? { replaceToc: true } : {}),
      });
      return { pageCount: result.pageCount };
    } catch (error) {
      logError('[books] preparation failed', error, { fileId: job.data.fileId });
      throw error;
    }
  });
  logInfo('[books] worker started', { queue: QueueNames.BOOKS });
}
