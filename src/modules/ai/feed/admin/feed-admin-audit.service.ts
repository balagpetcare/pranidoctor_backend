import type { Prisma } from '../../../../generated/prisma/index.js';
import { getPrisma } from '../../../../shared/database/prisma.js';

export type FeedAdminAuditInput = {
  entityId?: string | undefined;
  versionId?: string | undefined;
  eventType: string;
  actorId: string;
  actorRole?: string | undefined;
  detail?: Record<string, unknown> | undefined;
};

export async function recordFeedAdminAudit(
  input: FeedAdminAuditInput,
  tx?: Prisma.TransactionClient,
): Promise<void> {
  const db = tx ?? getPrisma();
  await db.vkKnowledgeAuditEvent.create({
    data: {
      entityId: input.entityId ?? null,
      versionId: input.versionId ?? null,
      eventType: input.eventType,
      actorId: input.actorId,
      actorRole: input.actorRole ?? null,
      detailJson: (input.detail ?? {}) as Prisma.InputJsonValue,
    },
  });
}

export async function listFeedAdminAudit(params: {
  entityId: string;
  limit?: number | undefined;
}): Promise<
  Array<{
    id: string;
    eventType: string;
    actorId: string | null;
    actorRole: string | null;
    detailJson: unknown;
    createdAt: Date;
    versionId: string | null;
  }>
> {
  return getPrisma().vkKnowledgeAuditEvent.findMany({
    where: { entityId: params.entityId },
    orderBy: { createdAt: 'desc' },
    take: params.limit ?? 50,
    select: {
      id: true,
      eventType: true,
      actorId: true,
      actorRole: true,
      detailJson: true,
      createdAt: true,
      versionId: true,
    },
  });
}
