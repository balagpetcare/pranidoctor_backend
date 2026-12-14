/**
 * Keeps only simple formatting in product text (bold, italic, underline, lists, line breaks, links).
 * Output is rebuilt from an allow-list and the remaining text is escaped, so nothing else can get through.
 * Plain text (older records) passes through unchanged.
 */
const ALLOWED = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a']);
const MAP: Record<string, string> = { div: 'p', h1: 'p', h2: 'p', h3: 'p', h4: 'p', h5: 'p', h6: 'p' };
const esc = (t: string) => t.replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attrEsc = (t: string) => t.replace(/&(?!amp;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function safeHref(attrs: string): string | null {
  const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
  const raw = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  if (!raw) return null;
  const url = raw.replace(/&amp;/g, '&');
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : null;
}

export function sanitizeRich(input: string): string {
  const cleaned = input.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '');
  let out = '';
  let last = 0;
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^<>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned))) {
    out += esc(cleaned.slice(last, m.index));
    last = re.lastIndex;
    const closing = m[1] === '/';
    const raw = (m[2] ?? '').toLowerCase();
    const tag = MAP[raw] ?? raw;
    if (!ALLOWED.has(tag)) continue;
    if (tag === 'br') { if (!closing) out += '<br>'; continue; }
    if (closing) { out += `</${tag}>`; continue; }
    if (tag === 'a') {
      const href = safeHref(m[3] ?? '');
      out += href ? `<a href="${attrEsc(href)}" target="_blank" rel="noopener noreferrer">` : '<a>';
    } else {
      out += `<${tag}>`;
    }
  }
  out += esc(cleaned.slice(last));
  // balance: drop closing tags with no opener would be harmless to browsers; trim empty result
  const text = out.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  return text === '' ? '' : out.trim();
}
