import { describe, expect, it } from 'vitest';
import {
  askingPriceRange,
  canRevealSellerPhone,
  canTransition,
  eligibleAnimal,
  needsMilkWithdrawal,
  needsNewApproval,
  pickPriceReference,
  priceFromReference,
  publicDistance,
  speciesFitsCategory,
} from './haat.rules.js';

describe('haat rules', () => {
  it('checks transitions and eligibility', () => {
    expect(canTransition('DRAFT', 'PENDING')).toBe(true);
    expect(canTransition('ACTIVE', 'PENDING')).toBe(false);
    expect(eligibleAnimal({ ownerId: 'u', status: 'ACTIVE', deletedAt: null, stage: null }, 'u')).toBe(true);
    expect(eligibleAnimal({ ownerId: 'u', status: 'ACTIVE', deletedAt: null, stage: 'SICK_ISOLATED' }, 'u')).toBe(false);
  });


  it('reveals seller phone only to accepted buyer after seller reveal', () => {
    const base = { requestStatus: 'ACCEPTED', revealPhone: true, buyerId: 'buyer', sellerId: 'seller', phoneRevealEnabled: true };
    expect(canRevealSellerPhone({ ...base, callerId: 'buyer' })).toBe(true);
    expect(canRevealSellerPhone({ ...base, callerId: 'seller' })).toBe(false);
    expect(canRevealSellerPhone({ ...base, callerId: 'other' })).toBe(false);
    expect(canRevealSellerPhone({ ...base, callerId: 'buyer', requestStatus: 'PENDING' })).toBe(false);
    expect(canRevealSellerPhone({ ...base, callerId: 'buyer', revealPhone: false })).toBe(false);
    expect(canRevealSellerPhone({ ...base, callerId: 'buyer', phoneRevealEnabled: false })).toBe(false);
  });

  it('prices only from real figures', () => {
    expect(priceFromReference('PER_KG_LIVE', 420, 490, 285)).toEqual({ min: 120000, max: 140000 });
    expect(priceFromReference('PER_HEAD', 11_600, 14_400, 20)).toEqual({ min: 12000, max: 14000 });
    expect(priceFromReference('OTHER', 1, 2, 3)).toBeNull();
    expect(askingPriceRange([50_000, 60_000, 70_000, 80_000])).toBeNull();
    expect(askingPriceRange([50_000, 60_000, 70_000, 80_000, 900_000])).toEqual({ min: 60000, max: 80000 });
  });

  it('picks the most specific reference that fits', () => {
    const row = (id: string, x: object = {}) => ({ id, breed: null, sex: null, minAgeDays: null, maxAgeDays: null, effectiveDate: new Date('2026-12-01'), ...x });
    const rows = [row('any'), row('breed', { breed: 'sahiwal' }), row('other', { breed: 'holstein' }), row('young', { maxAgeDays: 100 })];
    expect(pickPriceReference(rows, { breed: 'sahiwal', sex: 'MALE', ageDays: 800 })?.id).toBe('breed');
    expect(pickPriceReference(rows, { breed: null, sex: null, ageDays: null })?.id).toBe('any');
    expect(pickPriceReference([row('other', { breed: 'holstein' })], { breed: 'sahiwal', sex: null, ageDays: null })).toBeNull();
  });

  it('milk, species, approval and distance rules', () => {
    expect(needsMilkWithdrawal({ sex: 'MALE', stage: null })).toBe(false);
    expect(needsMilkWithdrawal({ sex: 'FEMALE', stage: 'HEIFER' })).toBe(false);
    expect(needsMilkWithdrawal({ sex: 'UNKNOWN', stage: null })).toBe(true);
    expect(speciesFitsCategory('GOAT', 'COW')).toBe(false);
    expect(speciesFitsCategory('CATTLE', 'BUFFALO')).toBe(true);
    expect(needsNewApproval(['priceBdt', 'negotiable'])).toBe(false);
    expect(needsNewApproval(['priceBdt', 'title'])).toBe(true);
    expect(publicDistance(0.2)).toBe(1);
    expect(publicDistance(null)).toBeNull();
  });
});
