import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createWorker: vi.fn(), sendInboxPush: vi.fn(), findNotification: vi.fn(), findSettings: vi.fn(),
}));
vi.mock('../../infra/queue/index.js', () => ({
  QueueNames: { PUSH: 'push' }, createWorker: mocks.createWorker,
}));
vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    notification: { findUnique: mocks.findNotification },
    notificationSettings: { findUnique: mocks.findSettings },
  }),
}));
vi.mock('./fcm.service.js', () => ({ sendInboxPush: mocks.sendInboxPush }));

import { bootstrapInboxPushWorker } from './inbox-push.worker.js';

describe('inbox push worker', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.findNotification.mockResolvedValue({ id: 'n1', userId: 'u1', type: 'SYSTEM', metadataJson: {} });
    mocks.findSettings.mockResolvedValue(null);
  });
  function processor() {
    bootstrapInboxPushWorker();
    return mocks.createWorker.mock.calls[0]![1] as (job: unknown) => Promise<void>;
  }
  const job = { name: 'inbox-notification', data: { notificationId: 'n1' }, attemptsMade: 0 };
  it('sends only committed notifications to their owner', async () => {
    await processor()(job);
    expect(mocks.sendInboxPush).toHaveBeenCalledWith('u1', 'n1', 'SYSTEM');
  });
  it('respects preferences and avoids duplicating appointment alerts', async () => {
    mocks.findSettings.mockResolvedValueOnce({ pushEnabled: false });
    await processor()(job);
    mocks.findNotification.mockResolvedValueOnce({ id: 'n1', userId: 'u1', type: 'SYSTEM',
      metadataJson: { kind: 'telemed_appointment' } });
    await processor()(job);
    expect(mocks.sendInboxPush).not.toHaveBeenCalled();
  });
  it('retries a not-yet-visible transaction and propagates delivery failures', async () => {
    mocks.findNotification.mockResolvedValueOnce(null);
    await expect(processor()(job)).rejects.toThrow('not yet available');
    mocks.sendInboxPush.mockRejectedValueOnce(new Error('temporary'));
    await expect(processor()(job)).rejects.toThrow('temporary');
  });
});
