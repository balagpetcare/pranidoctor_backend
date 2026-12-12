import { describe, expect, it } from 'vitest';

import type { PayoutPlan } from './monthly-payout.js';
import { buildPayoutSheet, payoutSheetToCsv, type DoctorPayoutDestination } from './payout-sheet.js';

const plan: PayoutPlan = {
  periodStart: new Date('2026-11-01T00:00:00Z'),
  periodEnd: new Date('2026-12-01T00:00:00Z'),
  payouts: [
    { doctorId: 'doc_aaaaaa', amountPoisha: 76000n, earningIds: ['e1', 'e2'] },
    { doctorId: 'doc_bbbbbb', amountPoisha: 50050n, earningIds: ['e3'] },
    { doctorId: 'doc_cccccc', amountPoisha: 60000n, earningIds: ['e4'] },
  ],
  carriedForward: [{ doctorId: 'doc_dddddd', amountPoisha: 1000n }],
  excludedEarningIds: [],
};

const dest = new Map<string, DoctorPayoutDestination>([
  ['doc_aaaaaa', { doctorId: 'doc_aaaaaa', doctorName: 'ডা. রহিম', method: 'BKASH', accountName: 'Rahim', accountNumber: '01712345678', verified: true }],
  ['doc_bbbbbb', { doctorId: 'doc_bbbbbb', doctorName: 'Dr, Karim', method: 'BANK', accountName: 'Karim "K"', bankName: 'Sonali', branchName: 'Dhaka', routingNumber: '090', accountNumber: '123456789012', verified: true }],
  ['doc_cccccc', { doctorId: 'doc_cccccc', doctorName: 'Dr X', method: 'NAGAD', accountName: 'X', accountNumber: '01812345678', verified: false }],
]);

describe('monthly payout sheet', () => {
  it('lists verified doctors with totals and blocks unverified ones', () => {
    const sheet = buildPayoutSheet({ plan, destinations: dest, periodLabel: '2026-11' });
    expect(sheet.rows.map((r) => r.amountBdt)).toEqual(['760.00', '500.50']);
    expect(sheet.blocked).toEqual([{ doctorId: 'doc_cccccc', reason: 'account not verified', amountBdt: '600.00' }]);
    expect(sheet.totalBdt).toBe('1260.50');
    expect(sheet.carriedForward).toEqual([{ doctorId: 'doc_dddddd', amountBdt: '10.00' }]);
  });

  it('marks no doctor as missing destination when the destination exists', () => {
    const sheet = buildPayoutSheet({ plan: { ...plan, payouts: [{ doctorId: 'nobody', amountPoisha: 100n, earningIds: [] }] }, destinations: dest, periodLabel: '2026-11' });
    expect(sheet.blocked[0]?.reason).toBe('no payout account');
  });

  it('writes CSV with BOM, quoted commas/quotes and a total line', () => {
    const csv = payoutSheetToCsv(buildPayoutSheet({ plan, destinations: dest, periodLabel: '2026-11' }));
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"Dr, Karim"');
    expect(csv).toContain('"Karim ""K"""');
    expect(csv.trimEnd().split('\r\n').pop()).toContain('TOTAL,1260.50');
  });
});
