import { describe, expect, it } from 'vitest';
import { DEFAULT_QURBANI_CONFIG, DRAFT_COEFFICIENTS, type FeedIngredientRecord, type MainPrice, type QurbaniConfig } from '../core/index.js';
import type { FeedStore } from './feed-formulation.service.js';
import { describeCampaign, generateQurbaniPackages, tapeWeight, type QurbaniStore } from './qurbani.service.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });
const RECORDS: FeedIngredientRecord[] = [
  rec('BD_NAPIER_GRASS', { dmPercent: 22, cpPercent: 9, tdnPercent: 55, ndfPercent: 65, meValueMjPerKg: 8.5 }),
  rec('BD_RICE_STRAW', { dmPercent: 90, cpPercent: 3.5, tdnPercent: 45, ndfPercent: 75, meValueMjPerKg: 6.5 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 88, cpPercent: 9, tdnPercent: 82, ndfPercent: 12, meValueMjPerKg: 13 }),
  rec('BD_MUSTARD_CAKE', { dmPercent: 90, cpPercent: 34, tdnPercent: 72, ndfPercent: 28, meValueMjPerKg: 11.5 }),
  rec('BD_WHEAT_BRAN', { dmPercent: 89, cpPercent: 16, tdnPercent: 70, ndfPercent: 42, meValueMjPerKg: 11 }),
];
const px = (code: string, p: number): MainPrice => ({ code, priceTkPerKg: p, confirmedAt: '2027-02-01', approved: true });
const MAIN = [px('BD_NAPIER_GRASS', 3), px('BD_RICE_STRAW', 10), px('BD_MAIZE_BROKEN', 40), px('BD_MUSTARD_CAKE', 45), px('BD_WHEAT_BRAN', 32)];
const feed: FeedStore = { getActiveCoefficients: async () => DRAFT_COEFFICIENTS, listIngredientRecords: async () => RECORDS, listMainPrices: async () => MAIN };
const qstore = (c: QurbaniConfig = DEFAULT_QURBANI_CONFIG): QurbaniStore => ({ getConfig: async () => c });
const base = {
  weightKg: 300,
  breedGroup: 'CROSSBRED' as const,
  ingredientCodes: ['BD_NAPIER_GRASS', 'BD_RICE_STRAW', 'BD_WHEAT_BRAN', 'BD_MAIZE_BROKEN', 'BD_MUSTARD_CAKE'],
  now: new Date('2027-02-01T03:00:00Z'),
};

describe('generateQurbaniPackages', () => {
  it('returns three packages with weight, meat, cost and a ration', async () => {
    const r = await generateQurbaniPackages(feed, qstore(), base);
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.campaign.nameBn).toBe('কোরবানি ২০২৭');
    expect(r.packages.map((p) => p.key)).toEqual(['HIGH', 'MEDIUM', 'LOW']);
    const [h, m, l] = r.packages;
    expect(h!.projection.days).toBe(98);
    for (const p of r.packages) {
      expect(p.ration).not.toBeNull();
      expect(p.feedCostTk).toBeGreaterThan(0);
      expect(p.totalCostTk.max).toBeGreaterThanOrEqual(p.totalCostTk.min);
    }
    expect(h!.feedCostPerDayTk).toBeGreaterThan(l!.feedCostPerDayTk);
    expect(h!.feedCostPerDayTk).toBeGreaterThanOrEqual(m!.feedCostPerDayTk);
    expect(h!.projection.meatKg.max).toBeGreaterThan(l!.projection.meatKg.max);
  });
  it('forces the admin-mandatory feeds into the high package, even if the farmer did not pick them', async () => {
    const r = await generateQurbaniPackages(feed, qstore(), { ...base, ingredientCodes: ['BD_NAPIER_GRASS', 'BD_RICE_STRAW', 'BD_WHEAT_BRAN'] });
    if (!r.ok) throw new Error(JSON.stringify(r));
    const h = r.packages.find((p) => p.key === 'HIGH')!;
    expect(h.mandatory.map((x) => x.code).sort()).toEqual(['BD_MAIZE_BROKEN', 'BD_MUSTARD_CAKE']);
    expect(h.mandatory.every((x) => x.used)).toBe(true);
    const maize = h.ration!.lines.find((l) => l.code === 'BD_MAIZE_BROKEN')!;
    expect(maize.percentDm).toBeGreaterThanOrEqual(9.9);
    const low = r.packages.find((p) => p.key === 'LOW')!;
    expect(low.mandatory).toEqual([]);
  });
  it('mandatory list is editable from the config', async () => {
    const cfg: QurbaniConfig = { ...DEFAULT_QURBANI_CONFIG, packages: { ...DEFAULT_QURBANI_CONFIG.packages, HIGH: { ...DEFAULT_QURBANI_CONFIG.packages.HIGH, mandatory: [] } } };
    const r = await generateQurbaniPackages(feed, qstore(cfg), { ...base, ingredientCodes: ['BD_NAPIER_GRASS', 'BD_RICE_STRAW'] });
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.packages[0]!.mandatory).toEqual([]);
  });
  it('a farmer-excluded feed is not forced', async () => {
    const r = await generateQurbaniPackages(feed, qstore(), { ...base, excludedCodes: ['BD_MUSTARD_CAKE'] });
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.packages[0]!.mandatory.map((x) => x.code)).toEqual(['BD_MAIZE_BROKEN']);
    expect(r.packages[0]!.ration!.lines.find((l) => l.code === 'BD_MUSTARD_CAKE')).toBeUndefined();
  });
  it('closed project: after the end date, disabled, no date', async () => {
    const late = await generateQurbaniPackages(feed, qstore(), { ...base, now: new Date('2027-05-10T03:00:00Z') });
    expect(late).toMatchObject({ ok: false, reason: 'CAMPAIGN_CLOSED' });
    expect(await generateQurbaniPackages(feed, qstore({ ...DEFAULT_QURBANI_CONFIG, enabled: false }), base)).toMatchObject({ reason: 'CAMPAIGN_CLOSED' });
    expect(await generateQurbaniPackages(feed, qstore({ ...DEFAULT_QURBANI_CONFIG, eidDate: null }), base)).toMatchObject({ reason: 'CAMPAIGN_CLOSED' });
  });
  it('validates weight and ingredients', async () => {
    expect(await generateQurbaniPackages(feed, qstore(), { ...base, weightKg: 20 })).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
    expect(await generateQurbaniPackages(feed, qstore(), { ...base, ingredientCodes: [] })).toEqual({ ok: false, reason: 'NO_INGREDIENTS_SELECTED' });
  });
  it('refuses without an active requirement set', async () => {
    const none: FeedStore = { ...feed, getActiveCoefficients: async () => null };
    expect(await generateQurbaniPackages(none, qstore(), base)).toEqual({ ok: false, reason: 'NO_ACTIVE_REQUIREMENT_SET' });
  });
  it('warns when time is short for the high gain', async () => {
    const r = await generateQurbaniPackages(feed, qstore(), { ...base, now: new Date('2027-04-10T03:00:00Z') });
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.packages[0]!.notes.join(' ')).toContain('সময় কম');
  });
});

describe('describeCampaign / tapeWeight', () => {
  it('exposes the project name, window and package labels', () => {
    const d = describeCampaign(DEFAULT_QURBANI_CONFIG, new Date('2027-02-01T03:00:00Z'));
    expect(d.nameBn).toBe('কোরবানি ২০২৭');
    expect(d.window.daysToEnd).toBe(98);
    expect(d.packages.map((p) => p.key)).toEqual(['HIGH', 'MEDIUM', 'LOW']);
  });
  it('tape weight validates and returns the band', () => {
    const ok = tapeWeight(DEFAULT_QURBANI_CONFIG, 180, 150);
    expect(ok.ok && ok.estimate.errorPercent).toBe(5);
    expect(tapeWeight(DEFAULT_QURBANI_CONFIG, 10, 150).ok).toBe(false);
  });
});
