/**
 * Double-entry journal primitives for telemedicine money.
 * All amounts are integer poisha (1 BDT = 100 poisha) as bigint. No floating point.
 * Pure functions only: persistence and immutability are enforced by the repository and DB triggers.
 */

export const LEDGER_ACCOUNTS = {
  GATEWAY_CLEARING: 'GATEWAY_CLEARING',
  BANK: 'BANK',
  CONSULT_HOLD: 'CONSULT_HOLD',
  DOCTOR_PAYABLE: 'DOCTOR_PAYABLE',
  CUSTOMER_REFUND_PAYABLE: 'CUSTOMER_REFUND_PAYABLE',
  CUSTOMER_WALLET: 'CUSTOMER_WALLET',
  PLATFORM_REVENUE: 'PLATFORM_REVENUE',
} as const;

export type LedgerAccountCode = (typeof LEDGER_ACCOUNTS)[keyof typeof LEDGER_ACCOUNTS];

export type JournalLine = {
  account: LedgerAccountCode;
  debitPoisha: bigint;
  creditPoisha: bigint;
  memo?: string;
};

export type Journal = {
  lines: readonly JournalLine[];
  totalPoisha: bigint;
};

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerError';
  }
}

const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;

/** Parses a BDT decimal string ("1500", "1500.5", "1500.50") into poisha. Rejects negatives and >2 decimals. */
export function bdtToPoisha(amount: string): bigint {
  const trimmed = amount.trim();
  if (!AMOUNT_PATTERN.test(trimmed)) {
    throw new LedgerError(`Invalid BDT amount: ${amount}`);
  }
  const parts = trimmed.split('.');
  const whole = parts[0] ?? '0';
  const frac = parts[1] ?? '';
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
}

/** Formats poisha as a BDT string with two decimals, e.g. 150050n -> "1500.50". */
export function poishaToBdt(poisha: bigint): string {
  const negative = poisha < 0n;
  const abs = negative ? -poisha : poisha;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

/** Validates a set of lines and returns an immutable journal. Throws LedgerError when unbalanced or malformed. */
export function buildJournal(lines: readonly JournalLine[]): Journal {
  if (lines.length < 2) {
    throw new LedgerError('A journal needs at least two lines');
  }
  let debits = 0n;
  let credits = 0n;
  for (const line of lines) {
    if (!Object.values(LEDGER_ACCOUNTS).includes(line.account)) {
      throw new LedgerError(`Unknown ledger account: ${line.account}`);
    }
    if (line.debitPoisha < 0n || line.creditPoisha < 0n) {
      throw new LedgerError('Journal amounts cannot be negative');
    }
    const hasDebit = line.debitPoisha > 0n;
    const hasCredit = line.creditPoisha > 0n;
    if (hasDebit === hasCredit) {
      throw new LedgerError('Each line must have exactly one of debit or credit greater than zero');
    }
    debits += line.debitPoisha;
    credits += line.creditPoisha;
  }
  if (debits !== credits) {
    throw new LedgerError(`Journal does not balance: debit ${debits} vs credit ${credits}`);
  }
  return Object.freeze({ lines: Object.freeze([...lines]), totalPoisha: debits });
}

/** Payment captured and verified by server-side verification: money is in gateway clearing, held for the consultation. */
export function paymentCaptureJournal(grossPoisha: bigint): Journal {
  return buildJournal([
    { account: LEDGER_ACCOUNTS.GATEWAY_CLEARING, debitPoisha: grossPoisha, creditPoisha: 0n, memo: 'EPS capture' },
    { account: LEDGER_ACCOUNTS.CONSULT_HOLD, debitPoisha: 0n, creditPoisha: grossPoisha, memo: 'Held for consultation' },
  ]);
}

export function walletCaptureJournal(grossPoisha: bigint): Journal {
  return buildJournal([
    { account: LEDGER_ACCOUNTS.CUSTOMER_WALLET, debitPoisha: grossPoisha, creditPoisha: 0n, memo: 'Wallet payment' },
    { account: LEDGER_ACCOUNTS.CONSULT_HOLD, debitPoisha: 0n, creditPoisha: grossPoisha, memo: 'Held for consultation' },
  ]);
}

export function walletTopUpJournal(amountPoisha: bigint): Journal {
  return buildJournal([
    { account: LEDGER_ACCOUNTS.GATEWAY_CLEARING, debitPoisha: amountPoisha, creditPoisha: 0n, memo: 'Wallet top up' },
    { account: LEDGER_ACCOUNTS.CUSTOMER_WALLET, debitPoisha: 0n, creditPoisha: amountPoisha, memo: 'Customer wallet credit' },
  ]);
}

/** Consultation completed and no dispute: release the hold into the doctor's payable and platform revenue. */
export function consultationEarnedJournal(args: {
  grossPoisha: bigint;
  doctorSharePoisha: bigint;
  platformCommissionPoisha: bigint;
  gatewayFeePoisha: bigint;
}): Journal {
  const { grossPoisha, doctorSharePoisha, platformCommissionPoisha, gatewayFeePoisha } = args;
  if (doctorSharePoisha + platformCommissionPoisha + gatewayFeePoisha !== grossPoisha) {
    throw new LedgerError('Split does not add up to gross amount');
  }
  const lines: JournalLine[] = [
    { account: LEDGER_ACCOUNTS.CONSULT_HOLD, debitPoisha: grossPoisha, creditPoisha: 0n, memo: 'Release hold' },
    { account: LEDGER_ACCOUNTS.DOCTOR_PAYABLE, debitPoisha: 0n, creditPoisha: doctorSharePoisha, memo: 'Doctor share' },
    { account: LEDGER_ACCOUNTS.PLATFORM_REVENUE, debitPoisha: 0n, creditPoisha: platformCommissionPoisha, memo: 'Commission' },
  ];
  if (gatewayFeePoisha > 0n) {
    // Gateway fee is recognised as a reduction of platform revenue (contra), not a separate expense line in this version.
    lines.push({ account: LEDGER_ACCOUNTS.GATEWAY_CLEARING, debitPoisha: 0n, creditPoisha: gatewayFeePoisha, memo: 'Gateway fee retained' });
  }
  return buildJournal(lines);
}

/** Monthly payout to a doctor after the bank/gateway disbursement has been confirmed. */
export function doctorPayoutJournal(amountPoisha: bigint): Journal {
  return buildJournal([
    { account: LEDGER_ACCOUNTS.DOCTOR_PAYABLE, debitPoisha: amountPoisha, creditPoisha: 0n, memo: 'Doctor payout' },
    { account: LEDGER_ACCOUNTS.BANK, debitPoisha: 0n, creditPoisha: amountPoisha, memo: 'Paid out' },
  ]);
}

/** Approved refund to customer, credited to wallet (no gateway call). */
export function refundToWalletJournal(amountPoisha: bigint): Journal {
  return buildJournal([
    { account: LEDGER_ACCOUNTS.CONSULT_HOLD, debitPoisha: amountPoisha, creditPoisha: 0n, memo: 'Refund from hold' },
    { account: LEDGER_ACCOUNTS.CUSTOMER_WALLET, debitPoisha: 0n, creditPoisha: amountPoisha, memo: 'Wallet credit' },
  ]);
}
