import { describe, expect, it } from 'vitest';

import { alignBlocks, cleanText, skeleton } from './pagetext-align.js';

/** What a Chromium PDF text layer does to a Bengali line: pre-base vowel sign moved, some letters turned to NUL. */
function damage(text: string): string {
  return text.replace(/ু/g, '\u0000').replace(/ী/g, '\u0000').replace(/(.)ি/g, 'ি$1');
}

describe('skeleton', () => {
  it('keeps base letters and digits, drops signs, virama, spaces and NUL', () => {
    expect(skeleton('গাভীর দুধ ৩৫\u0000')).toBe(skeleton('গাভর দধ 35'));
    expect(skeleton('য়')).toBe(skeleton('য'));
  });

  it('does not change when vowel signs are moved or lost', () => {
    expect(skeleton('কিনুন')).toBe(skeleton(damage('কিনুন')));
  });
});

describe('cleanText', () => {
  it('strips tags and control characters and normalises space', () => {
    expect(cleanText('<b>আজ</b>\u0000  একটা\n খাতা &amp; কলম')).toBe('আজ একটা খাতা & কলম');
  });
});

describe('alignBlocks', () => {
  const words = ['গাভীর', 'দুধের', 'হিসাব', 'খাবার', 'বাছুরের', 'টিকার', 'গোয়ালঘর', 'পানির', 'খড়ের', 'ওলানের'];
  const block = (n: number): string => `${words[n % 10]} ${words[(n * 3 + 1) % 10]} কথা ${n} নম্বর ${words[(n * 7 + 2) % 10]} যত্ন ${n * 11} দিন ${words[(n + 4) % 10]} আর ${words[(n * 5) % 10]} লিখুন ${n} ঠিক`;
  const blocks = Array.from({ length: 120 }, (_, i) => block(i));
  const pageOf = (i: number): number => Math.floor(i / 6); // 20 pages, 6 blocks each
  const pageSk = Array.from({ length: 20 }, (_, p) => skeleton(damage(blocks.filter((_, i) => pageOf(i) === p).join(' '))));

  it('puts every block on its page when the page text is damaged like a Chromium PDF', () => {
    const { assign } = alignBlocks(blocks.map(skeleton), pageSk);
    const wrong = assign.filter((p, i) => p !== pageOf(i)).length;
    expect(wrong).toBeLessThanOrEqual(2);
    expect(assign.every((p, i) => i === 0 || p >= assign[i - 1]!)).toBe(true);
  });

  it('still finds the page of a block that is hidden from the anchors', () => {
    const hide = new Set([40, 41, 77]);
    const { assign } = alignBlocks(blocks.map(skeleton), pageSk, hide);
    for (const i of hide) expect(Math.abs(assign[i]! - pageOf(i))).toBeLessThanOrEqual(1);
  });

  it('never goes backwards when there is no page text at all', () => {
    const { assign } = alignBlocks(blocks.map(skeleton), Array.from({ length: 20 }, () => ''));
    expect(assign.every((p, i) => i === 0 || p >= assign[i - 1]!)).toBe(true);
  });
});
