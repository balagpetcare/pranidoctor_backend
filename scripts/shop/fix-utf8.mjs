// Repairs UTF-8 text that Windows PowerShell read as cp1252 and wrote back as UTF-8.
import { readFileSync, writeFileSync } from 'node:fs';

// The 27 bytes where cp1252 differs from Latin-1.
const CP1252_HIGH = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc,
  0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};
const reverse = new Map();
for (let byte = 0; byte < 256; byte += 1) {
  const char = CP1252_HIGH[byte] ?? byte;
  reverse.set(char, byte);
}

let failures = 0;
for (const file of process.argv.slice(2)) {
  const raw = readFileSync(file, 'utf8');
  const body = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  const bytes = [];
  let ok = true;
  for (const char of body) {
    const byte = reverse.get(char.codePointAt(0));
    if (byte === undefined) {
      ok = false;
      break;
    }
    bytes.push(byte);
  }
  if (!ok) {
    console.log(`skipped (not a clean cp1252 round trip): ${file}`);
    failures += 1;
    continue;
  }
  const fixed = Buffer.from(bytes).toString('utf8');
  if (fixed.includes('\uFFFD')) {
    console.log(`skipped (would lose characters): ${file}`);
    failures += 1;
    continue;
  }
  writeFileSync(file, fixed, 'utf8');
  console.log(`repaired: ${file}`);
}
process.exit(failures ? 1 : 0);
