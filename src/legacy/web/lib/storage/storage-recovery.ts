
import { bootstrapMinioStorage } from './minio-bootstrap.js';
import { getStorageEnv } from './storage-env.js';
import {
  isStorageRuntimeDegraded,
  recoverStorageRuntime,
} from '../../../../modules/media/storage/storage.factory.js';
import { logWarn } from '../../../../shared/logger/logger.js';

const MIN_INTERVAL_MS = 15_000;
let lastAttemptAt = 0;
let inflight: Promise<boolean> | null = null;

/**
 * Storage is marked degraded when the boot-time probe failed. That flag must not be permanent:
 * re-probe (rate limited) and lift it as soon as the bucket answers again. Returns true when
 * storage is usable after the call.
 */
export async function maybeRecoverStorage(now: number = Date.now()): Promise<boolean> {
  if (!isStorageRuntimeDegraded()) return true;
  if (inflight) return inflight;
  if (now - lastAttemptAt < MIN_INTERVAL_MS) return false;
  lastAttemptAt = now;

  inflight = (async (): Promise<boolean> => {
    try {
      const probe = await bootstrapMinioStorage(getStorageEnv({ ignoreRuntimeDegraded: true }));
      if (!probe.ok) return false;
      return recoverStorageRuntime() || !isStorageRuntimeDegraded();
    } catch (error) {
      logWarn('Storage recovery probe failed', { error: String(error) });
      return false;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export function resetStorageRecoveryThrottle(): void {
  lastAttemptAt = 0;
}
