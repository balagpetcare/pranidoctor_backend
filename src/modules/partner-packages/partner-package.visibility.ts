/**
 * Who is taken off the customer lists for an unpaid package or bill. One SQL condition, used by every list.
 *
 * It removes providers from lists and new-request alerts only. A direct profile link keeps working, so a customer in
 * the middle of a treatment does not lose their doctor. While the admin has not started a rule the condition is
 * empty, and the package tables are not read at all.
 */
import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { doctorRuleActive, type PartnerPackageSettings } from './partner-package.rules.js';
import { getPackageSettings } from './partner-package.settings.js';

const NOW = Prisma.raw(`(now() AT TIME ZONE 'UTC')`);

/** True for a profile row `d` that must not be listed; null when no rule is running for this kind. */
export function hiddenCondition(kind: string, settings: PartnerPackageSettings, now = new Date()): Prisma.Sql | null {
  if (kind === 'DOCTOR' && doctorRuleActive(settings, now)) {
    return Prisma.sql`NOT EXISTS (
      SELECT 1 FROM "PartnerSubscription" ps
      WHERE ps.kind = 'DOCTOR' AND ps."providerId" = d.id
        AND (ps."freeUntil" > ${NOW} OR ps."visibleUntil" + make_interval(days => ${settings.doctorGraceDays}::int) > ${NOW}))`;
  }
  if (kind === 'AI_TECHNICIAN' && settings.technicianBillingFrom) {
    return Prisma.sql`(EXISTS (
      SELECT 1 FROM "PartnerInvoice" pi
      WHERE pi.kind = 'AI_TECHNICIAN' AND pi."providerId" = d.id AND pi.type = 'MONTHLY' AND pi."dueAt" <= ${NOW}
        AND (pi.status = 'DUE' OR (pi.status = 'SUBMITTED' AND pi."submittedAt" > pi."dueAt")))
      AND NOT EXISTS (
        SELECT 1 FROM "PartnerSubscription" ps
        WHERE ps.kind = 'AI_TECHNICIAN' AND ps."providerId" = d.id AND ps."freeUntil" > ${NOW}))`;
  }
  return null;
}

/** `AND …` fragment for a list query whose profile alias is `d`. */
export async function listingGate(kind: string): Promise<Prisma.Sql> {
  const hidden = hiddenCondition(kind, await getPackageSettings());
  return hidden ? Prisma.sql`AND NOT (${hidden})` : Prisma.empty;
}

const TABLE = { DOCTOR: Prisma.raw('"DoctorProfile"'), AI_TECHNICIAN: Prisma.raw('"AiTechnicianProfile"') };

async function idsWhere(kind: keyof typeof TABLE, hidden: Prisma.Sql | null): Promise<string[]> {
  if (!hidden) return [];
  const rows = await getPrisma().$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT d.id FROM ${TABLE[kind]} d WHERE d."providerStatus" = 'ACTIVE' AND ${hidden}`,
  );
  return rows.map((r) => r.id);
}

/** For lists built with Prisma filters: active profiles that must be left out. */
export async function hiddenProviderIds(kind: keyof typeof TABLE): Promise<string[]> {
  return idsWhere(kind, hiddenCondition(kind, await getPackageSettings()));
}

/** How many active doctors would leave the lists if the rule started today. */
export async function doctorsWithoutPackage(settings: PartnerPackageSettings): Promise<number> {
  return (await idsWhere('DOCTOR', hiddenCondition('DOCTOR', { ...settings, doctorRequiredFrom: '2000-01-01' }))).length;
}
