import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  list: vi.fn(),
  read: vi.fn(),
}));
vi.mock('../../partner-auth/partner-guard.js', () => ({ requirePartnerUser: mocks.guard }));
vi.mock('../../../legacy/web/lib/notifications/notification-service.js', () => ({
  listNotificationsForUser: mocks.list,
  markAllNotificationsRead: mocks.read,
}));
import { handlePartnerNotifications, handlePartnerReadNotifications } from './partner-notifications.adapter.js';

describe('partner notifications', () => {
  beforeEach(() => { vi.resetAllMocks(); });
  it('returns the guard response without querying when unauthenticated', async () => {
    const response = new Response(null, { status: 401 });
    mocks.guard.mockResolvedValue({ ok: false, response });
    expect(await handlePartnerNotifications(new Request('https://example.test'))).toBe(response);
    expect(await handlePartnerReadNotifications(new Request('https://example.test'))).toBe(response);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it('scopes reads and updates to the authenticated user', async () => {
    mocks.guard.mockResolvedValue({ ok: true, userId: 'partner-user' });
    mocks.list.mockResolvedValue({ items: [{ id: 'n1', title: 'Notice', body: 'Message', readAt: null, createdAt: new Date('2026-12-01') }], total: 1 });
    mocks.read.mockResolvedValue({ updatedCount: 1 });
    const request = new Request('https://example.test');
    const result = await (await handlePartnerNotifications(request)).json();
    expect(result.data.items[0].id).toBe('n1');
    await handlePartnerReadNotifications(request);
    expect(mocks.list).toHaveBeenCalledWith('partner-user', { limit: 50, offset: 0 });
    expect(mocks.read).toHaveBeenCalledWith('partner-user');
  });
});
