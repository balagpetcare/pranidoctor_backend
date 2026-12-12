/**
 * Monthly payout sheet. Admin downloads it and pays each doctor manually:
 * BANK -> bank transfer, BKASH / NAGAD / ROCKET -> mobile wallet. EPS plays no part here.
 * Output is CSV with a UTF-8 BOM so Excel opens Bengali text correctly.
 */
import { poishaToBdt } from '../ledger/journal.js';
import type { PayoutPlan } from './monthly-payout.js';

export type DoctorPayoutDestination = {
  doctorId: string;
  doctorName: string;
  method: 'BANK' | 'BKASH' | 'NAGAD' | 'ROCKET';
  accountName: string;
  bankName?: string;
  branchName?: string;
  routingNumber?: string;
  /** Full account or wallet number. Only present in the restricted export path. */
  accountNumber: string;
  verified: boolean;
};

export type PayoutSheetRow = {
  doctorId: string;
  doctorName: string;
  method: string;
  accountName: string;
  bankName: string;
  branchName: string;
  routingNumber: string;
  accountNumber: string;
  amountBdt: string;
  earningCount: number;
  reference: string;
};

export type PayoutSheet = {
  rows: PayoutSheetRow[];
  /** Doctors with a payable amount but no verified destination. They must be fixed before paying. */
  blocked: { doctorId: string; reason: string; amountBdt: string }[];
  /** Doctors below the minimum; carried forward. */
  carriedForward: { doctorId: string; amountBdt: string }[];
  totalBdt: string;
};

const HEADERS = [
  'Reference', 'Doctor ID', 'Doctor Name', 'Method', 'Account Name', 'Bank Name', 'Branch', 'Routing No',
  'Account / Wallet No', 'Amount (BDT)', 'Earnings Count',
] as const;

export function buildPayoutSheet(args: {
  plan: PayoutPlan;
  destinations: ReadonlyMap<string, DoctorPayoutDestination>;
  periodLabel: string;
}): PayoutSheet {
  const rows: PayoutSheetRow[] = [];
  const blocked: PayoutSheet['blocked'] = [];
  let total = 0n;
  for (const p of args.plan.payouts) {
    const dest = args.destinations.get(p.doctorId);
    const amountBdt = poishaToBdt(p.amountPoisha);
    if (!dest || !dest.verified) {
      blocked.push({ doctorId: p.doctorId, reason: dest ? 'account not verified' : 'no payout account', amountBdt });
      continue;
    }
    total += p.amountPoisha;
    rows.push({
      doctorId: p.doctorId,
      doctorName: dest.doctorName,
      method: dest.method,
      accountName: dest.accountName,
      bankName: dest.bankName ?? '',
      branchName: dest.branchName ?? '',
      routingNumber: dest.routingNumber ?? '',
      accountNumber: dest.accountNumber,
      amountBdt,
      earningCount: p.earningIds.length,
      reference: `PD-${args.periodLabel}-${p.doctorId.slice(-6)}`,
    });
  }
  return {
    rows,
    blocked,
    carriedForward: args.plan.carriedForward.map((c) => ({ doctorId: c.doctorId, amountBdt: poishaToBdt(c.amountPoisha) })),
    totalBdt: poishaToBdt(total),
  };
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function payoutSheetToCsv(sheet: PayoutSheet): string {
  const lines = [HEADERS.join(',')];
  for (const r of sheet.rows) {
    lines.push(
      [r.reference, r.doctorId, r.doctorName, r.method, r.accountName, r.bankName, r.branchName, r.routingNumber, r.accountNumber, r.amountBdt, r.earningCount]
        .map(csvCell)
        .join(','),
    );
  }
  lines.push(['', '', '', '', '', '', '', '', 'TOTAL', sheet.totalBdt, ''].map(csvCell).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
