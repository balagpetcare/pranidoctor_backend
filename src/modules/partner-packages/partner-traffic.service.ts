/**
 * How many customers see a partner, open the profile and tap to book, and from which upazila.
 *
 * One row per customer, provider and Dhaka day. A partner only ever receives counts per area: no name, phone or id of
 * a customer leaves this file.
 */
import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { fail, type PackageResult } from './partner-package.payments.js';
import { dateKeyStart, DAY_MS, dhakaDateKey, dhakaMonthKey, isMonthKey, monthRange, shiftMonth, type PackageKind } from './partner-package.rules.js';

export const trafficEventsSchema = z
  .object({
    events: z
      .array(
        z
          .object({
            kind: z.enum(['DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER']),
            id: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/),
            type: z.enum(['SEEN', 'OPENED', 'CONTACTED']),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();
export type TrafficEvent = z.infer<typeof trafficEventsSchema>['events'][number];

type Counts = { kind: PackageKind; providerId: string; seen: number; opened: number; contacted: number };

/** Several events of one provider become one row. */
export function mergeEvents(events: TrafficEvent[]): Counts[] {
  const rows = new Map<string, Counts>();
  for (const e of events) {
    if (e.kind === 'HEALTH_WORKER') continue;
    const key = `${e.kind}:${e.id}`;
    const row = rows.get(key) ?? { kind: e.kind, providerId: e.id, seen: 0, opened: 0, contacted: 0 };
    if (e.type === 'SEEN') row.seen += 1;
    else if (e.type === 'OPENED') row.opened += 1;
    else row.contacted += 1;
    rows.set(key, row);
  }
  // Fixed order, so two requests writing the same rows cannot wait for each other.
  return [...rows.values()].sort((a, b) => `${a.kind}${a.providerId}`.localeCompare(`${b.kind}${b.providerId}`));
}

function areaOf(addressJson: unknown): { district: string | null; upazila: string | null } {
  const o = addressJson && typeof addressJson === 'object' && !Array.isArray(addressJson) ? (addressJson as Record<string, unknown>) : {};
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null);
  return { district: text(o.districtNameBn), upazila: text(o.upazilaNameBn) };
}

/** The area comes from the customer's saved address, never from the request. */
export async function recordTraffic(visitorUserId: string, events: TrafficEvent[], now = new Date()): Promise<number> {
  const merged = mergeEvents(events);
  if (!merged.length) return 0;
  const prisma = getPrisma();
  const ids = (kind: PackageKind) => merged.filter((m) => m.kind === kind).map((m) => m.providerId);
  const known = { userId: { not: visitorUserId }, providerStatus: 'ACTIVE' as const };
  const [doctors, technicians, customer] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { id: { in: ids('DOCTOR') }, ...known }, select: { id: true } }),
    prisma.aiTechnicianProfile.findMany({ where: { id: { in: ids('AI_TECHNICIAN') }, ...known }, select: { id: true } }),
    prisma.customerProfile.findUnique({ where: { userId: visitorUserId }, select: { addressJson: true } }),
  ]);
  const real = new Set([...doctors.map((d) => `DOCTOR:${d.id}`), ...technicians.map((t) => `AI_TECHNICIAN:${t.id}`)]);
  const rows = merged.filter((m) => real.has(`${m.kind}:${m.providerId}`));
  if (!rows.length) return 0;
  const area = areaOf(customer?.addressJson);
  const day = dhakaDateKey(now);
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "PartnerTrafficDay" (id, day, kind, "providerId", "visitorUserId", "districtBn", "upazilaBn", seen, opened, contacted, "updatedAt")
    VALUES ${Prisma.join(rows.map((r) => Prisma.sql`(${randomUUID()}, ${day}::date, ${r.kind}::"ProviderKind", ${r.providerId}, ${visitorUserId},
      ${area.district}, ${area.upazila}, ${r.seen}, ${r.opened}, ${r.contacted}, (now() AT TIME ZONE 'UTC'))`))}
    ON CONFLICT (kind, "providerId", day, "visitorUserId") DO UPDATE SET
      seen = "PartnerTrafficDay".seen + EXCLUDED.seen,
      opened = "PartnerTrafficDay".opened + EXCLUDED.opened,
      contacted = "PartnerTrafficDay".contacted + EXCLUDED.contacted,
      "districtBn" = COALESCE(EXCLUDED."districtBn", "PartnerTrafficDay"."districtBn"),
      "upazilaBn" = COALESCE(EXCLUDED."upazilaBn", "PartnerTrafficDay"."upazilaBn"),
      "updatedAt" = EXCLUDED."updatedAt"`);
  return rows.length;
}

type RequestRow = { at: Date; address: unknown };

/** Bookings that reached the partner. An unpaid or failed checkout is not a booking. */
async function requestsOf(kind: PackageKind, providerId: string, userId: string, range: { start: Date; end: Date }): Promise<RequestRow[]> {
  const between = (alias: string) =>
    Prisma.sql`${Prisma.raw(`${alias}."createdAt"`)} >= ${range.start} AND ${Prisma.raw(`${alias}."createdAt"`)} < ${range.end}`;
  const query =
    kind === 'DOCTOR'
      ? Prisma.sql`
        SELECT c."createdAt" AS at, p."addressJson" AS address
        FROM "TelemedConsultation" c LEFT JOIN "CustomerProfile" p ON p."userId" = c."patientUserId"
        WHERE c."doctorUserId" = ${userId} AND c.status::text NOT IN ('PENDING_PAYMENT', 'PAYMENT_FAILED') AND ${between('c')}
        UNION ALL
        SELECT s."createdAt", p."addressJson"
        FROM "ServiceRequest" s LEFT JOIN "CustomerProfile" p ON p.id = s."customerId"
        WHERE s."assignedDoctorId" = ${providerId} AND ${between('s')}`
      : Prisma.sql`
        SELECT a."createdAt" AS at, p."addressJson" AS address
        FROM "AiServiceRequest" a LEFT JOIN "CustomerProfile" p ON p."userId" = a."customerUserId"
        WHERE a."technicianProfileId" = ${providerId} AND ${between('a')}
        UNION ALL
        SELECT s."createdAt", p."addressJson"
        FROM "ServiceRequest" s LEFT JOIN "CustomerProfile" p ON p.id = s."customerId"
        WHERE s."assignedAiTechnicianId" = ${providerId} AND ${between('s')}
          AND NOT EXISTS (SELECT 1 FROM "AiServiceRequest" l WHERE l."linkedServiceRequestId" = s.id)`;
  return getPrisma().$queryRaw<RequestRow[]>(query);
}

export type TrafficTotals = { visitors: number; opened: number; contacted: number; requests: number; views: number };

async function totalsOf(kind: PackageKind, providerId: string, range: { start: Date; end: Date }, requests: number): Promise<TrafficTotals> {
  const rows = await getPrisma().$queryRaw<Array<Omit<TrafficTotals, 'requests'>>>(Prisma.sql`
    SELECT COUNT(DISTINCT "visitorUserId")::int AS visitors,
      (COUNT(DISTINCT "visitorUserId") FILTER (WHERE opened > 0))::int AS opened,
      (COUNT(DISTINCT "visitorUserId") FILTER (WHERE contacted > 0))::int AS contacted,
      COALESCE(SUM(seen), 0)::int AS views
    FROM "PartnerTrafficDay" WHERE ${dayRange(kind, providerId, range)}`);
  const r = rows[0];
  return { visitors: r?.visitors ?? 0, opened: r?.opened ?? 0, contacted: r?.contacted ?? 0, views: r?.views ?? 0, requests };
}

const dayRange = (kind: PackageKind, providerId: string, range: { start: Date; end: Date }) =>
  Prisma.sql`kind = ${kind}::"ProviderKind" AND "providerId" = ${providerId}
    AND day >= ${dhakaDateKey(range.start)}::date AND day < ${dhakaDateKey(range.end)}::date`;

const UNKNOWN_AREA = { district: null, upazila: null };

export async function getTrafficReport(
  userId: string,
  query: { month?: string | undefined; kind?: string | undefined },
  now = new Date(),
): Promise<PackageResult<object>> {
  const prisma = getPrisma();
  const [doctor, technician] = await Promise.all([
    prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
  ]);
  const profiles: Array<{ kind: PackageKind; id: string }> = [
    ...(doctor?.providerStatus === 'ACTIVE' ? [{ kind: 'DOCTOR' as const, id: doctor.id }] : []),
    ...(technician?.providerStatus === 'ACTIVE' ? [{ kind: 'AI_TECHNICIAN' as const, id: technician.id }] : []),
  ];
  const profile = profiles.find((p) => p.kind === query.kind) ?? profiles[0];
  if (!profile) return fail(409, 'NOT_APPROVED', 'অনুমোদন পাওয়ার পর এই পাতা চালু হবে।');

  const current = dhakaMonthKey(now);
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(current, -i));
  const month = isMonthKey(query.month) && months.includes(query.month) ? query.month : current;
  const range = monthRange(month);
  const before = monthRange(shiftMonth(month, -1));
  const { kind, id } = profile;

  const [requests, requestsBefore, daily, areas, lastWeek, sub] = await Promise.all([
    requestsOf(kind, id, userId, range),
    requestsOf(kind, id, userId, before),
    prisma.$queryRaw<Array<{ date: string; visitors: number; opened: number }>>(Prisma.sql`
      SELECT to_char(day, 'YYYY-MM-DD') AS date, COUNT(*)::int AS visitors, (COUNT(*) FILTER (WHERE opened > 0))::int AS opened
      FROM "PartnerTrafficDay" WHERE ${dayRange(kind, id, range)} GROUP BY day`),
    prisma.$queryRaw<Array<{ district: string | null; upazila: string | null; visitors: number; opened: number }>>(Prisma.sql`
      SELECT "districtBn" AS district, "upazilaBn" AS upazila, COUNT(DISTINCT "visitorUserId")::int AS visitors,
        (COUNT(DISTINCT "visitorUserId") FILTER (WHERE opened > 0))::int AS opened
      FROM "PartnerTrafficDay" WHERE ${dayRange(kind, id, range)} GROUP BY 1, 2`),
    requestsOf(kind, id, userId, { start: new Date(now.getTime() - 7 * DAY_MS), end: now }),
    prisma.partnerSubscription.findUnique({ where: { kind_providerId: { kind, providerId: id } }, include: { package: true } }),
  ]);
  const [totals, previous] = await Promise.all([totalsOf(kind, id, range, requests.length), totalsOf(kind, id, before, requestsBefore.length)]);

  const byDay = new Map(daily.map((d) => [d.date, d]));
  const requestsByDay = new Map<string, number>();
  type AreaRow = { district: string | null; upazila: string | null; visitors: number; opened: number; requests: number };
  const byArea = new Map<string, AreaRow>(areas.map((a) => [`${a.district}|${a.upazila}`, { ...a, requests: 0 }]));
  for (const r of requests) {
    const date = dhakaDateKey(r.at);
    requestsByDay.set(date, (requestsByDay.get(date) ?? 0) + 1);
    const area = r.address ? areaOf(r.address) : UNKNOWN_AREA;
    const key = `${area.district}|${area.upazila}`;
    const row = byArea.get(key) ?? { ...area, visitors: 0, opened: 0, requests: 0 };
    row.requests += 1;
    byArea.set(key, row);
  }
  const days: Array<{ date: string; visitors: number; opened: number; requests: number }> = [];
  for (let at = range.start.getTime(); at < Math.min(range.end.getTime(), now.getTime()); at += DAY_MS) {
    const date = dhakaDateKey(new Date(at));
    days.push({ date, visitors: byDay.get(date)?.visitors ?? 0, opened: byDay.get(date)?.opened ?? 0, requests: requestsByDay.get(date) ?? 0 });
  }
  const paid = sub?.visibleUntil != null && sub.visibleUntil > now ? sub.package : null;
  return {
    ok: true,
    data: {
      kind,
      kinds: profiles.map((p) => p.kind),
      month,
      months,
      totals,
      previous,
      daily: days,
      areas: [...byArea.values()].sort((a, b) => b.visitors - a.visitors || b.requests - a.requests).slice(0, 50),
      requestsLast7Days: lastWeek.length,
      expectedPerWeek: paid?.contactsMin ? { min: paid.contactsMin, max: paid.contactsMax } : null,
    },
  };
}

/** Rows older than the 13 months the report can show are of no use to anyone. */
export async function deleteOldTraffic(now = new Date()): Promise<void> {
  const cutoff = dateKeyStart(`${shiftMonth(dhakaMonthKey(now), -13)}-01`);
  await getPrisma().$executeRaw`DELETE FROM "PartnerTrafficDay" WHERE day < ${dhakaDateKey(cutoff)}::date`;
}
