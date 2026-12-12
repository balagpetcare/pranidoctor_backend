import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import { InMemoryConsultationLookup } from '../calls/calls.routes.js';
import { ChatError, ChatService, InMemoryChatStore } from './chat-service.js';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9Qz wAAAgcBApocMXEAAAAASUVORK5CYII=',
  'base64',
).toString('base64');

describe('consultation chat', () => {
  let svc: ChatService;
  beforeEach(async () => {
    const lookup = new InMemoryConsultationLookup();
    lookup.put({ id: 'cons1', status: 'IN_PROGRESS', patientUserId: 'pat', doctorUserId: 'doc' });
    let n = 0;
    svc = new ChatService(new InMemoryChatStore(), lookup, await mkdtemp(join(tmpdir(), 'chat-')), () => `m${++n}xyzabc`);
  });

  it('creates one conversation per consultation for participants only', async () => {
    const a = await svc.conversationFor('cons1', 'pat');
    const b = await svc.conversationFor('cons1', 'doc');
    expect(a.id).toBe(b.id);
    await expect(svc.conversationFor('cons1', 'stranger')).rejects.toMatchObject({ code: 'NOT_PARTICIPANT' });
  });

  it('orders messages by sequence and returns only newer ones', async () => {
    const c = await svc.conversationFor('cons1', 'pat');
    await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'a1', type: 'TEXT', text: 'হ্যালো' });
    await svc.sendMessage({ conversationId: c.id, userId: 'doc', clientMsgId: 'b1', type: 'TEXT', text: 'বলুন' });
    const all = await svc.listMessages(c.id, 'pat', 0);
    expect(all.map((m) => m.seq)).toEqual([1, 2]);
    const newer = await svc.listMessages(c.id, 'pat', 1);
    expect(newer.map((m) => m.text)).toEqual(['বলুন']);
  });

  it('is idempotent per sender and clientMsgId', async () => {
    const c = await svc.conversationFor('cons1', 'pat');
    const first = await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'same', type: 'TEXT', text: 'x' });
    const again = await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'same', type: 'TEXT', text: 'x' });
    expect(again.id).toBe(first.id);
    expect((await svc.listMessages(c.id, 'pat', 0)).length).toBe(1);
  });

  it('rejects empty or oversized text and non-participants', async () => {
    const c = await svc.conversationFor('cons1', 'pat');
    await expect(svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'e', type: 'TEXT', text: '   ' })).rejects.toBeInstanceOf(ChatError);
    await expect(svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'l', type: 'TEXT', text: 'x'.repeat(2001) })).rejects.toBeInstanceOf(ChatError);
    await expect(svc.sendMessage({ conversationId: c.id, userId: 'stranger', clientMsgId: 's', type: 'TEXT', text: 'hi' })).rejects.toMatchObject({ code: 'NOT_PARTICIPANT' });
  });

  it('uploads an image, sends it, and only participants can download it', async () => {
    const c = await svc.conversationFor('cons1', 'pat');
    const att = await svc.saveAttachment({ conversationId: c.id, userId: 'pat', fileName: 'গরু.png', mimeType: 'image/png', dataBase64: PNG_1PX });
    expect(att.type).toBe('IMAGE');
    const msg = await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'img1', type: 'IMAGE', attachmentId: att.id });
    expect(msg.attachmentId).toBe(att.id);
    const file = await svc.readAttachment(att.id, 'doc');
    expect(file.mimeType).toBe('image/png');
    await expect(svc.readAttachment(att.id, 'stranger')).rejects.toMatchObject({ code: 'NOT_PARTICIPANT' });
  });

  it('refuses unsupported types, type mismatch, and files over the limit', async () => {
    const c = await svc.conversationFor('cons1', 'pat');
    await expect(svc.saveAttachment({ conversationId: c.id, userId: 'pat', fileName: 'a.exe', mimeType: 'application/x-msdownload', dataBase64: 'AAAA' })).rejects.toMatchObject({ code: 'UNSUPPORTED_TYPE' });
    const pdf = await svc.saveAttachment({ conversationId: c.id, userId: 'pat', fileName: 'report.pdf', mimeType: 'application/pdf', dataBase64: Buffer.from('%PDF-1.4').toString('base64') });
    await expect(svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'm', type: 'IMAGE', attachmentId: pdf.id })).rejects.toMatchObject({ code: 'INVALID_ATTACHMENT' });
    const big = Buffer.alloc(7 * 1024 * 1024 + 1, 1).toString('base64');
    await expect(svc.saveAttachment({ conversationId: c.id, userId: 'pat', fileName: 'big.pdf', mimeType: 'application/pdf', dataBase64: big })).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
  });

  it('tracks read position without going backwards or past the last message', async () => {
    const c = await svc.conversationFor('cons1', 'pat');
    await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'r1', type: 'TEXT', text: 'a' });
    await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'r2', type: 'TEXT', text: 'b' });
    const after = await svc.markRead(c.id, 'doc', 99);
    expect(after.readUpTo['doc']).toBe(2);
    const back = await svc.markRead(c.id, 'doc', 1);
    expect(back.readUpTo['doc']).toBe(2);
  });
});

import express from 'express';
import type { AddressInfo } from 'node:net';
import { createChatRouter } from './chat.routes.js';

describe('chat HTTP API', () => {
  it('sends, lists, uploads and downloads with auth', async () => {
    const lookup = new InMemoryConsultationLookup();
    lookup.put({ id: 'cons9', status: 'IN_PROGRESS', patientUserId: 'pat', doctorUserId: 'doc' });
    const chat = new ChatService(new InMemoryChatStore(), lookup, await mkdtemp(join(tmpdir(), 'chat-http-')));
    const app = express();
    app.use('/api/telemed', createChatRouter({ chat, authUserId: (req) => (req.headers['x-dev-user-id'] as string) ?? null }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/telemed`;
    const hdr = (u: string) => ({ 'content-type': 'application/json', 'x-dev-user-id': u });
    try {
      const conv = await (await fetch(`${base}/chat/consultations/cons9/conversation`, { headers: hdr('pat') })).json();
      const sent = await fetch(`${base}/chat/conversations/${conv.id}/messages`, { method: 'POST', headers: hdr('pat'), body: JSON.stringify({ clientMsgId: 'h1', type: 'TEXT', text: 'হ্যালো' }) });
      expect(sent.status).toBe(201);
      const list = await (await fetch(`${base}/chat/conversations/${conv.id}/messages?after=0`, { headers: hdr('doc') })).json();
      expect(list.messages.map((m: { text: string }) => m.text)).toEqual(['হ্যালো']);
      const up = await (await fetch(`${base}/chat/conversations/${conv.id}/attachments`, { method: 'POST', headers: hdr('pat'), body: JSON.stringify({ fileName: 'a.png', mimeType: 'image/png', dataBase64: PNG_1PX }) })).json();
      const dl = await fetch(`${base}/chat/attachments/${up.id}`, { headers: hdr('doc') });
      expect(dl.status).toBe(200);
      expect(dl.headers.get('content-type')).toBe('image/png');
      expect((await fetch(`${base}/chat/attachments/${up.id}`, { headers: hdr('stranger') })).status).toBe(403);
      expect((await fetch(`${base}/chat/attachments/${up.id}`)).status).toBe(401);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
