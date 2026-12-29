/**
 * Puts the correct page text inside a handbook PDF, so every upload route (admin form, importer, re-prepare) stores
 * correct Bengali search text. Run at the end of every book build:
 *
 *   npx tsx scripts/books/attach-pagetext.ts ../book/handbooks/<slug>            (writes <slug>.pdf in place)
 *   npx tsx scripts/books/attach-pagetext.ts ../book/handbooks/<slug> --out x.pdf (writes somewhere else)
 *   npx tsx scripts/books/attach-pagetext.ts ../book/handbooks/<slug> --check     (only reports, writes nothing)
 *
 * The pages themselves are not touched: only a file `pagetext.json` is attached. The printed result says how many
 * pages got text. The old pagetext.json next to the PDF is also written, as a fallback for the importer.
 */
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { PDFDocument } from 'pdf-lib';

import { PAGE_TEXT_ATTACHMENT, readEmbeddedPageText } from '../../src/modules/books/books.prepare.js';
import { buildPageText } from './pagetext-align.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = path.resolve(args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--out') ?? '');
  const outFlag = args.indexOf('--out');
  const check = args.includes('--check');
  const cfg = JSON.parse(await readFile(path.join(dir, 'book.config.json'), 'utf8')) as { slug: string };
  const pdfPath = path.join(dir, `${cfg.slug}.pdf`);
  const source = await readFile(pdfPath);

  const { sidecar, stats } = await buildPageText(dir, new Uint8Array(source));
  console.log(`${cfg.slug}: ${stats.pdfPages} pdf pages, ${stats.blocks} paragraphs, ${stats.anchors} anchors, ${stats.pagesWithText} pages with text`);
  if (stats.pagesWithText < stats.pdfPages * 0.5) throw new Error('Too few pages got text; refusing to attach (check book.config.json and the PDF).');
  if (check) return;

  const doc = await PDFDocument.load(source, { updateMetadata: false });
  const data = Buffer.from(JSON.stringify(sidecar), 'utf8');
  await doc.attach(data, PAGE_TEXT_ATTACHMENT, { mimeType: 'application/json', description: 'Correct page text for search' });
  const bytes = Buffer.from(await doc.save({ useObjectStreams: true }));

  const back = await readEmbeddedPageText(bytes);
  if (!back || Object.keys(back.pages).length !== Object.keys(sidecar.pages).length) throw new Error('Attachment did not read back; nothing written.');
  const check2 = await PDFDocument.load(bytes);
  if (check2.getPageCount() !== doc.getPageCount() || check2.getPageCount() !== stats.pdfPages) throw new Error('Page count changed; nothing written.');

  const target = outFlag >= 0 ? path.resolve(args[outFlag + 1]!) : pdfPath;
  const tmp = `${target}.tmp`;
  await writeFile(tmp, bytes);
  await rename(tmp, target);
  await writeFile(path.join(dir, 'pagetext.json'), JSON.stringify(sidecar), 'utf8').catch(() => undefined);
  console.log(`attached ${Object.keys(back.pages).length} pages of text → ${target} (${bytes.length} bytes)`);
}

main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
