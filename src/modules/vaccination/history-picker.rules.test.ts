import { describe, expect, it } from 'vitest';

import { approxDateKey, cleanTypedName, deriveDeclaration, isWhenBucket } from './history-picker.rules.js';

describe('approxDateKey', () => {
  it('goes back by the bucket middle', () => {
    expect(approxDateKey('LAST_MONTH', '2026-11-14', null)).toBe('2026-10-30');
    expect(approxDateKey('M1_3', '2026-11-14', null)).toBe('2026-09-15');
  });
  it('never goes before birth and never into the future', () => {
    expect(approxDateKey('OVER_12', '2026-11-14', '2026-05-01')).toBe('2026-05-01');
    expect(approxDateKey('LAST_MONTH', '2026-11-14', '2026-12-01')).toBe('2026-11-14');
  });
  it('rejects an invalid today', () => {
    expect(approxDateKey('M1_3', 'nope', null)).toBeNull();
  });
});

describe('isWhenBucket', () => {
  it('accepts only known buckets', () => {
    expect(isWhenBucket('M3_6')).toBe(true);
    expect(isWhenBucket('M7')).toBe(false);
    expect(isWhenBucket(3)).toBe(false);
  });
});

describe('deriveDeclaration', () => {
  it('something given → SOME_GIVEN', () => {
    expect(deriveDeclaration(['GIVEN', 'UNKNOWN'], 4, 0)).toBe('SOME_GIVEN');
  });
  it('earlier events count as given', () => {
    expect(deriveDeclaration(['NOT_GIVEN'], 4, 2)).toBe('SOME_GIVEN');
  });
  it('all listed answered not-given → NONE_GIVEN', () => {
    expect(deriveDeclaration(['NOT_GIVEN', 'NOT_GIVEN'], 2, 0)).toBe('NONE_GIVEN');
  });
  it('partial or unknown answers are never read as none', () => {
    expect(deriveDeclaration(['NOT_GIVEN'], 3, 0)).toBe('UNKNOWN');
    expect(deriveDeclaration(['NOT_GIVEN', 'UNKNOWN'], 2, 0)).toBe('UNKNOWN');
    expect(deriveDeclaration([], 0, 0)).toBe('UNKNOWN');
  });
});

describe('cleanTypedName', () => {
  it('trims, collapses spaces, caps, and drops empties', () => {
    expect(cleanTypedName('  FMD   টিকা ')).toBe('FMD টিকা');
    expect(cleanTypedName('   ')).toBeNull();
    expect(cleanTypedName(12)).toBeNull();
    expect(cleanTypedName('x'.repeat(200))?.length).toBe(80);
  });
});
