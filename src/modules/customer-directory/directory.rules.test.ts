import { describe, expect, it } from 'vitest';

import { classifySearch, decodeCursor, dhakaDayStart, directoryQuerySchema, encodeCursor, likeContains } from './directory.rules.js';

describe('cursor', () => {
  it('survives a round trip, including the "source:id" form of the timeline', () => {
    const at = new Date('2026-12-24T10:11:12.345Z');
    expect(decodeCursor(encodeCursor(at, 'walletTxns:abc'))).toEqual({ t: at.toISOString(), id: 'walletTxns:abc' });
  });

  it('rejects anything that is not one of ours', () => {
    for (const bad of ['', 'x', Buffer.from('{}').toString('base64url'), Buffer.from('["no-date","id"]').toString('base64url')]) {
      expect(decodeCursor(bad)).toBeNull();
    }
    expect(directoryQuerySchema.safeParse({ after: 'garbage' }).success).toBe(false);
  });
});

describe('search', () => {
  it('finds a full number in every stored spelling, typed in any of them or in Bengali digits', () => {
    const exact = ['8801712345678', '+8801712345678', '01712345678', '1712345678'];
    for (const typed of ['01712345678', '+880 1712-345678', '8801712345678', '০১৭১২৩৪৫৬৭৮']) {
      expect(classifySearch(typed)).toEqual({ kind: 'phone', exact });
    }
  });

  it('tells partial numbers, emails, ids and names apart', () => {
    expect(classifySearch('0171234')).toEqual({ kind: 'digits', digits: '0171234' });
    expect(classifySearch('rahim@')).toEqual({ kind: 'email', text: 'rahim@' });
    expect(classifySearch('cmabcdefghijklmnopqrstuvw').kind).toBe('id');
    expect(classifySearch(' রহিম মিয়া ')).toEqual({ kind: 'name', text: 'রহিম মিয়া' });
    expect(classifySearch('রহ').kind).toBe('too_short');
  });

  it('treats wildcards as text', () => {
    expect(likeContains('50%_a')).toBe('%50\\%\\_a%');
  });
});

it('reads dates as Bangladesh calendar days', () => {
  expect(dhakaDayStart('2026-12-24').toISOString()).toBe('2026-12-23T18:00:00.000Z');
  expect(dhakaDayStart('2026-12-24', 1).toISOString()).toBe('2026-12-24T18:00:00.000Z');
});

it('refuses a query that pages both ways', () => {
  const c = encodeCursor(new Date(0), 'a');
  expect(directoryQuerySchema.safeParse({ after: c, before: c }).success).toBe(false);
});
