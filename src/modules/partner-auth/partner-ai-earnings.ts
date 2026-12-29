/**
 * AI-service money, counted from the AI module's own rows.
 *
 * An AI completion writes `AiServiceRequest` (COMPLETED, `finalFee`, `paymentStatus`) and an `AiServiceRecord`. It
 * does not write a `BillingRecord`, which requires a `serviceRequestId` and belongs to the legacy doctor flow — so
 * the technician dashboard, the earnings screen and the 60-service monthly-fee waiver, all of which read
 * `BillingRecord`, counted none of the technician's real work. Nothing here fabricates a `ServiceRequest`: the AI
 * rows are summed where they already are, and the two sources are joined by
 * `AiServiceRequest.linkedServiceRequestId`, which is excluded so a booking that does have a billing record is not
 * counted twice.
 *
 * Day and month boundaries are Asia/Dhaka (UTC+6), because a technician's "today" is a Dhaka day.
 */
import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { aiMonthlyFeeFor, aiPerServiceFeeFor, type AiFeeSettings } from './partner-fee-policy.js';

const DHAKA_OFFSET_MS = 6 * 3600_000;

export function dhakaDayStart(now = new Date()): Date {
  const local = new Date(now.getTime() + DHAKA_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - DHAKA_OFFSET_MS);
}

export function dhakaMonthStart(now = new Date()): Date {
  const local = new Date(now.getTime() + DHAKA_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - DHAKA_OFFSET_MS);
}

/** Paid on delivery: the technician is holding the money. Anything else is money owed to them. */
const PAID_STATUSES = ['CASH_PAID', 'MANUAL_PAID'] as const;

export type AiMoneyWindow = {
  completedCount: number;
  collectedBdt: number;
  dueBdt: number;
};

export type AiCompletionRow = {
  requestId: string;
  recordId: string | null;
  serviceDate: string | null;
  animalName: string | null;
  finalFeeBdt: number;
  paymentStatus: string;
  paid: boolean;
};

const num = (value: Prisma.Decimal | null): number => (value ? Number(value.toString()) : 0);

async function windowTotals(technicianProfileId: string, since: Date): Promise<AiMoneyWindow> {
  const rows = await getPrisma().aiServiceRequest.findMany({
    where: {
      technicianProfileId,
      status: 'COMPLETED',
      linkedServiceRequestId: null,
      aiServiceRecord: { is: { serviceDate: { gte: since } } },
    },
    select: { finalFee: true, paymentStatus: true },
    take: 5000,
  });
  let collectedBdt = 0;
  let dueBdt = 0;
  for (const row of rows) {
    const fee = num(row.finalFee);
    if (fee === 0) continue;
    if ((PAID_STATUSES as readonly string[]).includes(row.paymentStatus)) collectedBdt += fee;
    else dueBdt += fee;
  }
  return { completedCount: rows.length, collectedBdt, dueBdt };
}

export async function listAiCompletions(
  technicianProfileId: string,
  since: Date,
  take = 30,
): Promise<AiCompletionRow[]> {
  const rows = await getPrisma().aiServiceRequest.findMany({
    where: {
      technicianProfileId,
      status: 'COMPLETED',
      linkedServiceRequestId: null,
      aiServiceRecord: { is: { serviceDate: { gte: since } } },
    },
    orderBy: { updatedAt: 'desc' },
    take,
    select: {
      id: true,
      finalFee: true,
      paymentStatus: true,
      animal: { select: { name: true } },
      aiServiceRecord: { select: { id: true, serviceDate: true } },
    },
  });
  return rows.map((row) => ({
    requestId: row.id,
    recordId: row.aiServiceRecord?.id ?? null,
    serviceDate: row.aiServiceRecord?.serviceDate.toISOString() ?? null,
    animalName: row.animal?.name ?? null,
    finalFeeBdt: num(row.finalFee),
    paymentStatus: row.paymentStatus,
    paid: (PAID_STATUSES as readonly string[]).includes(row.paymentStatus),
  }));
}

export type AiEarnings = {
  perServiceFeeBdt: number;
  perServiceFeePercent: number | null;
  monthlyFeeBdt: number;
  monthlyFeeDueBdt: number;
  waiverTarget: number;
  waiverRemaining: number;
  waiverReached: boolean;
  today: AiMoneyWindow;
  week: AiMoneyWindow;
  month: AiMoneyWindow;
  /** The last seven Dhaka days, oldest first, so the screen can draw a bar per day without guessing any figure. */
  daily: Array<{ date: string; completedCount: number; collectedBdt: number }>;
  recent: AiCompletionRow[];
};

/** Dhaka `yyyy-mm-dd` for a day starting at `since`. */
function dhakaDate(since: Date): string {
  return new Date(since.getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * One technician's AI money for today and this month, plus what the platform charges for it.
 *
 * The per-service fee is quoted, not charged: nothing here bills anybody, because the MVP collects cash in the
 * field and the fee settlement is a back-office concern.
 */
export async function aiEarningsFor(
  technicianProfileId: string,
  settings: AiFeeSettings,
  now = new Date(),
): Promise<AiEarnings> {
  const todayStart = dhakaDayStart(now);
  const monthStart = dhakaMonthStart(now);
  const weekStart = new Date(todayStart.getTime() - 6 * 86_400_000);
  const [today, week, month, recent] = await Promise.all([
    windowTotals(technicianProfileId, todayStart),
    windowTotals(technicianProfileId, weekStart),
    windowTotals(technicianProfileId, monthStart),
    listAiCompletions(technicianProfileId, monthStart),
  ]);

  // The bars are the same seven days the week total covers, counted per day from the record's own service date.
  const weekRows = await getPrisma().aiServiceRequest.findMany({
    where: {
      technicianProfileId,
      status: 'COMPLETED',
      linkedServiceRequestId: null,
      aiServiceRecord: { is: { serviceDate: { gte: weekStart } } },
    },
    select: { finalFee: true, paymentStatus: true, aiServiceRecord: { select: { serviceDate: true } } },
    take: 5000,
  });
  const daily = Array.from({ length: 7 }, (_, index) => {
    const start = new Date(weekStart.getTime() + index * 86_400_000);
    return { date: dhakaDate(start), completedCount: 0, collectedBdt: 0 };
  });
  const byDate = new Map(daily.map((day) => [day.date, day]));
  for (const row of weekRows) {
    const at = row.aiServiceRecord?.serviceDate;
    if (!at) continue;
    const day = byDate.get(dhakaDate(dhakaDayStart(at)));
    if (!day) continue;
    day.completedCount += 1;
    if ((PAID_STATUSES as readonly string[]).includes(row.paymentStatus)) {
      day.collectedBdt += num(row.finalFee);
    }
  }

  const monthlyFeeDueBdt = aiMonthlyFeeFor('AI_TECHNICIAN', settings, month.completedCount);
  return {
    perServiceFeeBdt: aiPerServiceFeeFor(settings, 0),
    perServiceFeePercent: settings.perServiceFeePercent,
    monthlyFeeBdt: settings.monthlyFeeBdt,
    monthlyFeeDueBdt,
    waiverTarget: settings.monthlyFeeWaiverServices,
    waiverRemaining: Math.max(0, settings.monthlyFeeWaiverServices - month.completedCount),
    waiverReached: month.completedCount >= settings.monthlyFeeWaiverServices,
    today,
    week,
    month,
    daily,
    recent,
  };
}

/** Completed AI services this month — the number the monthly-fee waiver is measured against. */
export async function aiCompletedThisMonth(technicianProfileId: string, now = new Date()): Promise<number> {
  return getPrisma().aiServiceRequest.count({
    where: {
      technicianProfileId,
      status: 'COMPLETED',
      aiServiceRecord: { is: { serviceDate: { gte: dhakaMonthStart(now) } } },
    },
  });
}
