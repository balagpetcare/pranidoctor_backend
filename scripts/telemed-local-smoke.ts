import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/index.js';
import { signMobileCustomerToken } from '../src/modules/auth/tokens/mobile-jwt.js';

// Run explicitly against the local development database and API only.
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (!process.argv.includes('--run-local') ||
    !['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
    dbUrl.pathname !== '/pranidoctor_dec2' || process.env.NODE_ENV === 'production') {
  throw new Error('Requires --run-local and the local pranidoctor_dec2 development database.');
}
const api = 'http://127.0.0.1:3000/api/telemed';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl.toString() }) });
const ids = Array.from({ length: 4 }, () => 'telemed_smoke_' + randomUUID());
const doctor = ids[1]!;
let tokens: string[] = [];

async function request(actor: number, method: string, path: string, body?: object, expected = 200) {
  const response = await fetch(api + path, {
    method,
    headers: { authorization: 'Bearer ' + tokens[actor], 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json() as Record<string, any>;
  if (response.status !== expected) {
    throw new Error(method + ' ' + path + ' returned ' + response.status + ' ' + JSON.stringify(data));
  }
  return data;
}

try {
  await prisma.user.createMany({ data: ids.map((id, i) => ({
    id, email: id + '@example.invalid', role: i % 2 === 1 ? 'DOCTOR' : 'CUSTOMER', passwordHash: 'disabled-smoke-login',
  })) });
  // Legacy mobile tokens must be issued after the user's last update second.
  await new Promise(resolve => setTimeout(resolve, 1100));
  tokens = await Promise.all(ids.map(id => signMobileCustomerToken(id)));
  const thread = await request(0, 'POST', '/direct/requests', { userId: doctor }, 201);
  await request(2, 'POST', '/direct/threads/' + thread.id + '/respond', { accept: true }, 403);
  await request(1, 'POST', '/direct/threads/' + thread.id + '/respond', { accept: true });
  const conversation = await request(0, 'GET', '/chat/consultations/' + thread.id + '/conversation');
  const message = await request(0, 'POST', '/chat/conversations/' + conversation.id + '/messages', {
    type: 'TEXT', text: 'Local smoke test', clientMsgId: randomUUID(),
  }, 201);
  await request(1, 'POST', '/chat/conversations/' + conversation.id + '/messages', {
    type: 'TEXT', text: 'Local reply', clientMsgId: randomUUID(), replyToId: message.id,
  }, 201);
  const call = await request(0, 'POST', '/consultations/' + thread.id + '/calls', { mode: 'AUDIO' }, 201);
  await request(2, 'GET', '/calls/' + call.id, undefined, 403);
  await request(1, 'POST', '/calls/' + call.id + '/respond', { accept: true });
  const token = await request(1, 'POST', '/calls/' + call.id + '/token');
  if (!token.token || !token.url) throw new Error('Missing LiveKit credentials');
  await request(1, 'POST', '/calls/' + call.id + '/end');
  for (const [from, to] of [[0, 2], [1, 3]] as const) {
    const sameRole = await request(from, 'POST', '/direct/requests', { userId: ids[to] }, 201);
    await request(to, 'POST', '/direct/threads/' + sameRole.id + '/respond', { accept: true });
    const video = await request(from, 'POST', '/consultations/' + sameRole.id + '/calls', { mode: 'VIDEO' }, 201);
    await request(to, 'POST', '/calls/' + video.id + '/respond', { accept: true });
    await request(to, 'POST', '/calls/' + video.id + '/end');
  }
  console.log('Local authenticated messaging, access control, audio/video calls and all role pairs passed.');
} finally {
  // Delete only rows owned by the newly generated test identities.
  const threads = await prisma.telemedDirectThread.findMany({
    where: { requesterUserId: { in: ids }, recipientUserId: { in: ids } }, select: { id: true },
  });
  const threadIds = threads.map(t => t.id);
  const conversations = await prisma.telemedConversation.findMany({
    where: { serviceRequestId: { in: threadIds }, patientUserId: { in: ids }, doctorUserId: { in: ids } },
    select: { id: true },
  });
  const conversationIds = conversations.map(c => c.id);
  const calls = await prisma.telemedVideoCall.findMany({
    where: { consultationId: { in: threadIds }, patientUserId: { in: ids }, doctorUserId: { in: ids } },
    select: { id: true },
  });
  const callIds = calls.map(c => c.id);
  await prisma.telemedVideoCallEvent.deleteMany({ where: { callId: { in: callIds } } });
  await prisma.telemedVideoCall.deleteMany({ where: { id: { in: callIds } } });
  await prisma.telemedMessageReaction.deleteMany({ where: { message: { conversationId: { in: conversationIds } } } });
  await prisma.telemedMessage.deleteMany({ where: { conversationId: { in: conversationIds } } });
  await prisma.telemedAttachment.deleteMany({ where: { conversationId: { in: conversationIds } } });
  await prisma.telemedConversationRead.deleteMany({ where: { conversationId: { in: conversationIds } } });
  await prisma.telemedConversation.deleteMany({ where: { id: { in: conversationIds } } });
  await prisma.telemedDirectThread.deleteMany({ where: { id: { in: threadIds } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
}
