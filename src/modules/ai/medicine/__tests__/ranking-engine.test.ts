import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MEDICINE_RANKING_CONFIG } from '../medicine.constants.js';
import type { MedicineBrandView, RankedBrand } from '../medicine.types.js';

const mocks = vi.hoisted(() => ({
  genericRegistry: { getById: vi.fn(), findByCode: vi.fn(), searchByName: vi.fn() },
  brandRegistry: { getBrandsForGeneric: vi.fn() },
  contractEvaluator: { evaluateForMultipleBrands: vi.fn() },
}));

vi.mock('../knowledge/generic-registry.service.js', () => ({ getGenericRegistryService: () => mocks.genericRegistry }));
vi.mock('../knowledge/brand-registry.service.js', () => ({ getBrandRegistryService: () => mocks.brandRegistry }));
vi.mock('../contracts/contract-evaluation.engine.js', () => ({ getContractEvaluationEngine: () => mocks.contractEvaluator }));

import { RankingEngine, getRankingEngine, resetRankingEngineForTests } from '../recommendation/ranking.engine.js';

/** The scoring helpers are private on purpose; the tests reach them to pin the formulas down. */
type Internals = {
  calculateAvailabilityBonus(a: string): number;
  calculatePricePenalty(mrp: string | null, all: MedicineBrandView[]): number;
  extractCampaignBoost(e?: { contractFactors: Array<{ contractType: string; boostScore: number; weight: number }> }): number;
  extractRegionBoost(e?: { contractFactors: Array<{ contractType: string; boostScore: number; weight: number }> }, region?: string): number;
  extractOrganizationBoost(e?: { contractFactors: Array<{ contractType: string; boostScore: number; weight: number }> }, org?: string): number;
  generateReasonCodes(s: Record<string, number>): string[];
  calculateConfidence(b: RankedBrand[], eligible: number): number;
};

const brand = (id: string, over: Partial<MedicineBrandView> = {}): MedicineBrandView =>
  ({
    id,
    brandCode: `B-${id}`,
    brandNameEn: `Brand ${id}`,
    brandNameBn: `ব্র্যান্ড ${id}`,
    companyId: `co-${id}`,
    companyNameEn: `Company ${id}`,
    genericId: 'gen-1',
    genericNameEn: 'Generic One',
    mrpBdt: null,
    bdAvailability: 'WIDELY_AVAILABLE',
    form: 'TABLET',
    strengthValue: null,
    strengthUnit: null,
    ...over,
  }) as unknown as MedicineBrandView;

const generic = { id: 'gen-1', genericCode: 'GEN-1', genericNameEn: 'Generic One', bannedSubstance: false };
const factor = (contractType: string, boostScore: number, weight: number) => ({ contractType, boostScore, weight });
const scored = (totalScore: number) => ({ totalScore }) as RankedBrand;
const A = MEDICINE_RANKING_CONFIG;

describe('RankingEngine', () => {
  let engine: RankingEngine;
  let x: Internals;

  beforeEach(() => {
    resetRankingEngineForTests();
    for (const m of [mocks.genericRegistry, mocks.brandRegistry, mocks.contractEvaluator]) for (const f of Object.values(m)) (f as ReturnType<typeof vi.fn>).mockReset();
    mocks.contractEvaluator.evaluateForMultipleBrands.mockResolvedValue(new Map());
    engine = getRankingEngine();
    x = engine as unknown as Internals;
  });

  afterEach(() => resetRankingEngineForTests());

  describe('availability bonus', () => {
    it('is the availability score times base score times the multiplier', () => {
      const unit = A.DEFAULT_BASE_SCORE * A.AVAILABILITY_BONUS_MULTIPLIER;
      expect(x.calculateAvailabilityBonus('WIDELY_AVAILABLE')).toBeCloseTo(1.0 * unit);
      expect(x.calculateAvailabilityBonus('SEASONALLY_AVAILABLE')).toBeCloseTo(0.7 * unit);
      expect(x.calculateAvailabilityBonus('RARELY_AVAILABLE')).toBeCloseTo(0.1 * unit);
    });
    it('falls back to the middle score for a value it does not know', () => {
      expect(x.calculateAvailabilityBonus('SOMETHING_NEW')).toBeCloseTo(0.5 * A.DEFAULT_BASE_SCORE * A.AVAILABILITY_BONUS_MULTIPLIER);
    });
  });

  describe('price penalty', () => {
    const all = [brand('a', { mrpBdt: '100' }), brand('b', { mrpBdt: '100' }), brand('c', { mrpBdt: '200' })];
    it('is zero without a price, or with no priced brand to compare to', () => {
      expect(x.calculatePricePenalty(null, all)).toBe(0);
      expect(x.calculatePricePenalty('100', [brand('z')])).toBe(0);
    });
    it('is zero up to 20% above the average price', () => {
      expect(x.calculatePricePenalty('100', all)).toBe(0);
    });
    it('grows with how far above the average a brand is', () => {
      // average 133.33; 200 is 50% above it
      expect(x.calculatePricePenalty('200', all)).toBeCloseTo(0.5 * A.DEFAULT_BASE_SCORE * A.PRICE_PENALTY_MULTIPLIER);
    });
  });

  describe('contract boosts', () => {
    const evalOf = (...f: ReturnType<typeof factor>[]) => ({ contractFactors: f });
    it('campaign boost sums boost x weight over campaign contracts only', () => {
      const e = evalOf(factor('CAMPAIGN', 10, 0.5), factor('CAMPAIGN', 4, 1), factor('SPONSOR', 99, 1));
      expect(x.extractCampaignBoost(e)).toBeCloseTo((10 * 0.5 + 4) * A.CAMPAIGN_WEIGHT_MULTIPLIER);
      expect(x.extractCampaignBoost(evalOf(factor('SPONSOR', 5, 1)))).toBe(0);
      expect(x.extractCampaignBoost(undefined)).toBe(0);
    });
    it('regional boost needs a region in the query', () => {
      const e = evalOf(factor('REGIONAL', 7, 1));
      expect(x.extractRegionBoost(e, 'DHAKA')).toBeCloseTo(7 * A.REGION_WEIGHT_MULTIPLIER);
      expect(x.extractRegionBoost(e, undefined)).toBe(0);
    });
    it('organisation boost needs an organisation in the query', () => {
      const e = evalOf(factor('ORGANIZATION', 8, 1));
      expect(x.extractOrganizationBoost(e, 'org-1')).toBeCloseTo(8 * A.ORGANIZATION_WEIGHT_MULTIPLIER);
      expect(x.extractOrganizationBoost(e, undefined)).toBe(0);
    });
  });

  describe('reason codes', () => {
    const none = { contractBoost: 0, sponsorBoost: 0, campaignBoost: 0, regionBoost: 0, organizationBoost: 0, availabilityBonus: 0, pricePenalty: 1 };
    it('always starts with GENERIC_FIRST', () => {
      expect(x.generateReasonCodes(none)).toEqual(['GENERIC_FIRST']);
    });
    it('adds one code per active factor', () => {
      const codes = x.generateReasonCodes({ ...none, sponsorBoost: 1, campaignBoost: 1, organizationBoost: 1, regionBoost: 1, availabilityBonus: 5, pricePenalty: 0 });
      expect(codes).toEqual([
        'GENERIC_FIRST',
        'CONTRACT_SPONSOR',
        'CONTRACT_CAMPAIGN',
        'CONTRACT_ORGANIZATION',
        'CONTRACT_REGIONAL',
        'AVAILABILITY_SCORE',
        'PRICE_COMPETITIVE',
      ]);
    });
  });

  describe('confidence', () => {
    it('is zero with nothing ranked or nothing eligible', () => {
      expect(x.calculateConfidence([], 3)).toBe(0);
      expect(x.calculateConfidence([scored(60)], 0)).toBe(0);
    });
    it('is 0.7 for five equal scores (full coverage, no lead)', () => {
      expect(x.calculateConfidence([60, 60, 60, 60, 60].map(scored), 5)).toBeCloseTo(0.7);
    });
    it('rises when the top brand leads the average clearly', () => {
      const flat = x.calculateConfidence([60, 60, 60, 60, 60].map(scored), 5);
      const leading = x.calculateConfidence([80, 55, 55, 55, 55].map(scored), 5);
      expect(leading).toBeGreaterThan(flat);
      expect(leading).toBeLessThanOrEqual(1);
    });
    it('is lower with fewer ranked brands', () => {
      expect(x.calculateConfidence([60].map(scored), 1)).toBeCloseTo(0.5 + 0.2 * (1 / 5));
    });
  });

  describe('rank()', () => {
    it('returns null when the generic cannot be resolved', async () => {
      mocks.genericRegistry.getById.mockRejectedValue(new Error('not found'));
      expect(await engine.rank({ genericId: 'nope' })).toBeNull();
      expect(await engine.rank({})).toBeNull();
    });

    it('a banned substance gets no brands and a BANNED_SUBSTANCE filter', async () => {
      mocks.genericRegistry.getById.mockResolvedValue({ ...generic, bannedSubstance: true });
      const r = await engine.rank({ genericId: 'gen-1' });
      expect(r).toMatchObject({ rankedBrands: [], totalBrands: 0, confidence: 0 });
      expect(r?.explainability).toMatchObject({ genericFirstApplied: false, filters: ['BANNED_SUBSTANCE'] });
      expect(mocks.brandRegistry.getBrandsForGeneric).not.toHaveBeenCalled();
    });

    it('no active brands gives an empty result that says so', async () => {
      mocks.genericRegistry.getById.mockResolvedValue(generic);
      mocks.brandRegistry.getBrandsForGeneric.mockResolvedValue([]);
      const r = await engine.rank({ genericId: 'gen-1', query: 'napa' });
      expect(r).toMatchObject({ rankedBrands: [], totalBrands: 0, query: 'napa' });
      expect(r?.explainability.rankingFactors).toEqual(['no-brands-available']);
    });

    it('ranks by total score, applies sponsor boost, and respects the limit', async () => {
      mocks.genericRegistry.getById.mockResolvedValue(generic);
      mocks.brandRegistry.getBrandsForGeneric.mockResolvedValue([
        brand('plain'),
        brand('sponsored'),
        brand('rare', { bdAvailability: 'RARELY_AVAILABLE' }),
      ]);
      mocks.contractEvaluator.evaluateForMultipleBrands.mockResolvedValue(
        new Map([['sponsored', { totalContractBoost: 0, totalSponsorBoost: 10, contractFactors: [], sponsorFactors: [{ id: 's' }] }]]),
      );

      const r = await engine.rank({ genericId: 'gen-1', limit: 2 });
      expect(r?.totalBrands).toBe(3);
      expect(r?.rankedBrands.map((b) => b.brandId)).toEqual(['sponsored', 'plain']);
      expect(r?.rankedBrands[0]?.sponsorBoost).toBeCloseTo(10 * A.SPONSOR_WEIGHT_MULTIPLIER);
      expect(r?.rankedBrands[0]?.reasonCodes).toContain('CONTRACT_SPONSOR');
      expect(r?.explainability.sponsorInfluencePresent).toBe(true);
      expect(r?.confidence).toBeGreaterThan(0);
    });
  });
});
