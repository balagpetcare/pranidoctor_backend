import { describe, expect, it } from 'vitest';

import { stripControlChars } from './books.prepare.js';

describe('stripControlChars', () => {
  it('removes NUL so Postgres accepts the page text', () => {
    expect(stripControlChars('গাভী\u0000 পালন\u0000')).toBe('গাভী পালন');
  });

  it('keeps line feed, tab and carriage return', () => {
    expect(stripControlChars('a\nb\tc\r\nd')).toBe('a\nb\tc\r\nd');
  });

  it('removes other control characters and the zero-width no-break space', () => {
    expect(stripControlChars('a\u0001b\u001Fc\u007Fd\uFEFFe')).toBe('abcde');
  });

  it('leaves Bengali text with joiners untouched', () => {
    const s = 'ক্ষ র‍্যাব ড্র';
    expect(stripControlChars(s)).toBe(s);
  });
});
