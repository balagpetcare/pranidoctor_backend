import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  ranking: { rank: vi.fn() },
  conflict: { resolve: vi.fn() },
  bias: { applyGovernanceRules: vi.fn() },
  contracts: { list: vi.fn() },
  generic: { getById: vi.fn(), findByCode: vi.fn() },
}));

vi.mock('../recommendation/ranking.engine.js', () => ({ getRankingEngine: () => h.ranking }));
vi.mock('../recommendation/conflict-resolution.engine.js', () => ({ getConflictResolutionEngine: () => h.conflict }));
vi.mock('../governance/commercial-bias-prevention.service.js', () => ({ getCommercialBiasPreventionService: () => h.bias }));
vi.mock('../contracts/contract.service.js', () => ({ getContractService: () => h.contracts }));
vi.mock('../knowledge/generic-registry.service.js', () => ({ getGenericRegistryService: () => h.generic }));

import {
  VetRecommendationService,
  getVetRecommendationService,
  resetVetRecommendationServiceForTests,
} from '../vet-layer/vet-recommendation.service.js';

type Internals = {
  performSafetyCheck(r: Record<string, unknown>): Promise<{ allowed: boolean; warnings: Array<{ code: string; severity: string }> }>;
  checkVetApprovalRequired(genericId: string): Promise<boolean>;
};

const generic = (over: Record<string, unknown> = {}) => ({
  id: 'gen-1',
  genericCode: 'AMOX',
  bannedSubstance: false,
  controlledSubstance: false,
  prescriptionRequired: false,
  defaultWithdrawalMeatDays: null,
  defaultWithdrawalMilkDays: null,
  ...over,
});

const raw = (over: Record<string, unknown> = {}) => ({
  genericId: 'gen-1',
  genericCode: 'AMOX',
  rankedBrands: [{ brandId: 'brand-1', totalScore: 68 }],
  confidence: 0.85,
  explainability: { sponsorInfluencePresent: false },
  ...over,
});

const governance = (over: Record<string, unknown> = {}) => ({
  adjustedRanking: [{ brandId: 'brand-1', totalScore: 60 }],
  biasAssessment: { exceedsTransparencyThreshold: false, totalCommercialInfluence: 0.1 },
  safetyAssessment: { requiresVetApproval: false },
  governanceActions: [],
  ...over,
});

const codes = (r: { safetyWarnings: Array<{ code: string }> }): string[] => r.safetyWarnings.map((w) => w.code);

describe('VetRecommendationService', () => {
  let service: VetRecommendationService;

  beforeEach(() => {
    resetVetRecommendationServiceForTests();
    for (const group of Object.values(h)) for (const f of Object.values(group)) (f as ReturnType<typeof vi.fn>).mockReset();
    h.generic.getById.mockResolvedValue(generic());
    h.ranking.rank.mockResolvedValue(raw());
    h.bias.applyGovernanceRules.mockResolvedValue(governance());
    h.contracts.list.mockResolvedValue({ items: [], total: 0 });
    h.conflict.resolve.mockResolvedValue({ winningRuleType: 'SPONSOR', auditTrail: [] });
    service = getVetRecommendationService();
  });

  afterEach(() => resetVetRecommendationServiceForTests());

  describe('getRecommendation', () => {
    it('is always assistive-only and carries the not-a-prescription disclaimer', async () => {
      const r = await service.getRecommendation({ genericId: 'gen-1', species: 'CATTLE' });
      expect(r.success).toBe(true);
      expect(r.isAssistiveOnly).toBe(true);
      expect(r.disclaimer).toContain('NOT a prescription');
    });

    it('returns the brands after governance, not the raw ranking', async () => {
      const r = await service.getRecommendation({ genericId: 'gen-1' });
      expect(h.bias.applyGovernanceRules).toHaveBeenCalledWith(
        raw().rankedBrands,
        expect.objectContaining({ genericCode: 'AMOX', userType: 'VET' }),
      );
      expect(r.recommendation?.rankedBrands[0]).toMatchObject({ brandId: 'brand-1', totalScore: 60 });
      expect(r.recommendation?.confidence).toBe(0.85);
    });

    it('a banned generic is blocked before any ranking happens', async () => {
      h.generic.getById.mockResolvedValue(generic({ bannedSubstance: true }));
      const r = await service.getRecommendation({ genericId: 'gen-1' });
      expect(r).toMatchObject({ success: false, recommendation: null, requiresVetApproval: true });
      expect(codes(r)).toEqual(['BANNED_SUBSTANCE']);
      expect(h.ranking.rank).not.toHaveBeenCalled();
    });

    it('reports NO_GENERIC_FOUND when the ranking has no result', async () => {
      h.ranking.rank.mockResolvedValue(null);
      const r = await service.getRecommendation({ query: 'unknown' });
      expect(r).toMatchObject({ success: false, recommendation: null });
      expect(codes(r)).toEqual(['NO_GENERIC_FOUND']);
    });

    it('adds a warning when commercial influence is too high, and when governance asks for vet approval', async () => {
      h.bias.applyGovernanceRules.mockResolvedValue(
        governance({
          biasAssessment: { exceedsTransparencyThreshold: true, totalCommercialInfluence: 0.456 },
          safetyAssessment: { requiresVetApproval: true },
          governanceActions: [{ action: 'SAFETY_OVERRIDE', reason: 'withdrawal period' }],
        }),
      );
      const r = await service.getRecommendation({ genericId: 'gen-1' });
      expect(codes(r)).toEqual(expect.arrayContaining(['COMMERCIAL_INFLUENCE_HIGH', 'VET_APPROVAL_REQUIRED', 'SAFETY_OVERRIDE_APPLIED']));
      expect(r.safetyWarnings.find((w) => w.code === 'COMMERCIAL_INFLUENCE_HIGH')?.message).toContain('45.6%');
    });

    it('flags sponsor influence for transparency', async () => {
      h.ranking.rank.mockResolvedValue(raw({ explainability: { sponsorInfluencePresent: true } }));
      expect(codes(await service.getRecommendation({ genericId: 'gen-1' }))).toContain('SPONSOR_INFLUENCE');
    });

    it('resolves conflicts against the active contracts for the top brand', async () => {
      h.contracts.list.mockResolvedValue({ items: [{ id: 'c1' }], total: 1 });
      const r = await service.getRecommendation({ genericId: 'gen-1', region: 'DHAKA', organizationId: 'org-1' });
      expect(h.contracts.list).toHaveBeenCalledWith({ activeOnly: true, limit: 100 });
      expect(h.conflict.resolve).toHaveBeenCalledWith(
        expect.objectContaining({ genericId: 'gen-1', brandId: 'brand-1', region: 'DHAKA', organizationId: 'org-1', activeContracts: [{ id: 'c1' }] }),
      );
      expect(r.conflictResolution).toMatchObject({ winningRuleType: 'SPONSOR' });
    });

    it('a regulatory BANNED decision becomes a CRITICAL REGULATORY_BLOCK warning', async () => {
      h.conflict.resolve.mockResolvedValue({ winningRuleType: 'REGULATORY', auditTrail: [{ reason: 'Generic is BANNED' }] });
      const r = await service.getRecommendation({ genericId: 'gen-1' });
      expect(r.safetyWarnings.find((w) => w.code === 'REGULATORY_BLOCK')?.severity).toBe('CRITICAL');
    });

    it('skips conflict resolution when no brand is ranked', async () => {
      h.bias.applyGovernanceRules.mockResolvedValue(governance({ adjustedRanking: [] }));
      const r = await service.getRecommendation({ genericId: 'gen-1' });
      expect(r.conflictResolution).toBeNull();
      expect(h.conflict.resolve).not.toHaveBeenCalled();
    });

    it('requiresVetApproval follows the generic: prescription or controlled → true, plain OTC → false', async () => {
      h.generic.getById.mockResolvedValue(generic({ prescriptionRequired: true }));
      expect((await service.getRecommendation({ genericId: 'gen-1' })).requiresVetApproval).toBe(true);
      h.generic.getById.mockResolvedValue(generic());
      expect((await service.getRecommendation({ genericId: 'gen-1' })).requiresVetApproval).toBe(false);
    });
  });

  describe('performSafetyCheck', () => {
    const check = (r: Record<string, unknown>) => (service as unknown as Internals).performSafetyCheck(r);

    it('warns for controlled substances and prescription medicines but still allows them', async () => {
      h.generic.getById.mockResolvedValue(generic({ controlledSubstance: true, prescriptionRequired: true }));
      const r = await check({ genericId: 'gen-1' });
      expect(r.allowed).toBe(true);
      expect(r.warnings.map((w) => w.code)).toEqual(['CONTROLLED_SUBSTANCE', 'PRESCRIPTION_REQUIRED']);
      expect(r.warnings[0]?.severity).toBe('WARNING');
    });

    it('looks the generic up by code when no id is given', async () => {
      h.generic.findByCode.mockResolvedValue(generic({ bannedSubstance: true }));
      const r = await check({ genericCode: 'AMOX' });
      expect(r.allowed).toBe(false);
      expect(h.generic.getById).not.toHaveBeenCalled();
    });

    it('gives no warnings for a safe medicine, and does not block when the generic is unknown', async () => {
      expect(await check({ genericId: 'gen-1' })).toEqual({ allowed: true, warnings: [] });
      h.generic.getById.mockRejectedValue(new Error('not found'));
      expect(await check({ genericId: 'gen-x' })).toEqual({ allowed: true, warnings: [] });
    });
  });

  describe('checkVetApprovalRequired', () => {
    const need = (id: string) => (service as unknown as Internals).checkVetApprovalRequired(id);

    it('is true for controlled and for prescription medicines', async () => {
      h.generic.getById.mockResolvedValue(generic({ controlledSubstance: true }));
      expect(await need('gen-1')).toBe(true);
      h.generic.getById.mockResolvedValue(generic({ prescriptionRequired: true }));
      expect(await need('gen-1')).toBe(true);
    });

    it('is false for a plain OTC medicine', async () => {
      expect(await need('gen-1')).toBe(false);
    });

    it('fails safe (true) when the generic cannot be loaded', async () => {
      h.generic.getById.mockRejectedValue(new Error('db down'));
      expect(await need('gen-1')).toBe(true);
    });
  });

  describe('getSafetyReport', () => {
    it('collects banned / controlled / prescription / withdrawal warnings with recommendations', async () => {
      h.generic.getById.mockResolvedValue(
        generic({ bannedSubstance: true, controlledSubstance: true, prescriptionRequired: true, defaultWithdrawalMeatDays: 28, defaultWithdrawalMilkDays: 4 }),
      );
      const r = await service.getSafetyReport('gen-1');
      expect(r).toMatchObject({ genericId: 'gen-1', isBanned: true, isControlled: true, requiresPrescription: true });
      expect(r.warnings.map((w) => w.code)).toEqual(['BANNED_SUBSTANCE', 'CONTROLLED_SUBSTANCE', 'PRESCRIPTION_REQUIRED', 'WITHDRAWAL_PERIOD']);
      expect(r.warnings[3]?.message).toContain('Meat: 28 days, Milk: 4 days');
      expect(r.recommendations).toContain('Do not use this substance');
    });

    it('a safe generic has no warnings', async () => {
      const r = await service.getSafetyReport('gen-1');
      expect(r).toMatchObject({ isBanned: false, isControlled: false, requiresPrescription: false, warnings: [], recommendations: [] });
    });

    it('an unknown generic is reported as not found, and treated as prescription-only', async () => {
      h.generic.getById.mockRejectedValue(new Error('not found'));
      const r = await service.getSafetyReport('gen-x');
      expect(r.requiresPrescription).toBe(true);
      expect(r.warnings.map((w) => w.code)).toEqual(['GENERIC_NOT_FOUND']);
    });
  });
});
