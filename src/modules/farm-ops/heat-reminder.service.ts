import { getPrisma } from '../../shared/database/prisma.js';
import { createNotificationForUser } from '../../legacy/web/lib/notifications/notification-service.js';
import { heatCycleUsable, type HeatCycleSetting } from './heat-cycle.rules.js';

const dateOnly = (d: Date): Date => new Date(`${d.toISOString().slice(0, 10)}T00:00:00.000Z`);
const addDays = (d: Date, days: number): Date => new Date(d.getTime() + days * 86_400_000);

export function nextHeatDate(heatDate: Date, cycleLengthDays: number | null): Date | null {
  if (!cycleLengthDays || !Number.isInteger(cycleLengthDays) || cycleLengthDays <= 0) return null;
  return addDays(dateOnly(heatDate), cycleLengthDays);
}

const parseSettings = (value: unknown): HeatCycleSetting[] => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const settings = (value as { settings?: unknown }).settings;
  return Array.isArray(settings) ? settings as HeatCycleSetting[] : [];
};

export async function syncNextHeatReminder(params: { animalId: string; customerUserId: string; heatDate: Date }) {
  const prisma = getPrisma();
  const animal = await prisma.animal.findUnique({
    where: { id: params.animalId },
    select: { species: { select: { code: true } }, breed: { select: { code: true } } },
  });
  if (!animal) return { created: 0 };
  const row = await prisma.setting.findUnique({ where: { key: 'farm_ops.heat_cycle_settings' }, select: { valueJson: true } });
  const settings = parseSettings(row?.valueJson);
  const setting = settings.find((item) => item.speciesCode === animal.species.code && item.breedFamilyCode === animal.breed?.code)
    ?? settings.find((item) => item.speciesCode === animal.species.code && item.breedFamilyCode === null);
  if (!heatCycleUsable(setting)) return { created: 0 };
  const scheduledFor = nextHeatDate(params.heatDate, setting.avgCycleLengthDays);
  if (!scheduledFor) return { created: 0 };
  const result = await prisma.heatReminder.createMany({
    skipDuplicates: true,
    data: [{ recipientUserId: params.customerUserId, animalId: params.animalId, kind: 'NEXT_HEAT', scheduledFor,
      dedupeKey: `next-heat:${params.animalId}:${scheduledFor.toISOString().slice(0, 10)}` }],
  });
  return { created: result.count };
}

export async function syncHeatReminders(recordId: string) {
  const prisma = getPrisma();
  const record = await prisma.aiServiceRecord.findUnique({ where: { id: recordId }, select: { id: true, animalId: true, customerUserId: true, pregnancyCheckDate: true } });
  if (!record?.animalId || !record.pregnancyCheckDate) return { created: 0 };
  const scheduledFor = dateOnly(record.pregnancyCheckDate);
  const result = await prisma.heatReminder.createMany({ skipDuplicates: true, data: [{ aiServiceRecordId: record.id,
    recipientUserId: record.customerUserId, animalId: record.animalId, kind: 'PREGNANCY_CHECK', scheduledFor,
    dedupeKey: `pregnancy-check:${record.id}:${scheduledFor.toISOString().slice(0, 10)}` }] });
  return { created: result.count };
}

export async function dispatchDueHeatReminders(now = new Date()) {
  const prisma = getPrisma();
  const due = await prisma.heatReminder.findMany({ where: { status: 'PENDING', scheduledFor: { lte: dateOnly(now) } }, orderBy: { scheduledFor: 'asc' }, take: 200,
    include: { animal: { select: { name: true } } } });
  let sent = 0;
  for (const reminder of due) {
    const claim = await prisma.heatReminder.updateMany({ where: { id: reminder.id, status: 'PENDING' }, data: { status: 'SENT', sentAt: now, attempts: { increment: 1 } } });
    if (!claim.count) continue;
    await createNotificationForUser({ userId: reminder.recipientUserId,
      title: reminder.kind === 'NEXT_HEAT' ? 'সম্ভাব্য পরের হিট মনে করিয়ে দিচ্ছি' : 'গর্ভধারণ পরীক্ষা মনে করিয়ে দিচ্ছি',
      body: reminder.kind === 'NEXT_HEAT' ? `${reminder.animal.name ?? 'প্রাণী'}-এর সম্ভাব্য পরের হিটের তথ্য দেখুন।` : `${reminder.animal.name ?? 'প্রাণী'}-এর গর্ভধারণ পরীক্ষার ফল লিখতে পারেন। এটি ঐচ্ছিক।`,
      metadataJson: { event: reminder.kind === 'NEXT_HEAT' ? 'NEXT_HEAT_DUE' : 'PREGNANCY_CHECK_DUE', animalId: reminder.animalId, recordId: reminder.aiServiceRecordId, optional: true } });
    sent++;
  }
  return { sent, skipped: due.length - sent };
}

let timer: NodeJS.Timeout | null = null;
export function startHeatSweeper(intervalMs = 5 * 60_000, onError: (e: unknown) => void = console.error): () => void {
  if (timer) return () => undefined;
  let running = false;
  timer = setInterval(() => { if (!running) { running = true; dispatchDueHeatReminders().catch(onError).finally(() => { running = false; }); } }, intervalMs);
  timer.unref?.();
  return () => { if (timer) clearInterval(timer); timer = null; };
}
