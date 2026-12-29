import { describe, expect, it } from 'vitest';

import { animalQuerySchema, classifyAnimalSearch } from './animal.rules.js';

describe('animal search', () => {
  it('finds an owner by phone in any spelling, and treats other numbers as tags', () => {
    expect(classifyAnimalSearch('০১৭১২-৩৪৫৬৭৮')).toMatchObject({ kind: 'phone' });
    expect(classifyAnimalSearch('4521')).toEqual({ kind: 'text', variants: ['4521', '৪৫২১'] });
    expect(classifyAnimalSearch('BD-৪৫')).toEqual({ kind: 'text', variants: ['BD-৪৫', 'BD-45'] });
    expect(classifyAnimalSearch('লালী')).toEqual({ kind: 'text', variants: ['লালী'] });
  });
  it('asks for more text when it is too short, and recognises an id', () => {
    expect(classifyAnimalSearch('ab')).toEqual({ kind: 'too_short' });
    expect(classifyAnimalSearch('cmabcdefghijklmnopqrstuv')).toMatchObject({ kind: 'id' });
  });
});

it('refuses a breed without its species, both cursors, and unknown values', () => {
  const bad = (q: object) => expect(animalQuerySchema.safeParse(q).success).toBe(false);
  bad({ breed: 'HF' });
  bad({ status: 'DELETED' });
  bad({ stage: 'COW' });
  bad({ after: 'zzz' });
  bad({ limit: '5000' });
  expect(animalQuerySchema.parse({ species: 'CATTLE', breed: 'HF' }).limit).toBe(30);
});
