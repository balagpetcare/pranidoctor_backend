import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { CONFLICT_PRIORITY_ORDER } from '../medicine.constants.js';
import type { MedicineContractView } from '../medicine.types.js';

const generics = vi.hoisted(() => ({ getById: vi.fn() }));

vi.mock('../knowledge/generic-registry.service.js', () => ({
  getGenericRegistryService: () => generics,
}));

import {
  ConflictResolutionEngine,
  getConflictResolutionEngine,
  resetConflictResolutionEngineForTests,
} from '../recommendation/conflict-resolution.engine.js';

const DAY = 86_400_000;
const iso = (offsetDays: number): string => new Date(Date.now() + offsetDays * DAY).toISOString();

const contract = (over: Partial<MedicineContractView> & Pick<MedicineContractView, 'id' | 'contractType'>): MedicineContractView =>
  ({
    contractCode: `C-${over.id}`,
    status: 'ACTIVE',
    sponsorCompanyId: null,
    sponsorCompanyName: null,
    organizationId: null,
    campaignId: null,
    regionScope: [],
    titleEn: `Contract ${over.id}`,
    titleBn: null,
    description: null,
    priorityScore: 0,
    sponsorWeight: '1',
    campaignWeight: '1',
    regionWeight: '1',
    organizationWeight: '1',
    effectiveFrom: iso(-30),
    effectiveUntil: null,
    rulesJson: null,
    exclusionsJson: null,
    budgetBdt: null,
    spentBdt: '0',
    brandCount: 0,
    createdById: null,
    approvedById: null,
    approvedAt: null,
    createdAt: iso(-30),
    updatedAt: iso(-30),
    ...over,
  }) as MedicineContractView;

const plainGeneric = { bannedSubstance: false, controlledSubstance: false, prescriptionRequired: false };

describe('ConflictResolutionEngine', () => {
  let engine: ConflictResolutionEngine;

  beforeEach(() => {
    resetConflictResolutionEngineForTests();
    generics.getById.mockReset();
    generics.getById.mockResolvedValue(plainGeneric);
    engine = getConflictResolutionEngine();
  });

  afterEach(() => {
    resetConflictResolutionEngineForTests();
  });

  describe('resolve', () => {
    it('returns an empty NONE result when no rule applies', async () => {
      const r = await engine.resolve({ genericId: 'gen-1', activeContracts: [] });
      expect(r).toEqual({
        winningRuleId: null,
        winningRuleType: 'NONE',
        resolutionReason: 'No applicable rules found',
        auditTrail: [],
        overriddenRules: [],
      });
    });

    it('a banned substance is a REGULATORY rule that beats every contract', async () => {
      generics.getById.mockResolvedValue({ ...plainGeneric, bannedSubstance: true });
      const sponsor = contract({ id: 's1', contractType: 'SPONSOR', priorityScore: 99 });
      const r = await engine.resolve({ genericId: 'gen-1', activeContracts: [sponsor] });
      expect(r.winningRuleType).toBe('REGULATORY');
      expect(r.winningRuleId).toBe('regulatory:banned:gen-1');
      expect(r.overriddenRules).toEqual(['contract:sponsor:s1']);
      expect(r.resolutionReason).toContain('Regulatory rule applied');
      expect(r.auditTrail.map((a) => a.wasOverridden)).toEqual([false, true]);
    });

    it('prescription-required is a GOVERNANCE rule, above any organisation, regional, campaign or sponsor contract', async () => {
      generics.getById.mockResolvedValue({ ...plainGeneric, prescriptionRequired: true });
      const org = contract({ id: 'o1', contractType: 'ORGANIZATION', organizationId: 'org-1', priorityScore: 50 });
      const r = await engine.resolve({ genericId: 'gen-1', organizationId: 'org-1', activeContracts: [org] });
      expect(r.winningRuleType).toBe('GOVERNANCE');
      expect(r.overriddenRules).toContain('contract:organization:o1');
    });

    it('a controlled substance is regulatory but ranks below a banned one', async () => {
      generics.getById.mockResolvedValue({ ...plainGeneric, controlledSubstance: true });
      const r = await engine.resolve({ genericId: 'gen-1', activeContracts: [] });
      expect(r.winningRuleId).toBe('regulatory:controlled:gen-1');
      expect(r.auditTrail[0]?.priority).toBe(CONFLICT_PRIORITY_ORDER.REGULATORY - 100);
    });

    it('an unknown generic simply adds no regulatory or governance rule', async () => {
      generics.getById.mockRejectedValue(new Error('VetGeneric not found'));
      const campaign = contract({ id: 'c1', contractType: 'CAMPAIGN' });
      const r = await engine.resolve({ genericId: 'missing', activeContracts: [campaign] });
      expect(r.winningRuleType).toBe('CAMPAIGN');
    });

    it('organisation and regional contracts apply only to their own organisation / region', async () => {
      const org = contract({ id: 'o1', contractType: 'ORGANIZATION', organizationId: 'org-1' });
      const reg = contract({ id: 'r1', contractType: 'REGIONAL', regionScope: ['DHAKA'] });
      const none = await engine.resolve({ genericId: 'g', organizationId: 'org-2', region: 'SYLHET', activeContracts: [org, reg] });
      expect(none.winningRuleType).toBe('NONE');
      const hit = await engine.resolve({ genericId: 'g', organizationId: 'org-1', region: 'DHAKA', activeContracts: [org, reg] });
      expect(hit.winningRuleType).toBe('ORGANIZATION');
      expect(hit.overriddenRules).toEqual(['contract:regional:r1']);
    });

    it('type order is organisation > regional > campaign > sponsor; a priority score only reorders within the type base', async () => {
      const contracts = [
        contract({ id: 'sp', contractType: 'SPONSOR', priorityScore: 90 }),
        contract({ id: 'ca', contractType: 'CAMPAIGN', priorityScore: 10 }),
      ];
      const r = await engine.resolve({ genericId: 'g', activeContracts: contracts });
      expect(r.winningRuleId).toBe('contract:campaign:ca');
      expect(r.auditTrail.map((a) => a.priority)).toEqual([310, 290]);
    });
  });

  describe('resolveMultipleSponsors', () => {
    it('has no winner without contracts, and a single contract wins by itself', () => {
      expect(engine.resolveMultipleSponsors([])).toEqual({ winner: null, reason: 'No sponsor contracts' });
      const one = contract({ id: 'a', contractType: 'SPONSOR' });
      expect(engine.resolveMultipleSponsors([one])).toEqual({ winner: one, reason: 'Single sponsor contract' });
    });

    it('the higher priority score wins', () => {
      const a = contract({ id: 'a', contractType: 'SPONSOR', priorityScore: 10 });
      const b = contract({ id: 'b', contractType: 'SPONSOR', priorityScore: 30 });
      const r = engine.resolveMultipleSponsors([a, b]);
      expect(r.winner?.id).toBe('b');
      expect(r.reason).toContain('30');
    });

    it('on equal scores the more recent effective date wins', () => {
      const older = contract({ id: 'old', contractType: 'SPONSOR', priorityScore: 10, effectiveFrom: iso(-60) });
      const newer = contract({ id: 'new', contractType: 'SPONSOR', priorityScore: 10, effectiveFrom: iso(-5) });
      expect(engine.resolveMultipleSponsors([older, newer]).winner?.id).toBe('new');
    });
  });

  describe('resolveOverlappingContracts', () => {
    it('splits contracts into active, expired and future', () => {
      const active = contract({ id: 'a', contractType: 'CAMPAIGN' });
      const openEnded = contract({ id: 'b', contractType: 'CAMPAIGN', effectiveUntil: null });
      const expired = contract({ id: 'e', contractType: 'CAMPAIGN', effectiveFrom: iso(-90), effectiveUntil: iso(-10) });
      const future = contract({ id: 'f', contractType: 'CAMPAIGN', effectiveFrom: iso(10) });
      const r = engine.resolveOverlappingContracts([active, openEnded, expired, future]);
      expect(r.active.map((c) => c.id)).toEqual(['a', 'b']);
      expect(r.expired.map((c) => c.id)).toEqual(['e']);
      expect(r.future.map((c) => c.id)).toEqual(['f']);
    });
  });

  describe('checkRegionConflict', () => {
    it('conflicts only when two or more regional contracts cover the region', () => {
      const a = contract({ id: 'a', contractType: 'REGIONAL', regionScope: ['DHAKA'] });
      const b = contract({ id: 'b', contractType: 'REGIONAL', regionScope: ['DHAKA', 'SYLHET'] });
      const c = contract({ id: 'c', contractType: 'REGIONAL', regionScope: ['KHULNA'] });
      const sponsorOnly = contract({ id: 'd', contractType: 'SPONSOR', regionScope: ['DHAKA'] });

      const two = engine.checkRegionConflict([a, b, c, sponsorOnly], 'DHAKA');
      expect(two.hasConflict).toBe(true);
      expect(two.conflictingContracts.map((x) => x.id)).toEqual(['a', 'b']);

      expect(engine.checkRegionConflict([a, c], 'DHAKA').hasConflict).toBe(false);
      expect(engine.checkRegionConflict([a, b], 'RANGPUR').hasConflict).toBe(false);
    });
  });

  describe('checkOrganizationConflict', () => {
    it('conflicts only when two or more organisation contracts name the same organisation', () => {
      const a = contract({ id: 'a', contractType: 'ORGANIZATION', organizationId: 'org-1' });
      const b = contract({ id: 'b', contractType: 'ORGANIZATION', organizationId: 'org-1' });
      const other = contract({ id: 'c', contractType: 'ORGANIZATION', organizationId: 'org-2' });

      expect(engine.checkOrganizationConflict([a, b, other], 'org-1').hasConflict).toBe(true);
      expect(engine.checkOrganizationConflict([a, other], 'org-1').hasConflict).toBe(false);
      expect(engine.checkOrganizationConflict([a, b], 'org-3').conflictingContracts).toEqual([]);
    });
  });
});
