import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, disableFontFace: true }).promise;
for (const pn of [1,2,3]) {
  const page = await doc.getPage(pn);
  await page.getOperatorList();
  const tc = await page.getTextContent();
  const ids=[...new Set(tc.items.filter(i=>i.str).map(i=>i.fontName))];
  for (const id of ids){
    const f = page.commonObjs.get(id);
    let name='(none)';
    try { name = f.data && f.data.name; } catch {}
    console.log(pn, id, 'fontExtra=', JSON.stringify(f.fontExtraProperties||null).slice(0,180), 'css=', JSON.stringify(f.cssFontInfo||null).slice(0,120));
  }
}
