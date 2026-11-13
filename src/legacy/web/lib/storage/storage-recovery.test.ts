import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { degraded: true, recovered: 0, probeOk: false, reason: undefined as string | undefined };

vi.mock('../../../../modules/media/storage/storage.factory.js', () => ({
  isStorageRuntimeDegraded: () => state.degraded,
  getStorageRuntimeDegradeReason: () => state.reason,
  recoverStorageRuntime: () => {
    state.recovered += 1;
    state.degraded = false;
    return true;
  },
}));
vi.mock('./minio-bootstrap.js', () => ({
  bootstrapMinioStorage: vi.fn(async () => ({ ok: state.probeOk, bucketCreated: false })),
}));
vi.mock('../../../../shared/logger/logger.js', () => ({ logWarn: vi.fn() }));

import { maybeRecoverStorage, resetStorageRecoveryThrottle } from './storage-recovery.js';
import { classifyStorageError, degradedKind } from './storage-module.js';

describe('maybeRecoverStorage', () => {
  beforeEach(() => {
    state.degraded = true;
    state.recovered = 0;
    state.probeOk = false;
    resetStorageRecoveryThrottle();
  });

  it('stays degraded while the probe fails, and throttles re-probes', async () => {
    expect(await maybeRecoverStorage(1_000_000)).toBe(false);
    state.probeOk = true;
    // inside the throttle window: no new probe yet
    expect(await maybeRecoverStorage(1_000_000 + 5_000)).toBe(false);
    expect(state.recovered).toBe(0);
  });

  it('lifts the degraded flag once the bucket answers again', async () => {
    state.probeOk = true;
    expect(await maybeRecoverStorage(2_000_000)).toBe(true);
    expect(state.recovered).toBe(1);
  });

  it('is a no-op when storage is healthy', async () => {
    state.degraded = false;
    expect(await maybeRecoverStorage()).toBe(true);
    expect(state.recovered).toBe(0);
  });
});

describe('classifyStorageError', () => {
  it('maps credential rejection to STORAGE_AUTH_FAILED', () => {
    expect(classifyStorageError({ name: 'InvalidAccessKeyId', $metadata: { httpStatusCode: 403 } })).toBe(
      'STORAGE_AUTH_FAILED',
    );
    expect(classifyStorageError({ name: 'Unknown', $metadata: { httpStatusCode: 403 } })).toBe('STORAGE_AUTH_FAILED');
  });
  it('maps network failures to STORAGE_UNREACHABLE', () => {
    expect(classifyStorageError({ name: 'Error', code: 'ECONNREFUSED' })).toBe('STORAGE_UNREACHABLE');
    expect(classifyStorageError(new Error('STORAGE_TIMEOUT'))).toBe('STORAGE_UNREACHABLE');
    expect(classifyStorageError({ name: 'NoSuchBucket' })).toBe('STORAGE_UNREACHABLE');
  });
  it('falls back to UPLOAD_FAILED for unknown errors (e.g. database)', () => {
    expect(classifyStorageError(new Error('boom'))).toBe('UPLOAD_FAILED');
  });
});

describe('degradedKind', () => {
  it('reports rejected credentials accurately (the original incident)', () => {
    state.reason = 'UnknownError (HTTP 403: access denied — check storage credentials)';
    expect(degradedKind()).toBe('STORAGE_AUTH_FAILED');
  });
  it('reports unreachable endpoints', () => {
    state.reason = 'connect ECONNREFUSED 127.0.0.1:9000';
    expect(degradedKind()).toBe('STORAGE_UNREACHABLE');
  });
});
