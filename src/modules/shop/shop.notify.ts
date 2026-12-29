/**
 * Shop notifications, through the existing inbox and push path.
 *
 * Two rules, both enforced here rather than trusted to the callers:
 *  - a notification is deduplicated: the same user, type, title and body is written once;
 *  - a failed notification never fails the thing that caused it, so every call is try/catch and
 *    fire-and-forget at the call site.
 */
import { NotificationType } from '../../generated/prisma/index.js';
import { createNotificationForUser } from '../../legacy/web/lib/notifications/notification-service.js';
import { prisma } from './shop.shared.js';

type ShopNoticeKind = 'order_status' | 'return_decision' | 'back_in_stock' | 'price_drop';

const TYPE: Record<ShopNoticeKind, NotificationType> = {
  order_status: NotificationType.SYSTEM,
  return_decision: NotificationType.REVIEW,
  back_in_stock: NotificationType.SYSTEM,
  price_drop: NotificationType.MARKETING,
};

export type ShopNotice = {
  userId: string;
  kind: ShopNoticeKind;
  title: string;
  body: string;
  /** Stable identity for the dedupe check, e.g. `order:<id>:DELIVERED`. */
  dedupeKey: string;
  metadata: Record<string, unknown>;
};

/** Writes one inbox row, once. Returns true when a row was written. */
export async function notifyShop(notice: ShopNotice): Promise<boolean> {
  const type = TYPE[notice.kind];
  const duplicate = await prisma().notification.findFirst({
    where: {
      userId: notice.userId,
      type,
      title: notice.title,
      body: notice.body,
      metadataJson: { path: ['dedupeKey'], equals: notice.dedupeKey },
    },
    select: { id: true },
  });
  if (duplicate) return false;
  await createNotificationForUser({
    userId: notice.userId,
    title: notice.title,
    body: notice.body,
    type,
    metadataJson: { dedupeKey: notice.dedupeKey, kind: notice.kind, ...notice.metadata } as never,
  });
  return true;
}

/** Never throws: a notification problem is logged by the inbox path, not raised into an order. */
export async function notifyShopQuietly(notice: ShopNotice): Promise<void> {
  try {
    await notifyShop(notice);
  } catch {
    // Intentionally ignored: the order, refund or stock change already succeeded.
  }
}

const STATUS_TEXT_BN: Record<string, string> = {
  PLACED: 'অর্ডারটি পাওয়া গেছে',
  CONFIRMED: 'অর্ডারটি নিশ্চিত হয়েছে',
  PACKING: 'অর্ডারটি প্যাকিং হচ্ছে',
  ON_THE_WAY: 'অর্ডারটি পথে আছে',
  DELIVERED: 'অর্ডারটি পৌঁছে গেছে',
  CANCELLED: 'অর্ডারটি বাতিল হয়েছে',
};

export function notifyOrderStatus(input: {
  userId: string;
  orderId: string;
  orderNo: string;
  status: string;
}): Promise<void> {
  const text = STATUS_TEXT_BN[input.status] ?? `অর্ডারের অবস্থা: ${input.status}`;
  return notifyShopQuietly({
    userId: input.userId,
    kind: 'order_status',
    title: text,
    body: `অর্ডার ${input.orderNo}`,
    dedupeKey: `order:${input.orderId}:${input.status}`,
    metadata: { orderId: input.orderId, status: input.status },
  });
}

export function notifyReturnDecision(input: {
  userId: string;
  returnId: string;
  orderNo: string;
  status: string;
  note: string | null;
}): Promise<void> {
  const text =
    input.status === 'APPROVED'
      ? 'ফেরতের আবেদন মঞ্জুর হয়েছে'
      : input.status === 'REJECTED'
        ? 'ফেরতের আবেদন মঞ্জুর হয়নি'
        : 'ফেরতের আবেদন পাওয়া গেছে';
  return notifyShopQuietly({
    userId: input.userId,
    kind: 'return_decision',
    title: text,
    body: input.note ? `অর্ডার ${input.orderNo} — ${input.note}` : `অর্ডার ${input.orderNo}`,
    dedupeKey: `return:${input.returnId}:${input.status}`,
    metadata: { returnId: input.returnId, status: input.status },
  });
}
