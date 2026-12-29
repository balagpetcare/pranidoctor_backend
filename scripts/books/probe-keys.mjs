import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, disableFontFace: true }).promise;
const page = await doc.getPage(3);
const tc = await page.getTextContent();
const ids=[...new Set(tc.items.filter(i=>i.str).map(i=>i.fontName))];
for (const id of ids){ const f = page.commonObjs.get(id); console.log(id, Object.keys(f).join(','), '| name=', f.name, '| loadedName=', f.loadedName, '| fallback=', f.fallbackName, '| fonts?', f.fontMatrix && f.fontMatrix.join(',')); }
