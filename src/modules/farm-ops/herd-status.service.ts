/** One line per active animal of a section: is its weight current, and what is known about pregnancy. */
import { createPrismaWeightStore, currentWeight } from '../animal-weight/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import { loadReproductiveStates } from './reproduction.service.js';
import { breedingDates } from './breeding-schedule.rules.js';
import { todayKey } from '../vaccination/flock-age.rules.js';
import { heatCycleUsable, type HeatCycleSetting } from './heat-cycle.rules.js';

const BATCH = 10;

export async function farmHerdStatus(customerId: string, farmId: string, now: Date = new Date()) {
  const access = await resolveAccess(customerId, farmId);
  if (!access || !can(access.role, 'VIEW_FARM')) return fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
  const animals = await getPrisma().animal.findMany({
    where: { farmId, status: 'ACTIVE', deletedAt: null },
    orderBy: { createdAt: 'asc' },
    take: 1000,
    select: {
      id: true, ownerId: true, name: true, tagNumber: true, sex: true, stage: true, dateOfBirth: true,
      breed: { select: { code: true } },
      species: { select: { code: true } },
      photos: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true, mediaAssetId: true } },
    },
  });
  const ownerId = animals[0]?.ownerId;
  const repro = ownerId ? await loadReproductiveStates(ownerId, animals.map((a) => a.id)) : new Map();
  // Next heat only from the vet-verified cycle length for that species/breed; never guessed.
  const heatRow = await getPrisma().setting.findUnique({ where: { key: 'farm_ops.heat_cycle_settings' }, select: { valueJson: true } });
  const heatSettings = ((heatRow?.valueJson as { settings?: HeatCycleSetting[] } | null)?.settings ?? []) as HeatCycleSetting[];
  const store = createPrismaWeightStore();
  const config = await store.getConfig();
  const rows = [];
  for (let i = 0; i < animals.length; i += BATCH) {
    rows.push(...(await Promise.all(animals.slice(i, i + BATCH).map(async (a) => {
      const w = currentWeight(await store.listConfirmed(a.id, 20), now, a.stage === 'FATTENING' ? 'FATTENING' : 'GENERAL', config);
      const state = repro.get(a.id);
      const photo = a.photos[0];
      const ageMonths = a.dateOfBirth
        ? Math.max(0, Math.floor((now.getTime() - a.dateOfBirth.getTime()) / (86400_000 * 30.4)))
        : null;
      const dates = a.sex === 'FEMALE'
        ? breedingDates({
            breedCode: a.breed?.code ?? null, ageMonths, pregnant: state?.pregnant ?? null,
            conceptionDate: state?.conceptionDate ?? null, lastInseminationDate: state?.lastInseminationDate ?? null,
            hasCalved: state?.calved ?? false,
          }, todayKey(now))
        : null;
      return {
        id: a.id, name: a.name, tagNumber: a.tagNumber, sex: a.sex, stage: a.stage,
        photoUrl: photo?.url ?? (photo?.mediaAssetId ? `/api/mobile/uploads/${photo.mediaAssetId}` : null),
        weightStatus: w.status,
        weightKg: w.status === 'MISSING' ? null : w.kg,
        weightAgeDays: w.status === 'MISSING' ? null : w.ageDays,
        pregnant: (state?.pregnant ?? null) as boolean | null,
        conceptionDate: (state?.conceptionDate ?? null) as string | null,
        /** Worked out here from the breed rules (DRAFT until a vet reviews them); null = unknown. */
        breeding: dates && (() => {
          const setting = heatSettings.find((s) => s.speciesCode === a.species.code && s.breedFamilyCode === (a.breed?.code ?? null))
            ?? heatSettings.find((s) => s.speciesCode === a.species.code && s.breedFamilyCode === null);
          const last = state?.lastHeatDate ?? null;
          const cycle = heatCycleUsable(setting) ? setting.avgCycleLengthDays : null;
          const next = last && cycle && state?.pregnant !== true
            ? new Date(new Date(`${last}T00:00:00.000Z`).getTime() + cycle * 86_400_000).toISOString().slice(0, 10) : null;
          return {
            ...dates,
            lastHeatDate: last,
            lastInseminationDate: state?.lastInseminationDate ?? null,
            nextHeatDate: next,
            daysToHeat: next ? Math.round((new Date(`${next}T00:00:00.000Z`).getTime() - new Date(`${todayKey(now)}T00:00:00.000Z`).getTime()) / 86_400_000) : null,
          };
        })(),
      };
    }))));
  }
  return ok({ role: access.role, animals: rows });
}
