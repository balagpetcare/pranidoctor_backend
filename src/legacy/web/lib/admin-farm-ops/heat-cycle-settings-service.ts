import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPrisma } from '../../../shared/database/prisma.js';
import { DEFAULT_HEAT_CYCLE_SETTING, validateHeatCycleSetting, type HeatCycleSetting } from '../../../modules/farm-ops/heat-cycle.rules.js';

export const HEAT_CYCLE_SETTING_KEY = 'farm_ops.heat_cycle_settings';
type Stored = { settings?: HeatCycleSetting[] };

function parse(value: unknown): HeatCycleSetting[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const settings = (value as Stored).settings;
  return Array.isArray(settings) ? settings.filter((x): x is HeatCycleSetting => !!x && typeof x === 'object') : [];
}

export async function getHeatCycleSettings() {
  const row = await getPrisma().setting.findUnique({ where: { key: HEAT_CYCLE_SETTING_KEY }, select: { valueJson: true, updatedAt: true } });
  const drafts = ['cow', 'buffalo', 'goat', 'sheep'].map((name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../modules/farm-ops/heat-detection/reference-data/${name}.json`, import.meta.url)), 'utf8')) as { speciesCode: string; draft: { avgCycleLengthDays: number | null; symptomChecklist: unknown[] | null } }).map(({ speciesCode, draft }) => ({ speciesCode, ...draft, isDraftSuggestion: true as const }));
  return { settings: parse(row?.valueJson), drafts, updatedAt: row?.updatedAt.toISOString() ?? null };
}

export async function saveHeatCycleSetting(input: Partial<HeatCycleSetting>) {
  const setting: HeatCycleSetting = {
    speciesCode: input.speciesCode?.trim() ?? '',
    breedFamilyCode: input.breedFamilyCode?.trim() || null,
    status: input.status ?? DEFAULT_HEAT_CYCLE_SETTING.status,
    avgCycleLengthDays: input.avgCycleLengthDays ?? null,
    symptomChecklist: input.symptomChecklist ?? null,
  };
  if (!setting.speciesCode) throw new Error('SPECIES_REQUIRED');
  const error = validateHeatCycleSetting(setting);
  if (error) throw new Error(error);
  const current = await getHeatCycleSettings();
  const key = `${setting.speciesCode}:${setting.breedFamilyCode ?? '*'}`;
  const settings = [...current.settings.filter((x) => `${x.speciesCode}:${x.breedFamilyCode ?? '*'}` !== key), setting];
  const row = await getPrisma().setting.upsert({ where: { key: HEAT_CYCLE_SETTING_KEY }, create: { key: HEAT_CYCLE_SETTING_KEY, valueJson: { settings } }, update: { valueJson: { settings } }, select: { updatedAt: true } });
  return { settings, updatedAt: row.updatedAt.toISOString() };
}
