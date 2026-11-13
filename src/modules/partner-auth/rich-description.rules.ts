/**
 * Service descriptions are rich text (TipTap in the admin panel). They are stored as a small, strictly
 * sanitized HTML subset: no attributes, no scripts, no links/images. Pure functions, no I/O.
 */

export const MAX_DESCRIPTION_PLAIN_CHARS = 3000;
export const MAX_DESCRIPTION_HTML_CHARS = 12000;

/** Tags kept in stored HTML (everything is attribute-free). */
const KEEP = new Set(['p', 'br', 'strong', 'em', 'u', 's', 'h2', 'h3', 'ul', 'ol', 'li', 'blockquote']);
const VOID = new Set(['br']);
/** Renamed to a kept tag. */
const ALIAS: Record<string, string> = {
  b: 'strong',
  i: 'em',
  strike: 's',
  del: 's',
  h1: 'h2',
  h4: 'h3',
  h5: 'h3',
  h6: 'h3',
  div: 'p',
};
/** Dropped together with everything inside. */
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'head', 'title', 'form', 'textarea', 'select', 'button',
]);

const SAFE_ENTITIES = new Set(['&amp;', '&lt;', '&gt;', '&quot;', '&#39;']);

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

function escapeText(s: string): string {
  // Keep a small set of already-escaped entities; escape every other '&', '<', '>'.
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i] as string;
    if (ch === '&') {
      const semi = s.indexOf(';', i);
      const ent = semi > i && semi - i <= 6 ? s.slice(i, semi + 1) : '';
      if (ent === '&nbsp;') {
        out += ' ';
        i = semi;
        continue;
      }
      if (ent && SAFE_ENTITIES.has(ent)) {
        out += ent;
        i = semi;
        continue;
      }
      out += '&amp;';
    } else {
      out += ESC[ch] ?? ch;
    }
  }
  return out;
}

const HAS_TAG = /<\/?[a-zA-Z]/;

/** Plain-text (partner app) input → paragraphs, line breaks and "- " bullet lists. */
export function plainTextToHtml(text: string): string {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const out: string[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;
    const bullet = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;
    let i = 0;
    while (i < lines.length) {
      if (bullet.test(lines[i] as string)) {
        const items: string[] = [];
        while (i < lines.length && bullet.test(lines[i] as string)) {
          items.push(`<li><p>${escapeText((bullet.exec(lines[i] as string) as RegExpExecArray)[1] as string)}</p></li>`);
          i += 1;
        }
        out.push(`<ul>${items.join('')}</ul>`);
      } else {
        const para: string[] = [];
        while (i < lines.length && !bullet.test(lines[i] as string)) {
          para.push(escapeText((lines[i] as string).trim()));
          i += 1;
        }
        out.push(`<p>${para.join('<br>')}</p>`);
      }
    }
  }
  return out.join('');
}

/** Strict allow-list sanitizer. Idempotent: sanitize(sanitize(x)) === sanitize(x). */
export function sanitizeRichHtml(input: string): string {
  const src = input.replace(/\u0000/g, '');
  const stack: string[] = [];
  let out = '';
  let i = 0;
  let skipUntil: string | null = null;

  const closeTo = (name: string) => {
    const idx = stack.lastIndexOf(name);
    if (idx === -1) return;
    while (stack.length > idx) out += `</${stack.pop() as string}>`;
  };

  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      if (skipUntil === null) out += escapeText(src.slice(i));
      break;
    }
    if (lt > i && skipUntil === null) out += escapeText(src.slice(i, lt));

    // comments
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end === -1 ? src.length : end + 3;
      continue;
    }
    const m = /^<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/.exec(src.slice(lt));
    if (!m) {
      // A lone '<' (not a tag): literal text.
      if (skipUntil === null) out += '&lt;';
      i = lt + 1;
      continue;
    }
    const raw = m[0];
    const closing = raw.startsWith('</');
    let name = (m[1] as string).toLowerCase();
    i = lt + raw.length;

    if (skipUntil !== null) {
      if (closing && name === skipUntil) skipUntil = null;
      continue;
    }
    if (DROP_WITH_CONTENT.has(name)) {
      if (!closing && !raw.endsWith('/>')) skipUntil = name;
      continue;
    }
    name = ALIAS[name] ?? name;
    if (!KEEP.has(name)) continue; // unknown tag: drop the tag, keep its text

    if (closing) {
      if (!VOID.has(name)) closeTo(name);
      continue;
    }
    if (VOID.has(name)) {
      out += `<${name}>`;
      continue;
    }
    // Block elements cannot sit inside a <p>: close an open paragraph first.
    if (['p', 'h2', 'h3', 'ul', 'ol', 'blockquote'].includes(name) && stack[stack.length - 1] === 'p') closeTo('p');
    // <li> only directly in a list.
    if (name === 'li') {
      const top = stack[stack.length - 1];
      if (top === 'li') closeTo('li');
      if (stack[stack.length - 1] !== 'ul' && stack[stack.length - 1] !== 'ol') continue;
    }
    stack.push(name);
    out += `<${name}>`;
  }
  while (stack.length) out += `</${stack.pop() as string}>`;
  // Drop empty paragraphs/inline pairs left behind (repeat: removing an inner pair can empty its parent).
  let prev: string;
  do {
    prev = out;
    out = out.replace(/<(p|strong|em|u|s)><\/\1>/g, '');
  } while (out !== prev);
  return out.trim();
}

const ENT: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** Visible text of stored HTML (used for length limits, contact detection and diffs). */
export function richTextToPlain(html: string): string {
  return html
    .replace(/<br>/g, '\n')
    .replace(/<\/(p|li|h2|h3|blockquote)>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENT[e] ?? e)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type DescriptionResult =
  | { ok: true; html: string | null; plain: string }
  | { ok: false; message: string };

/** Entry point for every write of a service description (catalog default, provider text, admin edit). */
export function normalizeDescription(raw: string | null | undefined): DescriptionResult {
  if (raw === null || raw === undefined) return { ok: true, html: null, plain: '' };
  const text = raw.trim();
  if (text === '') return { ok: true, html: null, plain: '' };
  if (text.length > MAX_DESCRIPTION_HTML_CHARS * 2) {
    return { ok: false, message: 'বিবরণ অনেক বড়। সংক্ষিপ্ত করুন।' };
  }
  const html = HAS_TAG.test(text) ? sanitizeRichHtml(text) : plainTextToHtml(text);
  const plain = richTextToPlain(html);
  if (plain === '') return { ok: true, html: null, plain: '' };
  if (plain.length > MAX_DESCRIPTION_PLAIN_CHARS) {
    return { ok: false, message: `বিবরণ সর্বোচ্চ ${MAX_DESCRIPTION_PLAIN_CHARS} অক্ষরের হতে পারবে।` };
  }
  if (html.length > MAX_DESCRIPTION_HTML_CHARS) {
    return { ok: false, message: 'বিবরণে ফরম্যাটিং বেশি হয়ে গেছে। সহজ করুন।' };
  }
  return { ok: true, html, plain };
}

/**
 * Text to scan for personal contact details: the visible text of a (possibly HTML) description, so
 * a number cannot be hidden by splitting it across tags.
 */
export function descriptionPlainForGuard(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return HAS_TAG.test(raw) ? richTextToPlain(sanitizeRichHtml(raw)) : raw;
}
