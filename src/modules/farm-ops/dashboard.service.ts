/** Numbers for the home screen: farm summary + today's milk + pending approvals + month profit (if allowed). */
import { ok } from '../service-flow/result.js';
import { todayKey } from '../vaccination/flock-age.rules.js';
import { countPendingRequests } from './change-request.service.js';
import { milkLitersBetween } from './daily-log.service.js';
import { farmSummary } from './farm-ops.service.js';
import { monthNetFor } from './ledger.service.js';

export async function farmDashboard(customerId: string, farmId: string, now: Date = new Date()) {
  const base = await farmSummary(customerId, farmId, now);
  if (!base.ok) return base;
  const today = todayKey(now);
  const [milkToday, pending, monthNet] = await Promise.all([
    milkLitersBetween(farmId, today, today),
    base.data.role === 'OWNER' ? countPendingRequests(farmId) : Promise.resolve(0),
    monthNetFor(customerId, farmId, now),
  ]);
  return ok({ ...base.data, milkTodayL: milkToday, pendingRequests: pending, monthNetTk: monthNet });
}
