import express from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionInboxRouter } from './session-inbox.routes.js';

const db = vi.hoisted(() => ({
  telemedConsultation: { findMany: vi.fn() },
  telemedConversation: { findMany: vi.fn() },
  telemedMessage: { findMany: vi.fn(), count: vi.fn() },
}));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => db }));

describe('treatment session history', () => {
  let server: Server;
  let base: string;
  const directory = {
    names: async () => ({ doctor: 'Doctor' }),
    statuses: async () => ({}),
    doctorProfileIds: async () => ({ doctor: 'profile' }),
  };
  beforeAll(async () => {
    const app = express();
    app.use(createSessionInboxRouter(async req => req.headers.authorization === 'Bearer patient' ? 'patient' : null, directory));
    server = app.listen(0);
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    base = 'http://127.0.0.1:' + address.port;
  });
  afterAll(() => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
  beforeEach(() => {
    vi.resetAllMocks();
    db.telemedConsultation.findMany.mockResolvedValue([]);
    db.telemedConversation.findMany.mockResolvedValue([]);
    db.telemedMessage.findMany.mockResolvedValue([]);
    db.telemedMessage.count.mockResolvedValue(0);
  });
  const call = (suffix = '', authorized = true) => fetch(base + '/chat/sessions' + suffix, {
    headers: authorized ? { authorization: 'Bearer patient' } : {},
  });
  it('requires authentication and rejects malformed cursors', async () => {
    expect((await call('', false)).status).toBe(401);
    expect((await call('?cursor=invalid')).status).toBe(400);
    expect(db.telemedConsultation.findMany).not.toHaveBeenCalled();
  });
  it('limits results to participants and includes message summaries and a stable cursor', async () => {
    const at = new Date('2026-12-18T09:00:00Z');
    db.telemedConsultation.findMany.mockResolvedValue(Array.from({ length: 31 }, (_, i) => ({
      id: 'c' + i, patientUserId: 'patient', doctorUserId: 'doctor', status: 'COMPLETED',
      createdAt: at, scheduledStart: null,
    })));
    db.telemedConversation.findMany.mockResolvedValue([{ id: 'conv', serviceRequestId: 'c0', lastSeq: 2, reads: [{ upToSeq: 1 }] }]);
    db.telemedMessage.findMany.mockResolvedValue([{ conversationId: 'conv', type: 'TEXT', text: 'Hello', senderUserId: 'doctor', createdAt: at }]);
    db.telemedMessage.count.mockResolvedValue(1);
    const response = await (await call()).json() as { sessions: unknown[]; nextCursor: string };
    expect(response.sessions).toHaveLength(30);
    expect(response.sessions[0]).toMatchObject({ consultationId: 'c0', peerDoctorProfileId: 'profile', unread: 1,
      lastMessage: { text: 'Hello', mine: false } });
    expect(db.telemedConsultation.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ AND: expect.arrayContaining([{ OR: [{ patientUserId: 'patient' }, { doctorUserId: 'patient' }] }]) }),
      take: 31,
    }));
    await call('?cursor=' + response.nextCursor);
    const query = db.telemedConsultation.findMany.mock.calls[1]![0];
    expect(query.where.AND).toContainEqual({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: 'c29' } }] });
  });
});
