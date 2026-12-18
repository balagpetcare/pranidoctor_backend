import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import { InMemoryConsultationLookup } from '../calls/calls.routes.js';
import { ChatService, InMemoryChatStore } from './chat-service.js';

describe('chat window and server-made entries', () => {
  let closed = false;
  let svc: ChatService;
  beforeEach(async () => {
    closed = false;
    const lookup = new InMemoryConsultationLookup();
    lookup.put({ id: 'c1', status: 'IN_PROGRESS', patientUserId: 'pat', doctorUserId: 'doc' });
    let n = 0;
    svc = new ChatService(
      new InMemoryChatStore(),
      lookup,
      await mkdtemp(join(tmpdir(), 'chat-')),
      () => `m${++n}abcdefgh`,
      undefined,
      undefined,
      async () => closed,
    );
  });

  it('refuses new messages once the window has ended, but still lists old ones', async () => {
    const c = await svc.conversationFor('c1', 'pat');
    await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'a', type: 'TEXT', text: 'হ্যালো' });
    closed = true;
    await expect(svc.sendMessage({ conversationId: c.id, userId: 'doc', clientMsgId: 'b', type: 'TEXT', text: 'x' })).rejects.toMatchObject({ code: 'CHAT_CLOSED' });
    expect((await svc.listMessages(c.id, 'pat', 0)).length).toBe(1);
  });

  it('passes the authenticated participant to the follow-up policy', async () => {
    const lookup = new InMemoryConsultationLookup();
    lookup.put({ id: 'follow-up', status: 'COMPLETED', patientUserId: 'pat', doctorUserId: 'doc' });
    const chat = new ChatService(new InMemoryChatStore(), lookup, await mkdtemp(join(tmpdir(), 'chat-')),
      undefined, undefined, undefined, async (_id, userId) => userId !== 'doc');
    const c = await chat.conversationFor('follow-up', 'doc');
    expect(await chat.access(c.id, 'doc')).toMatchObject({ canMessage: true, isDoctor: true });
    expect(await chat.access(c.id, 'pat')).toMatchObject({ canMessage: false, isDoctor: false });
    await chat.sendMessage({ conversationId: c.id, userId: 'doc', clientMsgId: 'follow', type: 'TEXT', text: 'Follow-up' });
    await expect(chat.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'reply', type: 'TEXT', text: 'Hello' }))
      .rejects.toMatchObject({ code: 'CHAT_CLOSED' });
    await expect(chat.access(c.id, 'other')).rejects.toMatchObject({ code: 'NOT_PARTICIPANT' });
  });

  it('does not let a client create prescription or form entries', async () => {
    const c = await svc.conversationFor('c1', 'doc');
    await expect(svc.sendMessage({ conversationId: c.id, userId: 'doc', clientMsgId: 'r', type: 'RX', text: '{}' })).rejects.toMatchObject({ code: 'INVALID_BODY' });
    await expect(svc.sendMessage({ conversationId: c.id, userId: 'doc', clientMsgId: 'f', type: 'FORM', text: '{}' })).rejects.toMatchObject({ code: 'INVALID_BODY' });
  });

  it('posts a prescription card once, even after the chat closed', async () => {
    closed = true;
    const a = await svc.postSystemMessage({ consultationId: 'c1', senderUserId: 'doc', type: 'RX', clientMsgId: 'rx_1', text: '{"prescriptionId":"p1"}' });
    const b = await svc.postSystemMessage({ consultationId: 'c1', senderUserId: 'doc', type: 'RX', clientMsgId: 'rx_1', text: '{"prescriptionId":"p1"}' });
    expect(b.id).toBe(a.id);
    const c = await svc.conversationFor('c1', 'pat');
    expect((await svc.listMessages(c.id, 'pat', 0)).map((m) => m.type)).toEqual(['RX']);
  });
});
