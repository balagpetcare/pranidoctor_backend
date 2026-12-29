// One-off: repair shop.orders.ts, where one comment em dash also lost its bytes in the round trip.
import { readFileSync, writeFileSync } from 'node:fs';

const CP1252_HIGH = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc,
  0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};
const reverse = new Map();
for (let byte = 0; byte < 256; byte += 1) reverse.set(CP1252_HIGH[byte] ?? byte, byte);

const file = process.argv[2];
const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const bytes = [];
for (const char of raw) {
  const byte = reverse.get(char.codePointAt(0));
  if (byte === undefined) throw new Error(`unmapped character U+${char.codePointAt(0).toString(16)}`);
  bytes.push(byte);
}
const fixed = Buffer.from(bytes).toString('utf8').replace(/\uFFFD/g, '—');
writeFileSync(file, fixed, 'utf8');
console.log(`repaired ${file}, replacement characters left: ${(fixed.match(/\uFFFD/g) ?? []).length}`);
