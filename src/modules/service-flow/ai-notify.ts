/**
 * Technician-side notification events for the AI service module.
 *
 * Every one of these is a `Notification` row with a structured `event` and the id the app needs to deep-link to,
 * written through the existing `createNotificationForUser` path so inbox push and the notification list keep working.
 * Nothing here throws: a booking must never fail because a message could not be written, which is also why the
 * dedupe check is best-effort and a race can at worst write the second row.
 */
import { NotificationType } from '../../generated/prisma/index.js';
import { createNotificationForUser } from '../../legacy/web/lib/notifications/notification-service.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { loadCoverageMatchers } from '../partner-auth/partner-coverage-index.js';
import { hiddenProviderIds } from '../partner-packages/partner-package.visibility.js';

export const AiEvent = {
  REQUEST_NEW: 'AI_REQUEST_NEW',
  REQUEST_ACCEPTED: 'AI_REQUEST_ACCEPTED',
  REQUEST_ON_THE_WAY: 'AI_REQUEST_ON_THE_WAY',
  REQUEST_ARRIVED: 'AI_REQUEST_ARRIVED',
  REQUEST_COMPLETED: 'AI_REQUEST_COMPLETED',
  REQUEST_DECLINED: 'AI_REQUEST_DECLINED',
  TECH_LOW_STOCK: 'TECH_LOW_STOCK',
  TECH_EXPIRY: 'TECH_EXPIRY',
  TECH_DELIVERY_INCOMING: 'TECH_DELIVERY_INCOMING',
  PREGNANCY_CHECK_DUE: 'PREGNANCY_CHECK_DUE',
} as const;

export type AiEventName = (typeof AiEvent)[keyof typeof AiEvent];

export type AiEventRefs = {
  serviceRequestId?: string | null;
  recordId?: string | null;
  lotId?: string | null;
  animalId?: string | null;
};

const REF_KEYS = ['serviceRequestId', 'recordId', 'lotId', 'animalId'] as const;

/** The first reference present doubles as the dedupe key: one event per user, per event, per subject. */
function primaryRef(refs: AiEventRefs): { key: (typeof REF_KEYS)[number]; value: string } | null {
  for (const key of REF_KEYS) {
    const value = refs[key];
    if (value) return { key, value };
  }
  return null;
}

async function alreadySent(userId: string, event: string, ref: { key: string; value: string }): Promise<boolean> {
  const row = await getPrisma().notification.findFirst({
    where: {
      userId,
      AND: [
        { metadataJson: { path: ['event'], equals: event } },
        { metadataJson: { path: [ref.key], equals: ref.value } },
      ],
    },
    select: { id: true },
  });
  return row != null;
}

export type AiEventMessage = {
  userId: string;
  event: AiEventName;
  title: string;
  body: string;
  refs?: AiEventRefs;
};

/** Writes one inbox row, at most once per (user, event, subject). Never throws. */
export async function notifyAiEvent(message: AiEventMessage): Promise<boolean> {
  const refs = message.refs ?? {};
  const ref = primaryRef(refs);
  try {
    if (ref && (await alreadySent(message.userId, message.event, ref))) return false;
  } catch (error) {
    console.error('[ai-notify] dedupe check failed', error);
  }
  try {
    await createNotificationForUser({
      userId: message.userId,
      type: NotificationType.REQUEST_UPDATE,
      title: message.title,
      body: message.body,
      metadataJson: {
        event: message.event,
        ...(refs.serviceRequestId ? { serviceRequestId: refs.serviceRequestId } : {}),
        ...(refs.recordId ? { recordId: refs.recordId } : {}),
        ...(refs.lotId ? { lotId: refs.lotId } : {}),
        ...(refs.animalId ? { animalId: refs.animalId } : {}),
      },
    });
    return true;
  } catch (error) {
    console.error('[ai-notify] notification failed', error);
    return false;
  }
}

/**
 * New open request: the assigned technician, or everyone whose approved coverage matches the farm.
 *
 * Bounded on purpose — a request that fans out to `limit` technicians stops there rather than notifying a district.
 */
export async function notifyNewAiRequest(params: {
  requestId: string;
  assignedTechnicianProfileId: string | null;
  district: string;
  upazila: string;
  unionOrArea: string | null;
  limit?: number;
}): Promise<number> {
  try {
    return await fanOutNewAiRequest(params);
  } catch (error) {
    // A booking must never fail because the fan-out could not run — a database hiccup here is not the farmer's problem.
    console.error('[ai-notify] new-request fan-out failed', error);
    return 0;
  }
}

async function fanOutNewAiRequest(params: {
  requestId: string;
  assignedTechnicianProfileId: string | null;
  district: string;
  upazila: string;
  unionOrArea: string | null;
  limit?: number;
}): Promise<number> {
  const prisma = getPrisma();
  let recipients: { userId: string }[] = [];
  if (params.assignedTechnicianProfileId) {
    const profile = await prisma.aiTechnicianProfile.findUnique({
      where: { id: params.assignedTechnicianProfileId },
      select: { userId: true },
    });
    if (profile) recipients = [profile];
  } else {
    recipients = await eligibleTechniciansForArea(params.district, params.upazila, params.unionOrArea, params.limit ?? 40);
  }
  let sent = 0;
  for (const recipient of recipients) {
    const wrote = await notifyAiEvent({
      userId: recipient.userId,
      event: AiEvent.REQUEST_NEW,
      title: 'নতুন সেবার অনুরোধ',
      body: `${params.upazila}, ${params.district} এলাকায় একটি কৃত্রিম প্রজননের অনুরোধ এসেছে।`,
      refs: { serviceRequestId: params.requestId },
    });
    if (wrote) sent += 1;
  }
  return sent;
}

/** Published, active technicians whose coverage index matches the farm. One query for the whole candidate set. */
export async function eligibleTechniciansForArea(
  district: string,
  upazila: string,
  unionOrArea: string | null,
  limit: number,
): Promise<{ userId: string }[]> {
  const prisma = getPrisma();
  const unlisted = await hiddenProviderIds('AI_TECHNICIAN');
  const candidates = await prisma.aiTechnicianProfile.findMany({
    where: {
      ...(unlisted.length ? { id: { notIn: unlisted } } : {}),
      status: 'PUBLISHED',
      providerStatus: 'ACTIVE',
      user: { is: { status: 'ACTIVE' } },
    },
    select: { id: true, userId: true },
    take: 500,
  });
  if (candidates.length === 0) return [];
  const matchers = await loadCoverageMatchers(candidates.map((c) => c.id), prisma);
  return candidates
    .filter((c) => matchers.get(c.id)?.(district, upazila, unionOrArea) === true)
    .slice(0, limit)
    .map((c) => ({ userId: c.userId }));
}
