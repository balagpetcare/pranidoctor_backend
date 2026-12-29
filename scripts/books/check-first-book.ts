/** Prints what the app will see for the local test book, and whether a licence opens it. */
import { loadEnvironment } from '../../src/shared/config/load-env.js';

loadEnvironment();

import { loadConfig } from '../../src/shared/config/config.loader.js';
import { createLogger } from '../../src/shared/logger/logger.js';
import { createPrismaClient } from '../../src/shared/database/prisma.js';
import { initializeStorage } from '../../src/modules/media/storage/index.js';
import { bookToc, claimFreeBook, issueLicence, listBooks, packageRange, subjectsWithCounts } from '../../src/modules/books/books.catalog.js';

async function main(): Promise<void> {
  const config = loadConfig();
  createLogger(config);
  initializeStorage(config);
  createPrismaClient({ config } as never);
  const userId = 'local-test-user';

  const list = await listBooks({ limit: 20 });
  console.log('catalogue cards:', list.items.map((b) => `${b.slug} [${b.access}]`).join(', '));
  const subjects = await subjectsWithCounts();
  console.log('subjects with books:', subjects.filter((s) => s.bookCount > 0).map((s) => `${s.slug}=${s.bookCount}`).join(', '));
  const book = list.items[0];
  if (!book) return;
  const claimed = await claimFreeBook(book.id, userId);
  console.log('claimed:', claimed.created ? 'new entitlement' : 'already owned');
  const licence = await issueLicence({ bookId: book.id, userId, installationId: 'local-install' });
  console.log('licence: file', licence.fileId, 'v' + licence.version, 'pdf manifest', licence.manifest.pdf?.plainSize, 'text manifest', licence.manifest.text?.plainSize);
  const toc = await bookToc(book.id, userId);
  console.log('toc rows:', toc.entries.length, 'sample:', toc.entries.slice(0, 3).map((e) => `${e.title} p${e.printedPage}`).join(' | '));
  const pdf = await packageRange({ bookId: book.id, userId, part: 'pdf' });
  console.log('pdf range bytes:', pdf.buffer.length, 'of', pdf.total);
  const text = await packageRange({ bookId: book.id, userId, part: 'text' });
  console.log('text range bytes:', text.buffer.length, 'of', text.total);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { disconnectPrisma } = await import('../../src/lib/prisma.js');
    await disconnectPrisma().catch(() => undefined);
  });
