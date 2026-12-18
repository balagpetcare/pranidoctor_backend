import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  telemedDirectThread: { findUnique: vi.fn() },
  chatBlock: { findFirst: vi.fn() },
}));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
import { directPairKey, DirectConsultationLookup } from './direct-threads.js';

describe('direct conversations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.chatBlock.findFirst.mockResolvedValue(null);
  });
  it('uses the same pair key in either direction', () => {
    expect(directPairKey('a', 'b')).toBe(directPairKey('b', 'a'));
    expect(directPairKey('a', 'b')).not.toBe(directPairKey('a', 'c'));
  });
  it('requires acceptance and respects blocks', async () => {
    const lookup = new DirectConsultationLookup();
    db.telemedDirectThread.findUnique.mockResolvedValue({
      id: 'dm_test', requesterUserId: 'a', recipientUserId: 'b', status: 'PENDING',
    });
    expect(await lookup.get('dm_test')).toBeNull();
    db.telemedDirectThread.findUnique.mockResolvedValue({
      id: 'dm_test', requesterUserId: 'a', recipientUserId: 'b', status: 'ACCEPTED',
    });
    expect(await lookup.get('dm_test')).toMatchObject({ patientUserId: 'a', doctorUserId: 'b', status: 'IN_PROGRESS' });
    db.chatBlock.findFirst.mockResolvedValue({ id: 'block' });
    expect(await lookup.get('dm_test')).toBeNull();
  });
});
