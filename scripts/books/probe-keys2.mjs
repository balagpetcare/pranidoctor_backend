import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, disableFontFace: true }).promise;
const page = await doc.getPage(3);
const tc = await page.getTextContent();
const ids=[...new Set(tc.items.filter(i=>i.str).map(i=>i.fontName))];
for (const id of ids){ 
  let f=null,where='';
  try{f=page.objs.get(id);where='page'}catch(e){}
  if(!f){try{f=page.commonObjs.get(id);where='common'}catch(e){}}
  console.log(id, where, f?Object.keys(f).join(','):'none', '| name=', f&&f.name, '| loaded=', f&&f.loadedName, '| fontName=', f&&f.fontName);
}
