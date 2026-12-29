export type HeatCycleStatus = 'PENDING_REVIEW' | 'VERIFIED';

export type HeatCycleSetting = {
  speciesCode: string;
  breedFamilyCode: string | null;
  status: HeatCycleStatus;
  avgCycleLengthDays: number | null;
  symptomChecklist: unknown[] | null;
};

export const DEFAULT_HEAT_CYCLE_SETTING: Omit<HeatCycleSetting, 'speciesCode' | 'breedFamilyCode'> = {
  status: 'PENDING_REVIEW',
  avgCycleLengthDays: null,
  symptomChecklist: null,
};

export function heatCycleUsable(setting: HeatCycleSetting | null | undefined): setting is HeatCycleSetting & {
  status: 'VERIFIED';
  avgCycleLengthDays: number;
  symptomChecklist: unknown[];
} {
  return setting?.status === 'VERIFIED' && typeof setting.avgCycleLengthDays === 'number' && Number.isInteger(setting.avgCycleLengthDays) && setting.avgCycleLengthDays > 0 &&
    Array.isArray(setting.symptomChecklist) && setting.symptomChecklist.length > 0;
}

export function validateHeatCycleSetting(input: Partial<HeatCycleSetting>): string | null {
  if (input.status !== 'PENDING_REVIEW' && input.status !== 'VERIFIED') return 'INVALID_STATUS';
  if (input.avgCycleLengthDays !== null && input.avgCycleLengthDays !== undefined &&
    (!Number.isInteger(input.avgCycleLengthDays) || input.avgCycleLengthDays <= 0)) return 'INVALID_CYCLE_LENGTH';
  if (input.symptomChecklist !== null && input.symptomChecklist !== undefined &&
    (!Array.isArray(input.symptomChecklist) || input.symptomChecklist.some((item) => item === null || typeof item !== 'object'))) return 'INVALID_CHECKLIST';
  if (input.status === 'VERIFIED' && (typeof input.avgCycleLengthDays !== 'number' || !Number.isInteger(input.avgCycleLengthDays) || input.avgCycleLengthDays <= 0 ||
    !Array.isArray(input.symptomChecklist) || input.symptomChecklist.length === 0)) return 'VERIFIED_SETTING_INCOMPLETE';
  return null;
}
