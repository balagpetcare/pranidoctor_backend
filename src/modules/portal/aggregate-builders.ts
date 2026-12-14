/**
 * Builds the aggregate tables the portal reads. Rebuilt per month/week from source records so a rerun is idempotent.
 * Only SUBMITTED prescriptions count (superseded versions do not). Semen figures separate APPROVED-batch
 * services (official) from PENDING-batch services (kept for admin follow-up, never shown to companies).
 */
import { getPrisma } from '../../shared/database/prisma.js';

const TZ = 'Asia/Dhaka';

export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1, -6)), end: new Date(Date.UTC(y, m, 1, -6)) };
}

/** YYYY-MM-DD of an instant in Dhaka time. */
export function localDate(d: Date): string {
  return new Date(d.getTime() + 6 * 3600 * 1000).toISOString().slice(0, 10);
}

export function currentMonth(now: Date = new Date()): string {
  const d = new Date(now.getTime() + 6 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}


export async function rebuildMedicineUsage(month: string): Promise<number> {
  const { start, end } = monthRange(month);
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`DELETE FROM "AggMedicineUsage" WHERE "periodMonth" = ${month}`;
    return tx.$executeRaw`
      INSERT INTO "AggMedicineUsage" ("id","periodMonth","upazilaKey","speciesGroup","brandId","isCatalog","prescriptionCount","updatedAt")
      SELECT gen_random_uuid()::text, ${month}, COALESCE(up."id",'UNKNOWN'),
             lower(COALESCE(NULLIF(trim(p."data"->'patient'->>'species'),''),'other')),
             COALESCE(m->>'catalogMedicineId','FREE_TEXT'),
             (m->>'catalogMedicineId') IS NOT NULL,
             count(DISTINCT p."id")::int, now()
      FROM "TelemedPrescription" p
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(p."data"->'medicines') = 'array' THEN p."data"->'medicines' ELSE '[]'::jsonb END) m
      LEFT JOIN "CustomerProfile" cp ON cp."userId" = p."patientUserId"
      LEFT JOIN "Village" v ON v."id" = cp."primaryVillageId"
      LEFT JOIN "Union" un ON un."id" = v."unionId"
      LEFT JOIN "Upazila" up ON up."id" = un."upazilaId"
      WHERE p."status" = 'SUBMITTED' AND p."submittedAt" >= ${start} AND p."submittedAt" < ${end}
      GROUP BY 3,4,5,6`;
  });
}

export async function rebuildSemenUsage(month: string): Promise<number> {
  const { start, end } = monthRange(month);
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`DELETE FROM "AggSemenUsage" WHERE "periodMonth" = ${month}`;
    return tx.$executeRaw`
      INSERT INTO "AggSemenUsage" ("id","periodMonth","upazilaKey","breedKey","providerId","bullId",
        "verifiedServiceCount","pendingServiceCount","confirmedPregnancyCount","notPregnantCount","unknownResultCount","updatedAt")
      SELECT gen_random_uuid()::text, ${month}, COALESCE(up."id",'UNKNOWN'),
             lower(COALESCE(NULLIF(trim(r."breedOrSemenType"),''),'unknown')),
             r."semenProviderId", COALESCE(b."bullId",'UNKNOWN'),
             count(*) FILTER (WHERE b."status" = 'APPROVED')::int,
             count(*) FILTER (WHERE b."status" = 'PENDING_VERIFICATION')::int,
             count(*) FILTER (WHERE b."status" = 'APPROVED' AND pc."result" = 'CONFIRMED')::int,
             count(*) FILTER (WHERE b."status" = 'APPROVED' AND pc."result" = 'NOT_PREGNANT')::int,
             count(*) FILTER (WHERE b."status" = 'APPROVED' AND (pc."result" = 'UNKNOWN' OR pc."result" IS NULL))::int,
             now()
      FROM "AiServiceRecord" r
      JOIN "SemenBatch" b ON b."id" = r."semenBatchId"
      LEFT JOIN LATERAL (
        SELECT c."result" FROM "AiPregnancyCheck" c WHERE c."aiServiceRecordId" = r."id" ORDER BY c."checkedOn" DESC, c."createdAt" DESC LIMIT 1
      ) pc ON true
      LEFT JOIN "CustomerProfile" cp ON cp."userId" = r."customerUserId"
      LEFT JOIN "Village" v ON v."id" = cp."primaryVillageId"
      LEFT JOIN "Union" un ON un."id" = v."unionId"
      LEFT JOIN "Upazila" up ON up."id" = un."upazilaId"
      WHERE r."semenProviderId" IS NOT NULL AND r."serviceDate" >= ${start} AND r."serviceDate" < ${end}
      GROUP BY 3,4,5,6`;
  });
}

/** Monday 00:00 (Dhaka) on or before `d`. */
export function weekFloor(d: Date): Date {
  const local = new Date(d.getTime() + 6 * 3600 * 1000);
  const dow = (local.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - dow, -6));
}

export function weekCeil(d: Date): Date {
  const f = weekFloor(d);
  return f.getTime() === d.getTime() ? f : new Date(f.getTime() + 7 * 86_400_000);
}

/** Weekly disease counts for every week that starts inside the month. */
export async function rebuildDiseaseDx(month: string): Promise<number> {
  const range = monthRange(month);
  const start = weekFloor(range.start);
  const end = weekCeil(range.end);
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`DELETE FROM "AggDiseaseDx" WHERE "weekStart" >= ${localDate(start)} AND "weekStart" < ${localDate(end)}`;
    return tx.$executeRaw`
      INSERT INTO "AggDiseaseDx" ("id","weekStart","upazilaKey","speciesGroup","diseaseCode","certainty","isCatalog","caseCount","updatedAt")
      SELECT gen_random_uuid()::text,
             to_char(date_trunc('week', p."submittedAt" AT TIME ZONE ${TZ}), 'YYYY-MM-DD'),
             COALESCE(up."id",'UNKNOWN'),
             lower(COALESCE(NULLIF(trim(p."data"->'patient'->>'species'),''),'other')),
             COALESCE(d.code,'FREE_TEXT'), d.certainty, d.code IS NOT NULL, count(DISTINCT p."id")::int, now()
      FROM "TelemedPrescription" p
      CROSS JOIN LATERAL (
        SELECT i->>'diseaseCode' AS code, i->>'certainty' AS certainty
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p."data"->'diagnosis'->'items') = 'array' THEN p."data"->'diagnosis'->'items' ELSE '[]'::jsonb END) i
        UNION ALL
        SELECT NULL, 'CONFIRMED' FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p."data"->'diagnosis'->'confirmed') = 'array' THEN p."data"->'diagnosis'->'confirmed' ELSE '[]'::jsonb END) x
          WHERE jsonb_typeof(p."data"->'diagnosis'->'items') IS DISTINCT FROM 'array'
        UNION ALL
        SELECT NULL, 'TENTATIVE' FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p."data"->'diagnosis'->'tentative') = 'array' THEN p."data"->'diagnosis'->'tentative' ELSE '[]'::jsonb END) x
          WHERE jsonb_typeof(p."data"->'diagnosis'->'items') IS DISTINCT FROM 'array'
      ) d
      LEFT JOIN "CustomerProfile" cp ON cp."userId" = p."patientUserId"
      LEFT JOIN "Village" v ON v."id" = cp."primaryVillageId"
      LEFT JOIN "Union" un ON un."id" = v."unionId"
      LEFT JOIN "Upazila" up ON up."id" = un."upazilaId"
      WHERE p."status" = 'SUBMITTED' AND p."submittedAt" >= ${start} AND p."submittedAt" < ${end}
      GROUP BY 2,3,4,5,6,7`;
  });
}

export async function rebuildAllAggregates(month?: string): Promise<{ month: string; medicineRows: number; semenRows: number; diseaseRows: number }> {
  const m = month ?? currentMonth();
  const medicineRows = await rebuildMedicineUsage(m);
  const semenRows = await rebuildSemenUsage(m);
  const diseaseRows = await rebuildDiseaseDx(m);
  return { month: m, medicineRows, semenRows, diseaseRows };
}
