import { describe, expect, it } from 'vitest';
import { identifierKey } from './animal-identifiers.rules.js';

describe('physical identifier lookup keys', () => {
  it('normalizes case, spacing and Unicode without changing the stored display value', () => {
    expect(identifierKey('  ab  ১২৩  ')).toBe('AB ১২৩');
    expect(identifierKey('ＡＢ-１２')).toBe('AB-12');
  });
  it('rejects blank, control-character and oversized values', () => {
    expect(identifierKey('  ')).toBeNull();
    expect(identifierKey('a\u0000b')).toBeNull();
    expect(identifierKey('x'.repeat(121))).toBeNull();
  });
});
