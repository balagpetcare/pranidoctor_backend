/** One request for the farm home: every section's numbers, already summed on the server.
 * The app never adds figures itself, so this route is the only place totals are produced. */
import { getPrisma } from '../../shared/database/prisma.js';
import { listFarmsForCustomer } from '../../legacy/web/lib/mobile-farms/farm-service.js';
import { todayKey } from '../vaccination/flock-age.rules.js';
import { ok } from '../service-flow/result.js';
import { farmCareSchedule } from './care-schedule.service.js';
import { farmDashboard } from './dashboard.service.js';
import { farmAlerts } from './day-close.service.js';
import { listMemberFarms } from './farm-ops.service.js';

const MAX_SECTIONS = 20;
const MILK_DAYS = 7;
/** `farmCareSchedule` returns 20 animals per page; a herd bigger than this stops paging. */
const CARE_PAGES = 20;

type SectionRow = {
  farmId: string;
  name: string;
  type: string;
  subType: string | null;
  labelBn: string;
  labelEn: string;
  role: string;
  animals: number;
  milkTodayL: number;
  openTasks: number;
  overdueTasks: number;
  members: number;
  sheds: number;
  pendingRequests: number;
  /** null = this role may not see money; never shown as zero. */
  monthNetTk: number | null;
  care: { late: number; due: number; soon: number };
  /** Active flocks (poultry / ducks): each is one group of the section, e.g. a layer flock and a broiler flock. */
  flocks: Array<{ id: string; name: string; groupNameBn: string; groupCode: string; quantity: number }>;
};

const dayKeys = (now: Date): string[] => {
  const today = todayKey(now);
  const base = new Date(`${today}T00:00:00.000Z`);
  return Array.from({ length: MILK_DAYS }, (_, i) => {
    const d = new Date(base);
    d.setUTCDate(d.getUTCDate() - (MILK_DAYS - 1 - i));
    return d.toISOString().slice(0, 10);
  });
};

/** Per-day milk for every section in one query; days with no entry come back as zero. */
async function milkSeries(farmIds: string[], now: Date) {
  const keys = dayKeys(now);
  if (!farmIds.length) return keys.map((key) => ({ key, value: 0 }));
  const rows = await getPrisma().farmDailyLog.groupBy({
    by: ['loggedOn'],
    where: {
      farmId: { in: farmIds },
      kind: 'MILK',
      deletedAt: null,
      loggedOn: { gte: new Date(`${keys[0]}T00:00:00.000Z`), lte: new Date(`${keys[keys.length - 1]}T00:00:00.000Z`) },
    },
    _sum: { quantity: true },
  });
  const byKey = new Map<string, number>();
  for (const r of rows) {
    const key = r.loggedOn.toISOString().slice(0, 10);
    byKey.set(key, (byKey.get(key) ?? 0) + Number(r._sum.quantity ?? 0));
  }
  return keys.map((key) => ({ key, value: byKey.get(key) ?? 0 }));
}

const looksLate = (state: string) => state === 'LATE' || state === 'OVERDUE' || state === 'MISSED';

async function careCounts(customerId: string, farmId: string) {
  let late = 0;
  let due = 0;
  let soon = 0;
  // The care schedule pages 20 animals at a time, so a single page would
  // report a herd's worth of tasks as if it were the whole count.
  let cursor: string | undefined;
  for (let page = 0; page < CARE_PAGES; page++) {
    const res = await farmCareSchedule(customerId, farmId, cursor);
    if (!res.ok) break;
    for (const task of res.data.tasks) {
      if (looksLate(task.state)) late++;
      else if (task.state === 'DUE' || task.state === 'TODAY') due++;
      else soon++;
    }
    cursor = res.data.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return { late, due, soon };
}

export async function farmSiteOverview(customerId: string, now: Date = new Date()) {
  const owned = await listFarmsForCustomer(customerId);
  const memberFarms = owned.length ? [] : await listMemberFarms(customerId);

  const candidates: Array<{ farmId: string; name: string; type: string; subType: string | null; labelBn: string; labelEn: string }> =
    owned.length
      ? owned.map((f) => ({
          farmId: f.id,
          name: f.name,
          type: f.type,
          subType: f.subType,
          labelBn: f.subKind?.labelBn ?? f.kind.labelBn,
          labelEn: f.subKind?.labelEn ?? f.kind.labelEn,
        }))
      : memberFarms.map((f) => ({
          farmId: f.farmId,
          name: f.farmName,
          type: 'OTHER',
          subType: null,
          labelBn: f.farmName,
          labelEn: f.farmName,
        }));

  const sections: SectionRow[] = [];
  for (const c of candidates.slice(0, MAX_SECTIONS)) {
    const dash = await farmDashboard(customerId, c.farmId, now);
    if (!dash.ok) continue;
    sections.push({
      ...c,
      role: dash.data.role,
      animals: dash.data.animals,
      milkTodayL: dash.data.milkTodayL,
      openTasks: dash.data.openTasks,
      overdueTasks: dash.data.overdueTasks,
      members: dash.data.members,
      sheds: dash.data.sheds,
      pendingRequests: dash.data.pendingRequests,
      monthNetTk: dash.data.monthNetTk,
      care: await careCounts(customerId, c.farmId),
      flocks: (
        await getPrisma().flock.findMany({
          where: { customerId, farmId: c.farmId, status: 'ACTIVE', deletedAt: null },
          select: { id: true, name: true, quantity: true, group: { select: { code: true, nameBn: true } } },
          orderBy: { createdAt: 'asc' },
        })
      ).map((f) => ({ id: f.id, name: f.name, groupNameBn: f.group.nameBn, groupCode: f.group.code, quantity: f.quantity })),
    });
  }

  const ids = sections.map((s) => s.farmId);
  const alerts: Array<{ code: string; severity: string; textBn: string; target: string; farmId: string }> = [];
  for (const farmId of ids) {
    const res = await farmAlerts(customerId, farmId, now);
    if (!res.ok) continue;
    for (const a of res.data.alerts) alerts.push({ ...a, farmId });
  }

  const totals = sections.reduce<Record<'animals' | 'milkTodayL' | 'openTasks' | 'overdueTasks' | 'members' | 'sheds' | 'pendingRequests', number> & { monthNetTk: number | null }>(
    (acc, s) => ({
      animals: acc.animals + s.animals,
      milkTodayL: acc.milkTodayL + s.milkTodayL,
      openTasks: acc.openTasks + s.openTasks,
      overdueTasks: acc.overdueTasks + s.overdueTasks,
      members: acc.members + s.members,
      sheds: acc.sheds + s.sheds,
      pendingRequests: acc.pendingRequests + s.pendingRequests,
      monthNetTk: s.monthNetTk === null ? acc.monthNetTk : (acc.monthNetTk ?? 0) + s.monthNetTk,
    }),
    { animals: 0, milkTodayL: 0, openTasks: 0, overdueTasks: 0, members: 0, sheds: 0, pendingRequests: 0, monthNetTk: null },
  );

  return ok({
    role: sections[0]?.role ?? 'WORKER',
    farmName: sections[0]?.name ?? '',
    sections,
    totals,
    milkSeries: await milkSeries(ids, now),
    care: sections.reduce((acc, s) => ({ late: acc.late + s.care.late, due: acc.due + s.care.due, soon: acc.soon + s.care.soon }), { late: 0, due: 0, soon: 0 }),
    alerts,
  });
}
