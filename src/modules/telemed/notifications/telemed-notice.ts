import type { Prisma } from '../../../generated/prisma/index.js';

export type TelemedNoticeKind = 'wallet_refund' | 'wallet_topup' | 'consultation_accepted';

export function telemedNoticeId(kind: TelemedNoticeKind, reference: string): string {
  return kind + '_' + reference;
}

/** Store the inbox item in the same transaction as the state change. */
export async function storeTelemedNotice(
  tx: Prisma.TransactionClient, kind: TelemedNoticeKind, reference: string, userId: string,
): Promise<void> {
  const content = {
    wallet_refund: ['টাকা ওয়ালেটে ফেরত এসেছে', 'পরামর্শের টাকা আপনার ওয়ালেটে যোগ হয়েছে।'],
    wallet_topup: ['ওয়ালেটে টাকা যোগ হয়েছে', 'আপনার রিচার্জ সফল হয়েছে।'],
    consultation_accepted: ['ডাক্তার অনুরোধ গ্রহণ করেছেন', 'আপনার পরামর্শের অনুরোধের অবস্থা দেখতে অ্যাপ খুলুন।'],
  }[kind];
  await tx.notification.createMany({
    data: [{ id: telemedNoticeId(kind, reference), userId, type: 'SYSTEM',
      title: content[0]!, body: content[1]!, metadataJson: { kind, reference } }],
    skipDuplicates: true,
  });
}
