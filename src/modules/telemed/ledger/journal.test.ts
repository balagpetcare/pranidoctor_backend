import { describe, expect, it } from 'vitest';

import {
  LEDGER_ACCOUNTS,
  LedgerError,
  bdtToPoisha,
  buildJournal,
  consultationEarnedJournal,
  doctorPayoutJournal,
  paymentCaptureJournal,
  poishaToBdt,
  refundToWalletJournal,
} from './journal.js';

const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

describe('money parsing', () => {
  it('converts BDT strings to poisha exactly', () => {
    expect(bdtToPoisha('1500')).toBe(150000n);
    expect(bdtToPoisha('1500.5')).toBe(150050n);
    expect(bdtToPoisha('0.07')).toBe(7n);
  });

  it('rejects malformed or over-precise amounts', () => {
    for (const bad of ['-1', '1.234', 'abc', '', '1,000']) {
      expect(() => bdtToPoisha(bad)).toThrow(LedgerError);
    }
  });

  it('formats poisha back to a two-decimal string', () => {
    expect(poishaToBdt(150050n)).toBe('1500.50');
    expect(poishaToBdt(7n)).toBe('0.07');
  });
});

describe('buildJournal', () => {
  it('accepts a balanced journal', () => {
    const j = buildJournal([
      { account: LEDGER_ACCOUNTS.BANK, debitPoisha: 100n, creditPoisha: 0n },
      { account: LEDGER_ACCOUNTS.DOCTOR_PAYABLE, debitPoisha: 0n, creditPoisha: 100n },
    ]);
    expect(j.totalPoisha).toBe(100n);
    expect(Object.isFrozen(j)).toBe(true);
  });

  it('rejects unbalanced journals', () => {
    expect(() =>
      buildJournal([
        { account: LEDGER_ACCOUNTS.BANK, debitPoisha: 100n, creditPoisha: 0n },
        { account: LEDGER_ACCOUNTS.DOCTOR_PAYABLE, debitPoisha: 0n, creditPoisha: 99n },
      ]),
    ).toThrow(/does not balance/);
  });

  it('rejects lines with both or neither side set, and unknown accounts', () => {
    expect(() =>
      buildJournal([
        { account: LEDGER_ACCOUNTS.BANK, debitPoisha: 5n, creditPoisha: 5n },
        { account: LEDGER_ACCOUNTS.DOCTOR_PAYABLE, debitPoisha: 0n, creditPoisha: 0n },
      ]),
    ).toThrow(LedgerError);
    expect(() =>
      buildJournal([
        { account: 'SOMEWHERE' as never, debitPoisha: 5n, creditPoisha: 0n },
        { account: LEDGER_ACCOUNTS.BANK, debitPoisha: 0n, creditPoisha: 5n },
      ]),
    ).toThrow(/Unknown ledger account/);
  });
});

describe('domain journals always balance', () => {
  it('payment capture', () => {
    const j = paymentCaptureJournal(50000n);
    expect(sum(j.lines.map((l) => l.debitPoisha))).toBe(sum(j.lines.map((l) => l.creditPoisha)));
  });

  it('consultation earned with commission and gateway fee', () => {
    const j = consultationEarnedJournal({
      grossPoisha: 50000n,
      doctorSharePoisha: 38000n,
      platformCommissionPoisha: 10000n,
      gatewayFeePoisha: 2000n,
    });
    expect(j.totalPoisha).toBe(50000n);
  });

  it('refuses a split that does not add up to gross', () => {
    expect(() =>
      consultationEarnedJournal({
        grossPoisha: 50000n,
        doctorSharePoisha: 38000n,
        platformCommissionPoisha: 10000n,
        gatewayFeePoisha: 1999n,
      }),
    ).toThrow(/Split does not add up/);
  });

  it('payout and refund journals', () => {
    expect(doctorPayoutJournal(12345n).totalPoisha).toBe(12345n);
    expect(refundToWalletJournal(700n).totalPoisha).toBe(700n);
  });
});
