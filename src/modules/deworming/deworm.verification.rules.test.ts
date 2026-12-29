import { describe, expect, it } from 'vitest';

import {
  PRODUCT_CHECKLIST, canFinalApprove, canSubmit, canVetReview, canWithdraw, hashProductContent, hashRuleContent,
  missingChecklist, normalizeChecklist, productStage, rejectNoteOk, ruleStage, type ProductHashInput,
} from './deworm.verification.rules.js';

const base: ProductHashInput = {
  brandNameBn: 'ক', brandNameEn: 'A', genericNameBn: 'খ', genericNameEn: 'B', companyId: 'c1', targetCodes: ['ROUNDWORMS', 'FLUKES'], groupCodes: ['CATTLE'], useCategories: ['CATTLE_BUFFALO'],
  dosageForm: 'BOLUS', strengthText: '600 mg', drugClass: null, routeBn: null, labelDoseText: '1 bolus', ageRestrictionText: null,
  meatDays: 28, meatProhibited: false, milkHours: null, milkProhibited: false, eggDays: null, eggProhibited: false,
  registrationNumber: 'R1', registrationExpiry: new Date('2030-01-01'), labelVersion: 'v1', pregnancyPolicy: 'ALLOWED', pregnancyEarlyPolicy: 'ALLOWED', pregnancyMidPolicy: 'ALLOWED', pregnancyLatePolicy: 'ALLOWED', lactationPolicy: 'ALLOWED', reproNoteBn: null, labelImageFileIds: ['f2', 'f1'],
};

describe('checklist', () => {
  it('needs every item', () => {
    expect(missingChecklist('PRODUCT', {}).length).toBe(PRODUCT_CHECKLIST.length);
    const all = Object.fromEntries(PRODUCT_CHECKLIST.map((i) => [i.key, true]));
    expect(missingChecklist('PRODUCT', all)).toEqual([]);
    expect(missingChecklist('PRODUCT', { ...all, withdrawal: false })).toHaveLength(1);
  });
  it('normalizes unknown keys away', () => {
    expect(Object.keys(normalizeChecklist('PRODUCT', { zzz: true }))).toHaveLength(PRODUCT_CHECKLIST.length);
  });
});

describe('stages', () => {
  it('product pipeline', () => {
    expect(productStage({ verification: 'UNVERIFIED', submittedAt: null, vetReviewedAt: null })).toBe('DRAFT');
    expect(productStage({ verification: 'UNVERIFIED', submittedAt: new Date(), vetReviewedAt: null })).toBe('PENDING_VET');
    expect(productStage({ verification: 'UNVERIFIED', submittedAt: new Date(), vetReviewedAt: new Date() })).toBe('PENDING_FINAL');
    expect(productStage({ verification: 'VERIFIED', submittedAt: new Date(), vetReviewedAt: new Date() })).toBe('VERIFIED');
    expect(productStage({ verification: 'WITHDRAWN', submittedAt: null, vetReviewedAt: null })).toBe('WITHDRAWN');
  });
  it('rule pipeline', () => {
    expect(ruleStage({ status: 'DRAFT', vetReviewedAt: null })).toBe('DRAFT');
    expect(ruleStage({ status: 'IN_REVIEW', vetReviewedAt: null })).toBe('PENDING_VET');
    expect(ruleStage({ status: 'IN_REVIEW', vetReviewedAt: new Date() })).toBe('PENDING_FINAL');
    expect(ruleStage({ status: 'ACTIVE', vetReviewedAt: new Date() })).toBe('VERIFIED');
    expect(ruleStage({ status: 'WITHDRAWN', vetReviewedAt: null })).toBe('WITHDRAWN');
  });
});

describe('hashes', () => {
  it('ignores array order, detects real changes', () => {
    const h = hashProductContent(base);
    expect(hashProductContent({ ...base, targetCodes: ['FLUKES', 'ROUNDWORMS'], labelImageFileIds: ['f1', 'f2'] })).toBe(h);
    expect(hashProductContent({ ...base, meatDays: 14 })).not.toBe(h);
    expect(hashProductContent({ ...base, pregnancyPolicy: 'UNKNOWN' })).not.toBe(h);
    expect(hashProductContent({ ...base, labelImageFileIds: ['f1'] })).not.toBe(h);
  });
  it('rule hash ignores key order', () => {
    expect(hashRuleContent({ a: 1, b: { c: 2, d: [1, 2] } })).toBe(hashRuleContent({ b: { d: [1, 2], c: 2 }, a: 1 }));
    expect(hashRuleContent({ a: 1 })).not.toBe(hashRuleContent({ a: 2 }));
  });
});

describe('gates', () => {
  it('submit only from draft', () => {
    expect(canSubmit('DRAFT').ok).toBe(true);
    expect(canSubmit('PENDING_VET').ok).toBe(false);
  });
  it('vet review: role, stage — solo-practice allows the submitter to review their own submission', () => {
    const ok = { stage: 'PENDING_VET' as const, actorId: 'v', submitterId: 's', isVetReviewer: true };
    expect(canVetReview(ok).ok).toBe(true);
    expect(canVetReview({ ...ok, isVetReviewer: false })).toMatchObject({ code: 'NOT_VET_REVIEWER' });
    expect(canVetReview({ ...ok, stage: 'DRAFT' })).toMatchObject({ code: 'WRONG_STAGE' });
    // Same account submitted and is now reviewing — allowed (no SELF_REVIEW gate).
    expect(canVetReview({ ...ok, actorId: 's' }).ok).toBe(true);
  });
  it('final approval: role, stage, unchanged content', () => {
    const ok = { stage: 'PENDING_FINAL' as const, isFinalApprover: true, hashNow: 'x', hashReviewed: 'x' };
    expect(canFinalApprove(ok).ok).toBe(true);
    expect(canFinalApprove({ ...ok, isFinalApprover: false })).toMatchObject({ code: 'NOT_FINAL_APPROVER' });
    expect(canFinalApprove({ ...ok, stage: 'PENDING_VET' })).toMatchObject({ code: 'WRONG_STAGE' });
    expect(canFinalApprove({ ...ok, hashNow: 'y' })).toMatchObject({ code: 'CONTENT_CHANGED' });
    expect(canFinalApprove({ ...ok, hashReviewed: null })).toMatchObject({ code: 'CONTENT_CHANGED' });
  });
  it('withdraw and reject need role/reason', () => {
    expect(canWithdraw({ isVetReviewer: false, isFinalApprover: false, note: 'কারণ' })).toMatchObject({ code: 'NOT_REVIEWER' });
    expect(canWithdraw({ isVetReviewer: true, isFinalApprover: false, note: ' ' })).toMatchObject({ code: 'NOTE_REQUIRED' });
    expect(canWithdraw({ isVetReviewer: true, isFinalApprover: false, note: 'ভুল লেবেল' }).ok).toBe(true);
    expect(rejectNoteOk(null).ok).toBe(false);
    expect(rejectNoteOk('ছবি অস্পষ্ট').ok).toBe(true);
  });
});
