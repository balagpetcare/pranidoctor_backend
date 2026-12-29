import fs from 'node:fs';
import { PDFDocument, PDFName, PDFDict } from 'pdf-lib';
const bytes = fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf');
const doc = await PDFDocument.load(bytes);
const pages = doc.getPages();
for (let i = 0; i < pages.length; i++) {
  const res = pages[i].node.Resources();
  const fonts = res?.lookup(PDFName.of('Font'));
  const out = [];
  if (fonts instanceof PDFDict) {
    for (const [k, v] of fonts.entries()) {
      const d = doc.context.lookup(v);
      const base = d?.lookup?.(PDFName.of('BaseFont'));
      const enc = d?.lookup?.(PDFName.of('Encoding'));
      out.push([k.asString(), base?.toString?.(), enc?.toString?.()]);
    }
  }
  console.log(i + 1, JSON.stringify(out));
}
