import { describe, expect, it } from 'vitest';
import { combineStagePolicies, policyForStage, pregnancyStageOf, suggestReproFromNote, validateStageProfile } from './deworm.product.rules.js';

const S = (early: any, mid: any, late: any) => ({ early, mid, late });
const prof = { earlyUntilDay: 94, lateFromDay: 189 };

describe('combineStagePolicies', () => {
  it('all allowed -> ALLOWED', () => expect(combineStagePolicies(S('ALLOWED', 'ALLOWED', 'ALLOWED'))).toBe('ALLOWED'));
  it('any contraindicated -> CONTRAINDICATED', () => expect(combineStagePolicies(S('CONTRAINDICATED', 'ALLOWED', 'ALLOWED'))).toBe('CONTRAINDICATED'));
  it('unknown without contraindication -> UNKNOWN', () => expect(combineStagePolicies(S('ALLOWED', 'UNKNOWN', 'ALLOWED'))).toBe('UNKNOWN'));
  it('defer mix -> DEFER', () => expect(combineStagePolicies(S('DEFER', 'ALLOWED', 'ALLOWED'))).toBe('DEFER'));
});

describe('policyForStage', () => {
  const early = S('CONTRAINDICATED', 'ALLOWED', 'CONTRAINDICATED');
  it('mid stage uses the mid policy', () => expect(policyForStage('MID', early, 'UNKNOWN')).toBe('ALLOWED'));
  it('early stage blocked', () => expect(policyForStage('EARLY', early, 'UNKNOWN')).toBe('CONTRAINDICATED'));
  it('late stage blocked', () => expect(policyForStage('LATE', early, 'UNKNOWN')).toBe('CONTRAINDICATED'));
  it('unknown stage is strict', () => expect(policyForStage('UNKNOWN', early, 'UNKNOWN')).toBe('CONTRAINDICATED'));
  it('no stage data -> overall policy', () => expect(policyForStage('MID', S('UNKNOWN', 'UNKNOWN', 'UNKNOWN'), 'ALLOWED')).toBe('ALLOWED'));
  it('stage not decided falls back to the strict combination', () => expect(policyForStage('MID', S('ALLOWED', 'UNKNOWN', 'ALLOWED'), 'ALLOWED')).toBe('UNKNOWN'));
});

describe('pregnancyStageOf', () => {
  it('splits into thirds', () => {
    expect(pregnancyStageOf(30, prof)).toBe('EARLY');
    expect(pregnancyStageOf(94, prof)).toBe('EARLY');
    expect(pregnancyStageOf(95, prof)).toBe('MID');
    expect(pregnancyStageOf(188, prof)).toBe('MID');
    expect(pregnancyStageOf(189, prof)).toBe('LATE');
  });
  it('never guesses', () => {
    expect(pregnancyStageOf(null, prof)).toBe('UNKNOWN');
    expect(pregnancyStageOf(50, null)).toBe('UNKNOWN');
    expect(pregnancyStageOf(-1, prof)).toBe('UNKNOWN');
  });
});

describe('validateStageProfile', () => {
  it('accepts cattle values', () => expect(validateStageProfile({ gestationDays: 283, earlyUntilDay: 94, lateFromDay: 189 })).toBeNull());
  it('rejects wrong order', () => expect(validateStageProfile({ gestationDays: 283, earlyUntilDay: 200, lateFromDay: 189 })).not.toBeNull());
});

describe('suggestReproFromNote', () => {
  const note = (t: string) => `BDNVF\nগর্ভাবস্থা/দুগ্ধকাল: ${t}\nঅপেক্ষার সময়: ৭ দিন`;
  it('first 3 months -> early contraindicated only', () => {
    const r = suggestReproFromNote(note('গর্ভাবস্থার প্রথম ৩ মাসে প্রয়োগ করবেন না; দুগ্ধকালের উল্লেখ নেই।'));
    expect(r.pregnancy).toEqual(S('CONTRAINDICATED', 'UNKNOWN', 'UNKNOWN'));
    expect(r.lactation).toBe('UNKNOWN');
  });
  it('third trimester -> late contraindicated', () => {
    expect(suggestReproFromNote(note('ক্লোজান্টেল: গর্ভাবস্থার তৃতীয় ত্রৈমাসিকে ব্যবহার করবেন না।')).pregnancy.late).toBe('CONTRAINDICATED');
  });
  it('embryotoxic found -> all stages contraindicated', () => {
    expect(suggestReproFromNote(note('গর্ভবতী প্রাণীতে ভ্রূণবিষাক্ত ও টেরাটোজেনিক প্রভাব পাওয়া গেছে।')).pregnancy).toEqual(S('CONTRAINDICATED', 'CONTRAINDICATED', 'CONTRAINDICATED'));
  });
  it('"no evidence of teratogenicity" proposes nothing', () => {
    expect(suggestReproFromNote(note('টেরাটোজেনিসিটি বা ভ্রূণবিষাক্ততার প্রমাণ নেই।')).pregnancy).toEqual(S('UNKNOWN', 'UNKNOWN', 'UNKNOWN'));
  });
  it('explicit safe -> allowed incl. lactation', () => {
    const r = suggestReproFromNote(note('গর্ভাবস্থা ও দুগ্ধকালে ব্যবহার নিরাপদ।'));
    expect(r.pregnancy).toEqual(S('ALLOWED', 'ALLOWED', 'ALLOWED'));
    expect(r.lactation).toBe('ALLOWED');
  });
  it('risk-benefit / not established -> nothing', () => {
    expect(suggestReproFromNote(note('গর্ভাবস্থায় ঝুঁকি-সুবিধা বিবেচনা করে ব্যবহার; দুগ্ধকালের উল্লেখ নেই।')).pregnancy).toEqual(S('UNKNOWN', 'UNKNOWN', 'UNKNOWN'));
    expect(suggestReproFromNote(note('প্রতিষ্ঠিত নয়।')).pregnancy).toEqual(S('UNKNOWN', 'UNKNOWN', 'UNKNOWN'));
  });
  it('does not read the withdrawal line', () => {
    expect(suggestReproFromNote('গর্ভাবস্থা/দুগ্ধকাল: উল্লেখ নেই।\nঅপেক্ষার সময়: ব্যবহার নিরাপদ').pregnancy.early).toBe('UNKNOWN');
  });
  it('avoid in lactation -> lactation contraindicated', () => {
    expect(suggestReproFromNote(note('মানুষের জন্য দুধ উৎপাদনকারী প্রাণীতে ব্যবহার করবেন না।')).lactation).toBe('CONTRAINDICATED');
  });
});
