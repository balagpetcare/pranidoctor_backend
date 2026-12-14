import { describe, expect, it } from 'vitest';

import { categoryInput, itemInput, setInput } from './question-bank.js';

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
