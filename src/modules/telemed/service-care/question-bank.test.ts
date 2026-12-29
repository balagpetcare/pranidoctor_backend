import { describe, expect, it } from 'vitest';

import { categoryInput, itemInput, planForGroup, setInput, type BankDto } from './question-bank.js';

describe('question bank input rules', () => {
  const base = { code: 'f_new', categoryId: 'c1', text: 'নতুন প্রশ্ন?', type: 'single' as const };
  it('needs two options for choice questions but not for number or text', () => {
    expect(itemInput.safeParse({ ...base, options: ['হ্যাঁ'] }).success).toBe(false);
    expect(itemInput.safeParse({ ...base, options: ['হ্যাঁ', 'না'], species: ['cattle'] }).success).toBe(true);
    expect(itemInput.safeParse({ ...base, type: 'number', unit: 'কেজি' }).success).toBe(true);
    expect(itemInput.safeParse({ ...base, type: 'text' }).success).toBe(true);
  });
  it('rejects bad codes, malformed species slugs and too many options', () => {
    expect(itemInput.safeParse({ ...base, code: 'Bad Code', type: 'text' }).success).toBe(false);
    expect(itemInput.safeParse({ ...base, type: 'text', species: ['Bad Species'] }).success).toBe(false);
    expect(itemInput.safeParse({ ...base, options: Array.from({ length: 13 }, (_, i) => `o${i}`) }).success).toBe(false);
  });
  it('validates categories and sets', () => {
    expect(categoryInput.safeParse({ code: 'milk', title: 'দুধ' }).success).toBe(true);
    expect(categoryInput.safeParse({ code: 'x', title: '' }).success).toBe(false);
    expect(setInput.safeParse({ title: 'জ্বর', itemCodes: [] }).success).toBe(false);
    expect(setInput.safeParse({ title: 'জ্বর', itemCodes: ['v_fever'] }).success).toBe(true);
  });
});

describe('planForGroup', () => {
  const q = (code: string, species: string[], key: string | null = null) => ({ code, text: code, type: 'text', options: [], unit: null, key, species, flags: null });
  const bank: BankDto = {
    speciesGroups: [],
    categories: [
      { code: 'milk', title: 'দুধ', questions: [q('k_yield', ['cattle', 'small']), q('b_dead', ['poultry'])] },
      { code: 'general', title: 'সাধারণ', questions: [q('g_name', [], 'animal_name'), q('g_breed', [], 'breed')] },
    ],
    sets: [],
  };
  it('keeps general items and the animal group only', () => {
    const plan = planForGroup(bank, 'cattle');
    expect(plan.categories.flatMap((c) => c.questions.map((x) => x.code))).toEqual(['k_yield', 'g_name', 'g_breed']);
  });
  it('hides items whose answer is already known', () => {
    const plan = planForGroup(bank, 'cattle', ['animal_name', 'breed']);
    expect(plan.categories.flatMap((c) => c.questions.map((x) => x.code))).toEqual(['k_yield']);
  });
  it('keeps only the species-less items when the group is unknown', () => {
    const plan = planForGroup(bank, null);
    expect(plan.categories.flatMap((c) => c.questions.map((x) => x.code))).toEqual(['g_name', 'g_breed']);
  });
  it('keeps a one-sex question only for that sex', () => {
    const withSex: BankDto = {
      ...bank,
      categories: [{ code: 'milk', title: 'দুধ', questions: [{ ...q('k_yield', ['cattle']), sex: 'FEMALE' }] }],
    };
    expect(planForGroup(withSex, 'cattle', [], 'FEMALE').categories.map((c) => c.code)).toEqual(['milk']);
    expect(planForGroup(withSex, 'cattle', [], 'MALE').categories).toEqual([]);
    // Without a known sex nothing is hidden: a missing answer is not a male animal.
    expect(planForGroup(withSex, 'cattle', [], null).categories.map((c) => c.code)).toEqual(['milk']);
  });
  it('drops empty categories', () => {
    const plan = planForGroup(bank, 'poultry', ['animal_name', 'breed']);
    expect(plan.categories.map((c) => c.code)).toEqual(['milk']);
  });
  it('returns only quick sets with a question that applies, trimmed to those codes (R9)', () => {
    const withSets: BankDto = {
      ...bank,
      sets: [
        { id: 's1', title: 'গরু নির্দেশিকা', itemCodes: ['k_yield', 'b_dead'] },
        { id: 's2', title: 'পাখি', itemCodes: ['b_dead'] },
        { id: 's3', title: 'সাধারণ', itemCodes: ['g_name'] },
      ],
    };
    // Cattle: s1 keeps only its cattle code; the poultry-only set vanishes; the general set stays.
    const cattle = planForGroup(withSets, 'cattle');
    expect(cattle.sets.map((s) => [s.id, s.itemCodes])).toEqual([['s1', ['k_yield']], ['s3', ['g_name']]]);
    // Poultry keeps the bird set; the cattle-only code is trimmed away from s1.
    const poultry = planForGroup(withSets, 'poultry');
    expect(poultry.sets.map((s) => [s.id, s.itemCodes])).toEqual([['s1', ['b_dead']], ['s2', ['b_dead']], ['s3', ['g_name']]]);
    // A group with no species-specific items still gets the general set, never the others.
    expect(planForGroup(withSets, 'dog').sets.map((s) => s.id)).toEqual(['s3']);
  });
});
