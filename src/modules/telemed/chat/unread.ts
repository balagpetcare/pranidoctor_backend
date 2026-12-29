/**
 * Unread message counts per consultation, for the appointments cards.
 *
 * Kept next to the chat module because the count is a chat fact: the appointments and instant lists only
 * borrow it to badge the message button.
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';

/**
 * Unread messages per consultation for one user, in a single query.
 *
 * A read mark only exists for someone who has opened the conversation, so the join is a LEFT JOIN and a
 * missing row counts every message from the other person as unread.
 */
export async function unreadByConsultation(
  userId: string,
  consultationIds: string[],
): Promise<Map<string, number>> {
  if (consultationIds.length === 0) return new Map();
  const rows = await getPrisma().$queryRaw<Array<{ consultationId: string; unread: bigint }>>(Prisma.sql`
    SELECT c."serviceRequestId" AS "consultationId", COUNT(*) AS "unread"
    FROM "TelemedMessage" m
    JOIN "TelemedConversation" c ON c."id" = m."conversationId"
    LEFT JOIN "TelemedConversationRead" r ON r."conversationId" = m."conversationId" AND r."userId" = ${userId}
    WHERE c."serviceRequestId" IN (${Prisma.join(consultationIds)})
      AND m."senderUserId" <> ${userId}
      AND m."seq" > COALESCE(r."upToSeq", 0)
    GROUP BY c."serviceRequestId"`);
  return new Map(rows.map(r => [r.consultationId, Number(r.unread)]));
}
