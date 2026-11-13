import { aiPerServiceFeeFor, type AiFeeSettings } from './partner-fee-policy.js';

export type JobStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REJECTED';

export type JobAction = 'accept' | 'reject' | 'start' | 'complete';

/** Statuses a job may be in for each action. Returns the resulting status. */
const TRANSITIONS: Record<JobAction, { from: JobStatus[]; to: JobStatus }> = {
  accept: { from: ['ASSIGNED'], to: 'ACCEPTED' },
  reject: { from: ['ASSIGNED', 'ACCEPTED'], to: 'REJECTED' },
  start: { from: ['ACCEPTED'], to: 'IN_PROGRESS' },
  complete: { from: ['ACCEPTED', 'IN_PROGRESS'], to: 'COMPLETED' },
};

export const transitionFor = (action: JobAction, status: JobStatus): JobStatus | null =>
  TRANSITIONS[action].from.includes(status) ? TRANSITIONS[action].to : null;

export const allowedFrom = (action: JobAction): JobStatus[] => [...TRANSITIONS[action].from];

export type JobTab = 'new' | 'active' | 'done';

export const statusesForTab = (tab: JobTab): JobStatus[] =>
  tab === 'new' ? ['ASSIGNED'] : tab === 'active' ? ['ACCEPTED', 'IN_PROGRESS'] : ['COMPLETED', 'REJECTED', 'CANCELLED'];

/** Customer phone is shared only once the partner has taken the job. */
export const customerContactVisible = (status: JobStatus): boolean =>
  status === 'ACCEPTED' || status === 'IN_PROGRESS' || status === 'COMPLETED';

export type EarningsInput = {
  isAiService: boolean;
  serviceFee: number;
  travelCost: number;
  medicineCost: number;
  discount: number;
  /** Platform commission as a 0–1 fraction (non-AI services). */
  commissionRate: number;
  ai: AiFeeSettings;
};

export type Earnings = {
  subtotal: number;
  totalCollected: number;
  platformCommission: number;
  providerPayout: number;
};

const money = (n: number) => Math.round(n * 100) / 100;

export function computeEarnings(i: EarningsInput): Earnings {
  const subtotal = i.serviceFee + i.travelCost + i.medicineCost;
  const totalCollected = Math.max(0, money(subtotal - i.discount));
  const rawCommission = i.isAiService
    ? aiPerServiceFeeFor(i.ai, i.serviceFee)
    : Math.round(i.serviceFee * Math.min(1, Math.max(0, i.commissionRate)));
  const platformCommission = money(Math.min(rawCommission, totalCollected));
  return {
    subtotal: money(subtotal),
    totalCollected,
    platformCommission,
    providerPayout: money(totalCollected - platformCommission),
  };
}

export type CompleteInput = {
  serviceFee: number;
  travelCost: number;
  medicineCost: number;
  discount: number;
};

export function checkCompleteInput(i: CompleteInput): string | null {
  for (const v of [i.serviceFee, i.travelCost, i.medicineCost, i.discount]) {
    if (!Number.isFinite(v) || v < 0 || v > 1_000_000) return 'টাকার অঙ্ক সঠিক নয়।';
  }
  if (i.serviceFee <= 0) return 'সেবার ফি দিন।';
  if (i.discount > i.serviceFee + i.travelCost + i.medicineCost) return 'ছাড় মোট খরচের বেশি হতে পারে না।';
  return null;
}

export type RxItemInput = {
  medicineName: string;
  dosage?: string | undefined;
  duration?: string | undefined;
  instruction?: string | undefined;
};

export function checkPrescription(items: RxItemInput[], instructions?: string): string | null {
  if (items.length === 0 && !(instructions && instructions.trim())) return 'কমপক্ষে একটি ওষুধ বা নির্দেশনা দিন।';
  if (items.length > 20) return 'একটি প্রেসক্রিপশনে সর্বোচ্চ ২০টি ওষুধ দেওয়া যায়।';
  if (items.some((m) => m.medicineName.trim().length < 2)) return 'ওষুধের নাম লিখুন।';
  return null;
}
