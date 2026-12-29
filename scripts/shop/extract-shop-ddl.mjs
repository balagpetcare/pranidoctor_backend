// Keep only the statements that touch the new Shop* tables from a prisma migrate diff script.
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2];
const dst = process.argv[3];
const text = readFileSync(src, 'utf8');
const blocks = text.split(/\r?\n\r?\n/);
const kept = blocks.filter((b) => /"Shop[A-Z]/.test(b));
const out = kept.map((b) => b.trim()).join('\n\n') + '\n';
writeFileSync(dst, out, 'utf8');
console.log(`kept ${kept.length} of ${blocks.length} blocks, ${out.split('\n').length} lines`);
