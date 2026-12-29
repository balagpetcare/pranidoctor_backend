import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import { audit, dec, num, type Actor } from './payout.shared.js';

export type PayoutSettings = {
  autoEnabled: boolean;
  minPayoutBdt: number;
  waitHours: number;
  accountWaitHours: number;
  hourOfDay: number;
  emergencyStop: boolean;
  /** Bank holidays as `yyyy-mm-dd`. The payout moves to the next working day. */
  holidays: string[];
};

const HOLIDAY_KEY = 'PARTNER_PAYOUT_HOLIDAYS';

export async function getSettings(): Promise<PayoutSettings> {
  const prisma = getPrisma();
  const [row, hol] = await Promise.all([
    prisma.payoutSetting.upsert({ where: { id: 'default' }, update: {}, create: { id: 'default' } }),
    prisma.setting.findUnique({ where: { key: HOLIDAY_KEY }, select: { valueJson: true } }),
  ]);
  const holidays = Array.isArray(hol?.valueJson) ? (hol.valueJson as unknown[]).filter((v): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) : [];
  return {
    autoEnabled: row.autoEnabled,
    minPayoutBdt: num(row.minPayoutBdt),
    waitHours: row.waitHours,
    accountWaitHours: row.accountWaitHours,
    hourOfDay: row.hourOfDay,
    emergencyStop: row.emergencyStop,
    holidays,
  };
}

export function checkSettings(s: PayoutSettings): string | null {
  if (s.minPayoutBdt < 0 || s.minPayoutBdt > 100000) return 'ন্যূনতম পেআউট সঠিক নয়।';
  if (!Number.isInteger(s.waitHours) || s.waitHours < 0 || s.waitHours > 720) return 'অপেক্ষার সময় সঠিক নয়।';
  if (!Number.isInteger(s.accountWaitHours) || s.accountWaitHours < 0 || s.accountWaitHours > 720) return 'অ্যাকাউন্টের অপেক্ষার সময় সঠিক নয়।';
  if (!Number.isInteger(s.hourOfDay) || s.hourOfDay < 6 || s.hourOfDay > 20) return 'সময় সকাল ৬টা থেকে রাত ৮টার মধ্যে হতে হবে।';
  if (s.holidays.length > 80 || s.holidays.some((h) => !/^\d{4}-\d{2}-\d{2}$/.test(h))) return 'ছুটির তালিকা সঠিক নয়।';
  return null;
}

export async function saveSettings(actor: Actor, next: PayoutSettings): Promise<FlowResult<PayoutSettings>> {
  const problem = checkSettings(next);
  if (problem) return fail(422, 'VALIDATION_ERROR', problem);
  const prisma = getPrisma();
  const before = await getSettings();
  await prisma.$transaction(async (tx) => {
    await tx.payoutSetting.update({
      where: { id: 'default' },
      data: {
        autoEnabled: next.autoEnabled,
        minPayoutBdt: dec(next.minPayoutBdt),
        waitHours: next.waitHours,
        accountWaitHours: next.accountWaitHours,
        hourOfDay: next.hourOfDay,
        emergencyStop: next.emergencyStop,
        updatedByAdminId: actor.id,
      },
    });
    await tx.setting.upsert({ where: { key: HOLIDAY_KEY }, update: { valueJson: next.holidays }, create: { key: HOLIDAY_KEY, valueJson: next.holidays } });
    await audit(tx, actor, 'payout.settings.save', { type: 'PayoutSetting', id: 'default' }, before, next);
  });
  return ok(next);
}
