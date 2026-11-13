import { describe, expect, it } from 'vitest';

import { normalizeDescription, richTextToPlain, sanitizeRichHtml as S } from './rich-description.rules.js';

describe('sanitizeRichHtml', () => {
  it('keeps the allowed formatting and drops attributes', () => {
    expect(S('<p>হ্যালো <strong>বোল্ড</strong></p>')).toBe('<p>হ্যালো <strong>বোল্ড</strong></p>');
    expect(S('<p onclick="x()">a</p>')).toBe('<p>a</p>');
    expect(S('<b>x</b><i>y</i>')).toBe('<strong>x</strong><em>y</em>');
    expect(S('<h1>t</h1>')).toBe('<h2>t</h2>');
  });
  it('removes scripts, styles, links and images', () => {
    expect(S('<p>a</p><script>alert(1)</script><p>b</p>')).toBe('<p>a</p><p>b</p>');
    expect(S('<style>p{}</style><p>ok</p>')).toBe('<p>ok</p>');
    expect(S('<p>a<a href="http://x">link</a></p>')).toBe('<p>alink</p>');
    expect(S('<img src=x onerror=alert(1)>text')).toBe('text');
  });
  it('escapes stray angle brackets and unknown entities', () => {
    expect(S('<p>5 < 7 &amp; 3 > 1</p>')).toBe('<p>5 &lt; 7 &amp; 3 &gt; 1</p>');
    expect(S('<p>&copy;</p>')).toBe('<p>&amp;copy;</p>');
  });
  it('closes unclosed tags and keeps lists well formed', () => {
    expect(S('<p>unclosed <strong>bold')).toBe('<p>unclosed <strong>bold</strong></p>');
    expect(S('<ul><li>a</li><li>b</li></ul>')).toBe('<ul><li>a</li><li>b</li></ul>');
  });
  it('is idempotent', () => {
    for (const t of ['<p>a<br>b</p><ul><li><p>x</p></li></ul>', '<div>q</div><script>1</script>', '<p>5 < 7</p>', '<p><strong></strong></p>']) {
      const once = S(t);
      expect(S(once)).toBe(once);
    }
  });
});

describe('normalizeDescription', () => {
  it('turns plain text (partner app) into paragraphs and bullet lists', () => {
    const n = normalizeDescription('প্রথম লাইন\nদ্বিতীয় লাইন\n\n- এক\n- দুই');
    expect(n).toMatchObject({
      ok: true,
      html: '<p>প্রথম লাইন<br>দ্বিতীয় লাইন</p><ul><li><p>এক</p></li><li><p>দুই</p></li></ul>',
    });
  });
  it('treats empty input as no description', () => {
    expect(normalizeDescription('  ')).toEqual({ ok: true, html: null, plain: '' });
    expect(normalizeDescription(null)).toEqual({ ok: true, html: null, plain: '' });
    expect(normalizeDescription('<p></p><p> </p>')).toMatchObject({ html: null });
  });
  it('limits the visible length, not the markup', () => {
    expect(normalizeDescription('x'.repeat(3000)).ok).toBe(true);
    expect(normalizeDescription('x'.repeat(3001)).ok).toBe(false);
  });
  it('is stable under re-normalization, so an unchanged text is not a pending edit', () => {
    const h = (normalizeDescription('<h1>শিরোনাম</h1><p>লেখা <b>বোল্ড</b></p>') as { html: string }).html;
    expect(normalizeDescription(h)).toMatchObject({ html: h });
  });
});

describe('richTextToPlain', () => {
  it('returns the visible text with line breaks', () => {
    expect(richTextToPlain('<p>a<br>b</p><ul><li><p>x</p></li></ul>')).toBe('a\nb\nx');
    expect(richTextToPlain('<p>5 &lt; 7 &amp; 3</p>')).toBe('5 < 7 & 3');
  });
});
