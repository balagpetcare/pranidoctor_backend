import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { PAGE_TEXT_ATTACHMENT, readEmbeddedPageText } from './books.prepare.js';

async function pdfWith(attachment?: { name: string; body: string }): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.addPage();
  if (attachment) await doc.attach(Buffer.from(attachment.body, 'utf8'), attachment.name, { mimeType: 'application/json' });
  return Buffer.from(await doc.save());
}

describe('readEmbeddedPageText', () => {
  it('reads the attached page text, keeping Bengali conjuncts exactly', async () => {
    const pages = { '1': 'গাভীর দুধ ও টিকা', '2': 'ক্ষুদ্র খামারির হিসাব' };
    const out = await readEmbeddedPageText(await pdfWith({ name: PAGE_TEXT_ATTACHMENT, body: JSON.stringify({ pages }) }));
    expect(out?.pages).toEqual(pages);
  });

  it('returns undefined when the PDF has no attachment', async () => {
    expect(await readEmbeddedPageText(await pdfWith())).toBeUndefined();
  });

  it('returns undefined for a different attachment, bad JSON or a wrong shape', async () => {
    expect(await readEmbeddedPageText(await pdfWith({ name: 'other.json', body: '{"pages":{"1":"x"}}' }))).toBeUndefined();
    expect(await readEmbeddedPageText(await pdfWith({ name: PAGE_TEXT_ATTACHMENT, body: 'not json' }))).toBeUndefined();
    expect(await readEmbeddedPageText(await pdfWith({ name: PAGE_TEXT_ATTACHMENT, body: '{"pages":[1,2]}' }))).toBeUndefined();
  });

  it('ignores non-numeric page keys and non-string values', async () => {
    const out = await readEmbeddedPageText(await pdfWith({ name: PAGE_TEXT_ATTACHMENT, body: JSON.stringify({ pages: { '1': 'ক', x: 'খ', '2': 5 } }) }));
    expect(out?.pages).toEqual({ '1': 'ক' });
  });
});
