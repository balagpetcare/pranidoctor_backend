import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import { InMemoryConsultationLookup } from '../calls/calls.routes.js';
import sharp from 'sharp';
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

  it('shrinks large photos to a smaller JPEG and keeps tiny ones as they are', async () => {
    const c = await svc.conversationFor('cons1', 'pat');
    const noise = Buffer.alloc(1200 * 800 * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 31 + (i >> 7)) & 255;
    const png = await sharp(noise, { raw: { width: 1200, height: 800, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
    const att = await svc.saveAttachment({ conversationId: c.id, userId: 'pat', fileName: 'photo.png', mimeType: 'image/png', dataBase64: png.toString('base64') });
    expect(att.mimeType).toBe('image/jpeg');
    expect(att.fileName).toBe('photo.jpg');
    expect(att.sizeBytes).toBeLessThan(png.length / 2);
    const tiny = await svc.saveAttachment({ conversationId: c.id, userId: 'pat', fileName: 'a.png', mimeType: 'image/png', dataBase64: PNG_1PX });
    expect(tiny.mimeType).toBe('image/png');
  });

  it('refuses unsupported types, type mismatch, and files over the limit', async () => {
    const c = await svc.conversationFor('cons1', 'pat');
    await expect(svc.saveAttachment({ conversationId: c.id, userId: 'pat', fileName: 'a.exe', mimeType: 'application/x-msdownload', dataBase64: 'AAAA' })).rejects.toMatchObject({ code: 'UNSUPPORTED_TYPE' });
    await expect(svc.saveAttachment({ conversationId: c.id, userId: 'pat', fileName: 'fake.pdf', mimeType: 'application/pdf', dataBase64: 'AAAA' })).rejects.toMatchObject({ code: 'UNSUPPORTED_TYPE' });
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

  it('inbox: lists the conversation with last message and counts only the other side\'s unread messages', async () => {
    const lookup = new InMemoryConsultationLookup();
    lookup.put({ id: 'cons1', status: 'IN_PROGRESS', patientUserId: 'pat', doctorUserId: 'doc' });
    const svc = new ChatService(new InMemoryChatStore(), lookup, await mkdtemp(join(tmpdir(), 'chat-inbox-')));
    const c = await svc.conversationFor('cons1', 'pat');
    await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: 'a1', type: 'TEXT', text: 'হ্যালো' });
    await svc.sendMessage({ conversationId: c.id, userId: 'doc', clientMsgId: 'b1', type: 'TEXT', text: 'বলুন' });
    await svc.sendMessage({ conversationId: c.id, userId: 'doc', clientMsgId: 'b2', type: 'TEXT', text: 'কী সমস্যা?' });
    const forPat = await svc.inbox('pat');
    expect(forPat).toHaveLength(1);
    expect(forPat[0]!.unread).toBe(2);
    expect(forPat[0]!.lastMessage?.text).toBe('কী সমস্যা?');
    expect((await svc.inbox('doc'))[0]!.unread).toBe(1);
    await svc.markRead(c.id, 'pat', 3);
    expect((await svc.inbox('pat'))[0]!.unread).toBe(0);
    expect(await svc.inbox('stranger')).toHaveLength(0);
  });
});

describe('replies, forwards, reactions and call records', () => {
  let svc: ChatService;
  beforeEach(async () => {
    const lookup = new InMemoryConsultationLookup();
    lookup.put({ id: 'consA', status: 'IN_PROGRESS', patientUserId: 'pat', doctorUserId: 'doc' });
    lookup.put({ id: 'consB', status: 'IN_PROGRESS', patientUserId: 'pat', doctorUserId: 'doc2' });
    let n = 0;
    svc = new ChatService(new InMemoryChatStore(), lookup, await mkdtemp(join(tmpdir(), 'chat-')), () => `r${++n}xyzabc`);
  });

  it('keeps the answered message with a reply and refuses a message of another chat', async () => {
    const a = await svc.conversationFor('consA', 'pat');
    const b = await svc.conversationFor('consB', 'pat');
    const q = await svc.sendMessage({ conversationId: a.id, userId: 'pat', clientMsgId: 'q1', type: 'TEXT', text: 'গরুর জ্বর' });
    const r = await svc.sendMessage({ conversationId: a.id, userId: 'doc', clientMsgId: 'r1', type: 'TEXT', text: 'কত দিন ধরে?', replyToId: q.id });
    expect(r.replyTo).toMatchObject({ id: q.id, text: 'গরুর জ্বর', senderUserId: 'pat' });
    const listed = await svc.listMessages(a.id, 'pat', 0);
    expect(listed[1]?.replyTo?.id).toBe(q.id);
    await expect(
      svc.sendMessage({ conversationId: b.id, userId: 'pat', clientMsgId: 'x1', type: 'TEXT', text: 'hi', replyToId: q.id }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' });
  });

  it('forwards text and photos into another conversation without copying the file bytes', async () => {
    const a = await svc.conversationFor('consA', 'pat');
    const b = await svc.conversationFor('consB', 'pat');
    const text = await svc.sendMessage({ conversationId: a.id, userId: 'pat', clientMsgId: 't1', type: 'TEXT', text: 'দেখুন' });
    const att = await svc.saveAttachment({ conversationId: a.id, userId: 'pat', fileName: 'x.png', mimeType: 'image/png', dataBase64: PNG_1PX });
    const img = await svc.sendMessage({ conversationId: a.id, userId: 'pat', clientMsgId: 'i1', type: 'IMAGE', attachmentId: att.id });
    const f1 = await svc.forwardMessage({ messageId: text.id, toConversationId: b.id, userId: 'pat', clientMsgId: 'f1' });
    const f2 = await svc.forwardMessage({ messageId: img.id, toConversationId: b.id, userId: 'pat', clientMsgId: 'f2' });
    expect(f1).toMatchObject({ type: 'TEXT', text: 'দেখুন', forwarded: true });
    expect(f2.type).toBe('IMAGE');
    expect(f2.attachmentId).not.toBe(att.id);
    const file = await svc.readAttachment(f2.attachmentId!, 'doc2');
    expect(file.bytes.length).toBeGreaterThan(0);
    const again = await svc.forwardMessage({ messageId: text.id, toConversationId: b.id, userId: 'pat', clientMsgId: 'f1' });
    expect(again.id).toBe(f1.id); // idempotent
    await expect(svc.forwardMessage({ messageId: text.id, toConversationId: b.id, userId: 'stranger', clientMsgId: 'z' })).rejects.toMatchObject({ code: 'NOT_PARTICIPANT' });
  });

  it('lets each person keep one reaction per message; the same emoji again removes it', async () => {
    const a = await svc.conversationFor('consA', 'pat');
    const m = await svc.sendMessage({ conversationId: a.id, userId: 'pat', clientMsgId: 'm1', type: 'TEXT', text: 'ok' });
    await svc.react({ messageId: m.id, userId: 'doc', emoji: '👍' });
    await svc.react({ messageId: m.id, userId: 'pat', emoji: '❤️' });
    expect((await svc.listReactions(a.id, 'pat')).map((r) => r.emoji).sort()).toEqual(['❤️', '👍'].sort());
    await svc.react({ messageId: m.id, userId: 'doc', emoji: '😂' }); // replaces
    expect((await svc.listReactions(a.id, 'pat')).find((r) => r.userId === 'doc')?.emoji).toBe('😂');
    await svc.react({ messageId: m.id, userId: 'doc', emoji: '😂' }); // toggles off
    expect((await svc.listReactions(a.id, 'pat')).some((r) => r.userId === 'doc')).toBe(false);
    await expect(svc.react({ messageId: m.id, userId: 'doc', emoji: 'abc' })).rejects.toMatchObject({ code: 'INVALID_BODY' });
    await expect(svc.react({ messageId: m.id, userId: 'stranger', emoji: '👍' })).rejects.toMatchObject({ code: 'NOT_PARTICIPANT' });
  });

  it('writes one call record per call into the chat and clients cannot fake one', async () => {
    const a = await svc.conversationFor('consA', 'pat');
    const args = { consultationId: 'consA', callId: 'call1', initiatedByUserId: 'doc', mode: 'VIDEO' as const, status: 'ENDED', startedAt: new Date('2026-12-12T15:25:00Z'), durationSeconds: 16 };
    const first = await svc.postCallLog(args);
    const again = await svc.postCallLog(args);
    expect(again.id).toBe(first.id);
    const list = await svc.listMessages(a.id, 'pat', 0);
    expect(list).toHaveLength(1);
    expect(list[0]?.type).toBe('CALL');
    expect(JSON.parse(list[0]!.text!)).toMatchObject({ mode: 'VIDEO', status: 'ENDED', durationSeconds: 16 });
    await expect(svc.sendMessage({ conversationId: a.id, userId: 'pat', clientMsgId: 'fake', type: 'CALL', text: '{}' })).rejects.toMatchObject({ code: 'INVALID_BODY' });
  });
});

describe('older pages of a long chat', () => {
  it('returns the newest page first, then the page before it, oldest first', async () => {
    const lookup = new InMemoryConsultationLookup();
    lookup.put({ id: 'consA', status: 'IN_PROGRESS', patientUserId: 'pat', doctorUserId: 'doc' });
    let n = 0;
    const svc = new ChatService(new InMemoryChatStore(), lookup, await mkdtemp(join(tmpdir(), 'chat-')), () => `p${++n}xyzabc`);
    const c = await svc.conversationFor('consA', 'pat');
    for (let i = 1; i <= 7; i++) {
      await svc.sendMessage({ conversationId: c.id, userId: 'pat', clientMsgId: `m${i}`, type: 'TEXT', text: `t${i}` });
    }
    const last = await svc.listMessages(c.id, 'pat', 0, 3, 0);
    expect(last.map((m) => m.text)).toEqual(['t5', 't6', 't7']);
    const before = await svc.listMessages(c.id, 'pat', 0, 3, last[0].seq);
    expect(before.map((m) => m.text)).toEqual(['t2', 't3', 't4']);
    const first = await svc.listMessages(c.id, 'pat', 0, 3, before[0].seq);
    expect(first.map((m) => m.text)).toEqual(['t1']);
  });
});
