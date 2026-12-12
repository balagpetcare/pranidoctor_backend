/**
 * Doctor payout destinations: bank account, bKash or Nagad (owner requirement, 2026-12-12).
 * Validation is pure. The raw account number is never returned to clients; only a mask is shown.
 */

export const PAYOUT_METHODS = ['BANK', 'BKASH', 'NAGAD', 'ROCKET'] as const;
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];

export type PayoutAccountInput =
  | { method: 'BANK'; accountName: string; bankName: string; accountNumber: string; branchName?: string; routingNumber?: string }
  | { method: 'BKASH' | 'NAGAD' | 'ROCKET'; accountName: string; mobileNumber: string };

export class PayoutAccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayoutAccountError';
  }
}

/** Accepts 01XXXXXXXXX (11 digits, operator prefix 013–019), with optional +880 / 880 prefix. Bengali digits normalised. */
export function normaliseBdMobile(input: string): string {
  const ascii = input.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/[\s-]/g, '');
  const local = ascii.replace(/^\+?880/, '0');
  if (!/^01[3-9]\d{8}$/.test(local)) {
    throw new PayoutAccountError('মোবাইল নম্বর সঠিক নয় (যেমন 017XXXXXXXX)');
  }
  return local;
}

export function validatePayoutAccount(input: PayoutAccountInput): { method: PayoutMethod; accountName: string; accountNumber: string; bankName?: string; branchName?: string; routingNumber?: string } {
  const accountName = input.accountName.trim();
  if (accountName.length < 3 || accountName.length > 120) {
    throw new PayoutAccountError('অ্যাকাউন্টের নাম ৩–১২০ অক্ষরের মধ্যে হতে হবে');
  }
  if (input.method === 'BANK') {
    const number = input.accountNumber.replace(/[\s-]/g, '');
    if (!/^\d{8,20}$/.test(number)) {
      throw new PayoutAccountError('ব্যাংক অ্যাকাউন্ট নম্বর ৮–২০ সংখ্যার হতে হবে');
    }
    const bankName = input.bankName.trim();
    if (bankName.length < 2) throw new PayoutAccountError('ব্যাংকের নাম দিন');
    return { method: 'BANK', accountName, accountNumber: number, bankName, branchName: input.branchName?.trim() ?? '', routingNumber: input.routingNumber?.trim() ?? '' };
  }
  return { method: input.method, accountName, accountNumber: normaliseBdMobile(input.mobileNumber) };
}

/** Shows only the last 4 characters, e.g. "******5678". */
export function maskAccountNumber(number: string): string {
  const tail = number.slice(-4);
  return `${'*'.repeat(Math.max(0, number.length - 4))}${tail}`;
}
