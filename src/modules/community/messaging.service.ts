
import { assertNoContact, CommunityError, DAY_MS, db, forbidden, invalid, notFound, str, type Json } from './community.shared.js';
import { notify } from './notifications.service.js';
import { isActiveDoctor, isBlockedBetween, peopleByIds, personById } from './people.service.js';
import { assertRate } from './rate-limit.js';
import { assertAllowed } from './restrictions.service.js';
import { getSettings } from './settings.service.js';
import type { CommunityConversation, CommunityConversationMember, CommunityMessage, Prisma } from '../../generated/prisma/index.js';

/** 1:1 text only. A doctor can switch incoming messages off; the old conversation stays readable. */
export async function acceptsMessages(userId: string): Promise<boolean> {
  if (!(await isActiveDoctor(userId))) return true;
  const row = await db().communityDoctorSetting.findUnique({ where: { doctorId: userId } });
  return row?.acceptsMessages ?? (await getSettings()).messagingDefault;
}
async function assertCanReach(from: string, to: string): Promise<void> {
  if (await isBlockedBetween(from, to)) throw forbidden('এই ব্যক্তিকে বার্তা পাঠানো যাচ্ছে না।');
  if (!(await acceptsMessages(to))) throw new CommunityError(403, 'MESSAGES_OFF', 'এই ডাক্তার এখন বার্তা নিচ্ছেন না।');
}

const view = (m: CommunityMessage, userId: string): Json => ({
  id: m.id, conversationId: m.conversationId, senderId: m.senderId, clientMessageId: m.clientMessageId, bodyText: m.bodyText,
  status: m.status, createdAt: m.createdAt, mine: m.senderId === userId,
});

interface Membership { conversation: CommunityConversation; member: CommunityConversationMember | null; peerId: string }
async function membership(conversationId: string, userId: string): Promise<Membership> {
  const conversation = await db().communityConversation.findFirst({ where: { id: conversationId, OR: [{ userAId: userId }, { userBId: userId }] } });
  if (!conversation) throw notFound('কথোপকথনটি পাওয়া যায়নি।');
  const member = await db().communityConversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId } } });
  return { conversation, member, peerId: conversation.userAId === userId ? conversation.userBId : conversation.userAId };
}

export async function startConversation(userId: string, peerId: string): Promise<Json> {
  if (!peerId || peerId === userId) throw invalid('কাকে বার্তা পাঠাবেন তা ঠিকভাবে বাছুন।');
  const peer = await personById(peerId);
  if (!peer) throw notFound('প্রোফাইলটি পাওয়া যায়নি।');
  const [userAId, userBId] = [userId, peerId].sort() as [string, string];
  const pair = { userAId_userBId: { userAId, userBId } };
  const existing = await db().communityConversation.findUnique({ where: pair });
  if (!existing) {
    await assertAllowed(userId, 'MESSAGE');
    await assertCanReach(userId, peerId);
    const [settings, me] = await Promise.all([getSettings(), db().user.findUnique({ where: { id: userId }, select: { createdAt: true } })]);
    const fresh = !me || Date.now() - me.createdAt.getTime() < 7 * DAY_MS;
    const limit = fresh ? settings.newAccountConversationsPerDay : settings.newConversationsPerDay;
    const today = await db().communityConversation.count({ where: { createdById: userId, createdAt: { gt: new Date(Date.now() - DAY_MS) } } });
    if (today >= limit) throw new CommunityError(429, 'CONVERSATION_LIMIT', 'আজ আর নতুন কথোপকথন শুরু করা যাবে না। কাল আবার চেষ্টা করুন।');
  }
  const conversation = existing ?? (await db().communityConversation.upsert({ where: pair, create: { userAId, userBId, createdById: userId }, update: {} }));
  await db().communityConversationMember.createMany({ data: [userAId, userBId].map((id) => ({ conversationId: conversation.id, userId: id })), skipDuplicates: true });
  return { id: conversation.id, userAId, userBId, peerId, peerName: peer.name, peerPhotoUrl: peer.photoUrl, peerIsDoctor: peer.isDoctor, lastMessageAt: conversation.lastMessageAt };
}

export async function inbox(userId: string, limit: number): Promise<Json[]> {
  const rows = await db().communityConversation.findMany({
    where: { OR: [{ userAId: userId }, { userBId: userId }], lastMessageAt: { not: null } }, orderBy: { lastMessageAt: 'desc' }, take: limit,
    include: { messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 } },
  });
  const members = new Map(
    (await db().communityConversationMember.findMany({ where: { userId, conversationId: { in: rows.map((r) => r.id) } } })).map((m) => [m.conversationId, m]),
  );
  const visible = rows.filter((r) => {
    const hidden = members.get(r.id)?.hiddenBeforeAt;
    return !hidden || (r.lastMessageAt !== null && r.lastMessageAt > hidden);
  });
  const peerOf = (r: { userAId: string; userBId: string }): string => (r.userAId === userId ? r.userBId : r.userAId);
  const [people, unread] = await Promise.all([
    peopleByIds(visible.map(peerOf)),
    Promise.all(visible.map((r) => {
      const m = members.get(r.id);
      const since = [m?.lastReadAt, m?.hiddenBeforeAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
      return db().communityMessage.count({ where: { conversationId: r.id, senderId: { not: userId }, ...(since ? { createdAt: { gt: since } } : {}) } });
    })),
  ]);
  return visible.map((r, i) => {
    const peer = people.get(peerOf(r));
    return {
      id: r.id, userAId: r.userAId, userBId: r.userBId, peerId: peerOf(r), peerName: peer?.name ?? 'সদস্য', peerPhotoUrl: peer?.photoUrl ?? null,
      peerIsDoctor: peer?.isDoctor ?? false, lastMessageAt: r.lastMessageAt, messages: r.messages.map((m) => view(m, userId)),
      unread: unread[i]! > 0, unreadCount: unread[i], muted: members.get(r.id)?.muted ?? false,
    };
  });
}

/** Newest page, returned oldest-first for the chat screen. `before` is a message id. */
export async function listMessages(conversationId: string, userId: string, limit: number, before: string): Promise<Json[]> {
  const { member } = await membership(conversationId, userId);
  const anchor = before ? await db().communityMessage.findFirst({ where: { id: before, conversationId } }) : null;
  const and: Prisma.CommunityMessageWhereInput[] = [{ conversationId }];
  if (member?.hiddenBeforeAt) and.push({ createdAt: { gt: member.hiddenBeforeAt } });
  if (anchor) and.push({ OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }] });
  const rows = await db().communityMessage.findMany({ where: { AND: and }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit });
  await db().communityMessage.updateMany({ where: { conversationId, senderId: { not: userId }, status: 'SENT' }, data: { status: 'DELIVERED' } });
  return rows.reverse().map((m) => view(m, userId));
}

export async function sendMessage(conversationId: string, userId: string, body: Json): Promise<Json> {
  const { peerId } = await membership(conversationId, userId);
  const clientMessageId = str(body['clientMessageId'], 80);
  if (!clientMessageId) throw invalid('clientMessageId দিন।');
  const key = { senderId_clientMessageId: { senderId: userId, clientMessageId } };
  const existing = await db().communityMessage.findUnique({ where: key });
  if (existing) return view(existing, userId);
  await assertAllowed(userId, 'MESSAGE');
  await assertRate(userId, 'message', 40);
  await assertCanReach(userId, peerId);
  const text = typeof body['bodyText'] === 'string' ? body['bodyText'].trim() : '';
  if (!text || text.length > 1000) throw invalid('বার্তা ১ থেকে ১০০০ অক্ষরের মধ্যে লিখুন।');
  await assertNoContact(userId, { message: text }, 'COMMUNITY_CONVERSATION', conversationId);
  const { messageRetentionDays } = await getSettings();
  const now = new Date();
  // Two taps of "send" race here; the unique key keeps one row and both callers get it.
  const made = await db().communityMessage.createMany({
    data: [{ conversationId, senderId: userId, clientMessageId, bodyText: text, createdAt: now, purgeEligibleAt: new Date(now.getTime() + messageRetentionDays * DAY_MS) }],
    skipDuplicates: true,
  });
  const message = await db().communityMessage.findUniqueOrThrow({ where: key });
  if (made.count) {
    await db().communityConversation.update({ where: { id: conversationId }, data: { lastMessageAt: now } });
    const peer = await db().communityConversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: peerId } } });
    if (!peer?.muted) void notify({ to: peerId, from: userId, type: 'MESSAGE', targetId: conversationId, payload: { conversationId } });
  }
  return view(message, userId);
}

export async function markConversationRead(conversationId: string, userId: string): Promise<Json> {
  await membership(conversationId, userId);
  const now = new Date();
  const last = await db().communityMessage.findFirst({ where: { conversationId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } });
  await db().$transaction([
    db().communityConversationMember.updateMany({ where: { conversationId, userId }, data: { lastReadAt: now, lastReadMessageId: last?.id ?? null } }),
    db().communityMessage.updateMany({ where: { conversationId, senderId: { not: userId }, status: { not: 'READ' } }, data: { status: 'READ' } }),
  ]);
  return { read: true };
}
/** "Delete for me": hidden for this user at once, kept on the server for the retention period. */
export async function hideConversation(conversationId: string, userId: string): Promise<Json> {
  await membership(conversationId, userId);
  await db().communityConversationMember.updateMany({ where: { conversationId, userId }, data: { hiddenBeforeAt: new Date() } });
  return { hidden: true };
}
export async function muteConversation(conversationId: string, userId: string, muted: unknown): Promise<Json> {
  await membership(conversationId, userId);
  await db().communityConversationMember.updateMany({ where: { conversationId, userId }, data: { muted: muted === true } });
  return { muted: muted === true };
}

// ── Retention: nothing is deleted without an approved batch, and never inside two years ──

const eligible = (cutoff: Date): Prisma.CommunityMessageWhereInput => ({
  purgeEligibleAt: { lte: cutoff },
  // Both rules, so a wrong stored date can never remove a message younger than two years.
  createdAt: { lte: new Date(cutoff.getTime() - 730 * DAY_MS) },
});
export async function requestPurge(requestedBy: string, reason: string, now = new Date()): Promise<Json | null> {
  const open = await db().communityPurgeBatch.findFirst({ where: { status: 'REQUESTED' } });
  if (open) return open;
  const messageCount = await db().communityMessage.count({ where: eligible(now) });
  if (!messageCount) return null;
  return db().communityPurgeBatch.create({ data: { requestedBy, reason, messageCount, scope: { cutoff: now.toISOString() } } });
}
export async function decidePurge(batchId: string, adminId: string, approve: boolean, reason: string): Promise<Json> {
  const batch = await db().communityPurgeBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw notFound('মোছার আবেদনটি পাওয়া যায়নি।');
  const claimed = await db().communityPurgeBatch.updateMany({
    where: { id: batchId, status: 'REQUESTED' }, data: { status: approve ? 'APPROVED' : 'REJECTED', approvedBy: adminId, ...(reason ? { reason } : {}) },
  });
  if (!claimed.count) throw new CommunityError(409, 'CONFLICT', 'এই আবেদনের সিদ্ধান্ত আগেই হয়েছে।');
  if (!approve) return { deleted: 0, status: 'REJECTED' };
  const wanted = new Date(String((batch.scope as { cutoff?: string }).cutoff ?? 0));
  const cutoff = new Date(Math.min(wanted.getTime() || 0, Date.now()));
  // A reported message is evidence until its report is closed.
  const held = (await db().communityReport.findMany({ where: { targetType: 'MESSAGE', status: 'OPEN' }, select: { targetId: true } })).map((r) => r.targetId);
  const { count } = await db().communityMessage.deleteMany({ where: { AND: [eligible(cutoff), { id: { notIn: held } }] } });
  await db().communityPurgeBatch.update({ where: { id: batchId }, data: { status: 'EXECUTED', executedAt: new Date(), messageCount: count } });
  return { deleted: count, status: 'EXECUTED' };
}
