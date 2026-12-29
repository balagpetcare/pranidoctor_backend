import { loadEnvironment } from '../../src/shared/config/load-env.ts';
import { loadConfig } from '../../src/shared/config/index.ts';
import { createPrismaClient, disconnectPrisma } from '../../src/shared/database/prisma.ts';
import { prisma } from '../../src/modules/books/books.shared.ts';

loadEnvironment();
createPrismaClient({ config: loadConfig() });

async function main() {
  const b = await prisma().book.findFirst({ where: { slug: 'gabhi-palon' }, include: { files: true } });
  console.log(JSON.stringify({ id: b?.id, currentFileId: b?.currentFileId, files: b?.files.map((f) => ({ id: f.id, status: f.status, textStatus: f.textStatus })) }));
  if (b?.currentFileId) for (const pdfPage of [5, 18, 29]) {
    const r = await prisma().bookPageText.findFirst({ where: { fileId: b.currentFileId, pdfPage } });
    console.log(pdfPage, JSON.stringify({ text: r?.text?.slice(0, 500), nfc: r?.text === r?.text?.normalize('NFC'), source: r?.source }));
  }
  await disconnectPrisma();
}
void main();
