import { getPrisma } from '../../shared/database/prisma.js';

import { buildDraft } from './batch.service.js';
import { draftDueAt, nextPayoutPeriod } from './payout.rules.js';
import { getSettings } from './settings.service.js';

/**
 * Prepares next month's draft batch the day before the first Tuesday. It never approves or sends:
 * a person approves, which keeps one person from both preparing and releasing money.
 */
export async function runPayoutSweep(now: Date = new Date()): Promise<'off' | 'stopped' | 'waiting' | 'exists' | 'drafted'> {
  const settings = await getSettings();
  if (!settings.autoEnabled) return 'off';
  if (settings.emergencyStop) return 'stopped';
  const next = nextPayoutPeriod(now, settings.hourOfDay, new Set(settings.holidays));
  if (now.getTime() < draftDueAt(next.scheduledFor).getTime()) return 'waiting';
  const existing = await getPrisma().payoutBatch.findUnique({ where: { periodKey: next.periodKey }, select: { id: true } });
  if (existing) return 'exists';
  const res = await buildDraft({ actor: null, now, periodKey: next.periodKey });
  return res.ok ? 'drafted' : 'waiting';
}

let timer: NodeJS.Timeout | null = null;

export function startPayoutSweeper(intervalMs = 15 * 60_000, onError: (error: unknown) => void = console.error): void {
  if (timer) return;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runPayoutSweep()
      .catch(onError)
      .finally(() => {
        running = false;
      });
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick();
}
