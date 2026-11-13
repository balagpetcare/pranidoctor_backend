import { getPrisma } from '../../shared/database/prisma.js';

import { DEFAULT_AI_FEE_SETTINGS, type AiFeeSettings } from './partner-fee-policy.js';

export const AI_FEE_SETTING_KEY = 'PARTNER_AI_FEE_SETTINGS';

const num = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;

/** Merges stored JSON over the launch defaults; invalid fields fall back silently. */
export function parseAiFeeSettings(json: unknown): AiFeeSettings {
  const d = DEFAULT_AI_FEE_SETTINGS;
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ...d };
  const o = json as Record<string, unknown>;
  const pct = o.perServiceFeePercent === null ? null : num(o.perServiceFeePercent, 0, 100);
  return {
    monthlyFeeBdt: num(o.monthlyFeeBdt, 0, 100000) ?? d.monthlyFeeBdt,
    perServiceFeeBdt: num(o.perServiceFeeBdt, 0, 100000) ?? d.perServiceFeeBdt,
    perServiceFeePercent: o.perServiceFeePercent === undefined ? d.perServiceFeePercent : pct,
    monthlyFeeWaiverServices: num(o.monthlyFeeWaiverServices, 0, 100000) ?? d.monthlyFeeWaiverServices,
  };
}

export async function getAiFeeSettings(): Promise<AiFeeSettings> {
  const row = await getPrisma().setting.findUnique({ where: { key: AI_FEE_SETTING_KEY }, select: { valueJson: true } });
  return parseAiFeeSettings(row?.valueJson);
}

export async function saveAiFeeSettings(input: AiFeeSettings): Promise<AiFeeSettings> {
  const clean = parseAiFeeSettings(input);
  await getPrisma().setting.upsert({
    where: { key: AI_FEE_SETTING_KEY },
    create: { key: AI_FEE_SETTING_KEY, valueJson: { ...clean } },
    update: { valueJson: { ...clean } },
  });
  return clean;
}
