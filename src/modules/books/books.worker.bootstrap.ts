import { hasMasterKey } from './books.crypto.js';
import { startBooksWorker } from './books.jobs.js';
import type { AppConfig } from '../../shared/config/config.schema.js';
import { logInfo, logWarn } from '../../shared/logger/logger.js';
import { getStorage, initializeStorage } from '../media/storage/index.js';

/**
 * Starts the `books` worker. Missing storage or a missing BOOKS_MASTER_KEY does not stop the worker
 * process: preparation fails with a readable staff message instead, and this log says why.
 */
export function bootstrapBooksWorker(config: AppConfig): void {
  initializeStorage(config);
  void getStorage();
  if (!hasMasterKey()) {
    logWarn('[books] BOOKS_MASTER_KEY is not set: preparing and reading books will fail until it is');
  }
  startBooksWorker();
  logInfo('[books] bootstrap done');
}
