import { describe, expect, it } from 'vitest';

import {
  clampChatWindowHours,
  MAX_QUESTIONS,
  prescriptionDraftSchema,
  prescriptionSubmitSchema,
  questionnaireInputSchema,
  resolveFollowUpDays,
  validateAnswers,
  type Question,
} from './prescription-data.js';
import { newSerial } from './service-care.js';

const full = {
  patient: { ownerName: 'করিম', animalName: 'লালি', species: 'গরু', sex: 'FEMALE', ageText: '৩ বছর' },
  vitals: { weightKg: 350, temperatureC: 40.1, pulse: 72 },
  history: { complaint: 'খাচ্ছে না', vaccination: [], deworming: [] },
  clinicalSigns: ['জ্বর'],
  diagnosis: { tentative: ['ব্যাবেসিওসিস'], confirmed: [] },
  tests: [],
  medicines: [{ name: 'অক্সিটেট্রাসাইক্লিন', dose: '১০ মিলি', route: 'পেশিতে', frequency: 'দিনে ১ বার', durationDays: 3 }],
};

describe('prescription data', () => {
  it('accepts a complete prescription', () => {
    expect(prescriptionSubmitSchema.safeParse(full).success).toBe(true);
  });
  it('accepts a partial draft but not a partial submission', () => {
    const partial = { patient: { animalName: 'লালি' } };
    expect(prescriptionDraftSchema.safeParse(partial).success).toBe(true);
    expect(prescriptionSubmitSchema.safeParse(partial).success).toBe(false);
  });
  it('needs a medicine and a diagnosis', () => {
    expect(prescriptionSubmitSchema.safeParse({ ...full, medicines: [] }).success).toBe(false);
    expect(prescriptionSubmitSchema.safeParse({ ...full, diagnosis: { tentative: [], confirmed: [] } }).success).toBe(false);
  });
  it('rejects impossible vitals', () => {
    expect(prescriptionSubmitSchema.safeParse({ ...full, vitals: { temperatureC: 90 } }).success).toBe(false);
  });
});

describe('chat window and follow-up', () => {
  it('defaults to 24 and keeps 12..36', () => {
    expect(clampChatWindowHours(undefined)).toBe(24);
    expect(clampChatWindowHours(12)).toBe(12);
    expect(clampChatWindowHours(36)).toBe(36);
    expect(() => clampChatWindowHours(11)).toThrow();
    expect(() => clampChatWindowHours(37)).toThrow();
    expect(() => clampChatWindowHours(12.5)).toThrow();
  });
  it('follow-up is optional and bounded', () => {
    expect(resolveFollowUpDays(undefined)).toBeNull();
    expect(resolveFollowUpDays(7)).toBe(7);
    expect(() => resolveFollowUpDays(0)).toThrow();
    expect(() => resolveFollowUpDays(400)).toThrow();
  });
});

describe('question form', () => {
  const qs = questionnaireInputSchema.parse({
    title: 'প্রাণীর তথ্য',
    questions: [
      { id: 'a', type: 'single', text: 'কত দিন?', options: ['১ দিন', '২-৩ দিন'] },
      { id: 'b', type: 'number', text: 'দুধ', unit: 'লিটার' },
      { id: 'c', type: 'text', text: 'অন্য', required: false },
    ],
  });
  const questions = qs.questions as Question[];
  it('accepts a bounded optional patient note', () => {
    const input = { title: 'Review', questions: [{ id: 'q', type: 'text', text: 'Describe symptoms' }] };
    expect(questionnaireInputSchema.parse({ ...input, note: 'Please review' }).note).toBe('Please review');
    expect(questionnaireInputSchema.safeParse({ ...input, note: 'x'.repeat(301) }).success).toBe(false);
    expect(questionnaireInputSchema.safeParse(input).success).toBe(true);
  });
  it('accepts valid answers and ignores empty optional ones', () => {
    const r = validateAnswers(questions, { a: '১ দিন', b: 4 });
    expect(r).toEqual({ ok: true, answers: { a: '১ দিন', b: 4 } });
  });
  it('rejects unknown option, missing required, bad number', () => {
    expect(validateAnswers(questions, { a: 'অন্য', b: 4 }).ok).toBe(false);
    expect(validateAnswers(questions, { a: '১ দিন' }).ok).toBe(false);
    expect(validateAnswers(questions, { a: '১ দিন', b: -1 }).ok).toBe(false);
  });
  it('limits the number of questions, with at least one', () => {
    expect(questionnaireInputSchema.safeParse({ title: 'x', questions: [] }).success).toBe(false);
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, type: 'text', text: 'প্রশ্ন' }));
    expect(questionnaireInputSchema.safeParse({ title: 'x', questions: many(MAX_QUESTIONS) }).success).toBe(true);
    expect(questionnaireInputSchema.safeParse({ title: 'x', questions: many(MAX_QUESTIONS + 1) }).success).toBe(false);
  });
  it('handles multiple choice answers', () => {
    const m = questionnaireInputSchema.parse({
      title: 't',
      questions: [{ id: 'm', key: 'stool', type: 'multi', text: 'গোবর', options: ['পাতলা', 'রক্ত', 'শক্ত'] }],
    }).questions as Question[];
    expect(validateAnswers(m, { m: ['পাতলা', 'রক্ত', 'পাতলা'] })).toEqual({ ok: true, answers: { m: ['পাতলা', 'রক্ত'] } });
    expect(validateAnswers(m, { m: ['অন্য'] }).ok).toBe(false);
    expect(validateAnswers(m, { m: 'পাতলা' }).ok).toBe(false);
    expect(validateAnswers(m, { m: [] }).ok).toBe(false);
  });
});

describe('serial', () => {
  it('looks like RX-yymmdd-XXXXXX and differs between calls', () => {
    const d = new Date('2026-12-13T10:00:00Z');
    const a = newSerial(d);
    expect(a).toMatch(/^RX-261213-[0-9A-F]{6}$/);
    expect(newSerial(d)).not.toBe(a);
  });
});
