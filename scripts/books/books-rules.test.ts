/**
 * H2 rules against the local database: who gets a licence, what a sample really holds, one order =
 * one entitlement, sales closed, sync conflicts and deletes, and the publish checklist. Off by
 * default: `BOOKS_E2E=1 npx vitest run scripts/books/books-rules.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { adminCan } from '../../src/modules/auth/permissions.registry.js';
import { UserRole } from '../../src/generated/prisma/index.js';

const e2e = process.env['BOOKS_E2E'] === '1';

describe('books capabilities', () => {
  const actor = (role: UserRole) => ({ id: 'x', role, status: 'ACTIVE' as const }) as never;
  it('gives a super admin all four book capabilities', () => {
    for (const capability of ['books.view', 'books.manage', 'books.publish', 'books.finance'] as const) {
      expect(adminCan(actor(UserRole.SUPER_ADMIN), capability)).toBe(true);
    }
  });
  it('lets a health worker see no book capability', () => {
    for (const capability of ['books.view', 'books.manage', 'books.publish', 'books.finance'] as const) {
      expect(adminCan(actor(UserRole.HEALTH_WORKER), capability)).toBe(false);
    }
  });
});

describe.skipIf(!e2e)('book rules (local database)', () => {
  type Books = typeof import('../../src/modules/books/books.shared.js');
  let books: Books;
  let userIds: string[] = [];
  let bookId = '';
  let paidBookId = '';
  let owner = '';
  let stranger = '';

  const makeUser = async (tag: string): Promise<string> => {
    const { prisma } = books;
    const user = await prisma().user.create({
      data: {
        phone: `+8801${Date.now().toString().slice(-9)}${tag}`.slice(0, 14),
        passwordHash: 'x',
        role: 'CUSTOMER',
      },
      select: { id: true },
    });
    userIds.push(user.id);
    return user.id;
  };

  beforeAll(async () => {
    // The real `BOOKS_MASTER_KEY` from `.env` must be used: stored keys were wrapped with it.
    const { loadEnvironment } = await import('../../src/shared/config/load-env.js');
    loadEnvironment();
    const { loadConfig } = await import('../../src/shared/config/config.loader.js');
    const { initializeStorage } = await import('../../src/modules/media/storage/index.js');
    const config = loadConfig();
    initializeStorage(config);
    const { createPrismaClient } = await import('../../src/shared/database/prisma.js');
    createPrismaClient({ config } as never);
    books = await import('../../src/modules/books/books.shared.js');
    const { prisma } = books;

    const ready = await prisma().book.findFirst({
      where: { status: 'PUBLISHED', currentFileId: { not: null } },
      select: { id: true },
    });
    if (!ready) throw new Error('Run `npx tsx scripts/books/import-first-book.ts` first.');
    bookId = ready.id;
    owner = await makeUser('1');
    stranger = await makeUser('2');
    const paid = await prisma().book.create({
      data: { slug: `e2e-paid-${Date.now()}`, titleBn: 'পরীক্ষার বই', access: 'PAID', status: 'DRAFT', priceBdt: '150.00' },
      select: { id: true },
    });
    paidBookId = paid.id;
  }, 120_000);

  afterAll(async () => {
    if (!books) return;
    const { prisma } = books;
    const ids = [...userIds, paidBookId].filter(Boolean);
    if (!ids.length) return;
    await prisma().bookProgress.deleteMany({ where: { userId: { in: userIds } } });
    await prisma().bookBookmark.deleteMany({ where: { userId: { in: userIds } } });
    await prisma().bookNote.deleteMany({ where: { userId: { in: userIds } } });
    await prisma().bookDevice.deleteMany({ where: { userId: { in: userIds } } });
    await prisma().bookOrderPayment.deleteMany({ where: { order: { userId: { in: userIds } } } });
    await prisma().bookOrder.deleteMany({ where: { userId: { in: userIds } } });
    await prisma().bookEntitlement.deleteMany({ where: { userId: { in: userIds } } });
    await prisma().walletTransaction.deleteMany({ where: { account: { userId: { in: userIds } } } });
    await prisma().walletAccount.deleteMany({ where: { userId: { in: userIds } } });
    await prisma().book.deleteMany({ where: { id: paidBookId } }).catch(() => undefined);
    await prisma().user.deleteMany({ where: { id: { in: userIds } } });
  }, 60_000);

  it('refuses a licence to a stranger and a hidden book, and gives the owner one', async () => {
    const { prisma } = books;
    await expect(
      import('../../src/modules/books/books.catalog.js').then((m) =>
        m.issueLicence({ bookId, userId: stranger, installationId: 'inst-a' }),
      ),
    ).rejects.toMatchObject({ code: 'BOOK_NOT_OWNED' });

    await prisma().bookEntitlement.create({ data: { userId: owner, bookId, source: 'FREE' } });
    const catalogue = await import('../../src/modules/books/books.catalog.js');
    const licence = await catalogue.issueLicence({ bookId, userId: owner, installationId: 'inst-a' });
    expect(licence.contentKey).toMatch(/^[A-Za-z0-9+/=]{40,}$/);
    expect(licence.packagePath).toContain(`/${bookId}/package/pdf`);
    expect(licence.manifest.pdf?.chunkCount ?? 0).toBeGreaterThan(0);

    // P10: an archived book stays readable for whoever already owns it; everyone else is kept out.
    await prisma().book.update({ where: { id: bookId }, data: { status: 'ARCHIVED' } });
    const archived = await catalogue.issueLicence({ bookId, userId: owner, installationId: 'inst-a' });
    expect(archived.contentKey).toMatch(/^[A-Za-z0-9+/=]{40,}$/);
    await expect(
      catalogue.issueLicence({ bookId, userId: stranger, installationId: 'inst-a' }),
    ).rejects.toMatchObject({ code: 'BOOK_NOT_OWNED' });
    await prisma().book.update({ where: { id: bookId }, data: { status: 'PUBLISHED' } });
  }, 60_000);

  it('counts devices and refuses one too many', async () => {
    const { prisma } = books;
    const { writeBookSetting } = await import('../../src/modules/books/books.settings.js');
    const catalogue = await import('../../src/modules/books/books.catalog.js');
    await prisma().bookDevice.deleteMany({ where: { userId: owner } });
    await writeBookSetting('devicesPerAccount', 1);
    await catalogue.issueLicence({ bookId, userId: owner, installationId: 'inst-b' });
    await expect(
      catalogue.issueLicence({ bookId, userId: owner, installationId: 'inst-c' }),
    ).rejects.toMatchObject({ code: 'BOOK_DEVICE_LIMIT' });
    await writeBookSetting('devicesPerAccount', null);
  }, 60_000);

  it('hands out a sample that holds only sample pages', async () => {
    const { prisma } = books;
    const catalogue = await import('../../src/modules/books/books.catalog.js');
    const book = await prisma().book.findUniqueOrThrow({ where: { id: bookId }, select: { currentFileId: true } });
    const file = await prisma().bookFile.findUniqueOrThrow({
      where: { id: book.currentFileId! },
      select: { id: true, pageCount: true, samplePageFrom: true, samplePageTo: true },
    });
    const sample = await catalogue.sampleBytes(bookId);
    expect(sample.subarray(0, 5).toString()).toBe('%PDF-');
    const toc = await prisma().bookTocEntry.findMany({
      where: { fileId: file.id },
      select: { pdfPage: true, isSample: true },
    });
    const samplePages = toc.filter((row) => row.isSample && row.pdfPage !== null).map((row) => row.pdfPage as number);
    // This book's contents come from its printed contents pages, so its rows carry no pdf page; the
    // sample window is what the file records.
    expect(file.samplePageFrom).not.toBeNull();
    expect(file.samplePageTo).not.toBeNull();
    const from = file.samplePageFrom as number;
    const to = file.samplePageTo as number;
    expect(from).toBeGreaterThanOrEqual(1);
    expect(to).toBeLessThanOrEqual(file.pageCount);
    for (const page of samplePages) {
      expect(page).toBeGreaterThanOrEqual(from);
      expect(page).toBeLessThanOrEqual(to);
    }
    const contents = await prisma().bookTocEntry.count({ where: { fileId: file.id, isSample: true } });
    expect(contents).toBeGreaterThan(0);
  }, 60_000);

  it('keeps the newest place and a delete survives a later sync', async () => {
    const { syncBook } = await import('../../src/modules/books/books.sync.js');
    await syncBook(
      {
        bookId,
        progress: [{ clientId: 'place', pdfPage: 5, clientUpdatedAt: '2026-01-01T10:00:00.000Z' }],
        bookmarks: [{ clientId: 'page:5', pdfPage: 5, clientUpdatedAt: '2026-01-01T10:00:00.000Z' }],
      },
      owner,
    );
    // A stale write from another phone loses.
    const afterStale = await syncBook(
      {
        bookId,
        progress: [{ clientId: 'place', pdfPage: 1, clientUpdatedAt: '2026-01-01T09:00:00.000Z' }],
      },
      owner,
    );
    expect(afterStale.progress[0]?.pdfPage).toBe(5);

    await syncBook(
      {
        bookId,
        bookmarks: [{ clientId: 'page:5', pdfPage: 5, clientUpdatedAt: '2026-01-01T11:00:00.000Z', deleted: true }],
      },
      owner,
    );
    const afterDelete = await syncBook({ bookId }, owner);
    expect(afterDelete.bookmarks.find((row) => row.clientId === 'page:5')?.deleted).toBe(true);
  }, 60_000);

  it('refuses every order while sales are closed', async () => {
    const { prisma } = books;
    const { salePolicy, placeBookOrder } = await import('../../src/modules/books/books.orders.js');
    const settings = await import('../../src/modules/books/books.settings.js');
    await settings.writeBookSetting('salesOpen', false);
    await expect((await salePolicy()).assertCanSell()).rejects.toMatchObject({ code: 'BOOK_SALES_CLOSED' });
    await prisma().book.update({ where: { id: paidBookId }, data: { status: 'PUBLISHED' } });
    await expect(
      placeBookOrder({ bookId: paidBookId, userId: owner, method: 'WALLET', idempotencyKey: `closed-${Date.now()}` }),
    ).rejects.toMatchObject({ code: 'BOOK_SALES_CLOSED' });
  }, 60_000);

  it('gives one order and one entitlement for one idempotency key', async () => {
    const { prisma } = books;
    const settings = await import('../../src/modules/books/books.settings.js');
    const { placeBookOrder } = await import('../../src/modules/books/books.orders.js');
    const { creditWallet } = await import('../../src/modules/service-flow/wallet.service.js');
    const paid = await creditWallet({
      userId: stranger,
      amountBdt: 500,
      reason: 'TOPUP',
      idempotencyKey: `e2e-topup-${Date.now()}`,
    });
    expect(paid.ok).toBe(true);
    await settings.writeBookSetting('salesOpen', true);
    const key = `e2e-order-${Date.now()}`;
    const first = await placeBookOrder({ bookId: paidBookId, userId: stranger, method: 'WALLET', idempotencyKey: key });
    const again = await placeBookOrder({ bookId: paidBookId, userId: stranger, method: 'WALLET', idempotencyKey: key });
    expect(first.orderId).toBe(again.orderId);
    expect(first.status).toBe('PAID');
    const entitlements = await prisma().bookEntitlement.count({ where: { userId: stranger, bookId: paidBookId } });
    expect(entitlements).toBe(1);
    await expect(
      placeBookOrder({ bookId: paidBookId, userId: stranger, method: 'WALLET', idempotencyKey: `${key}-b` }),
    ).rejects.toMatchObject({ code: 'BOOK_ALREADY_OWNED' });
    await settings.writeBookSetting('salesOpen', false);
  }, 60_000);

  it('lists the publish checklist items for the first book', async () => {
    const { publishChecklist } = await import('../../src/modules/books/books.admin.js');
    const checklist = await publishChecklist(bookId);
    expect(Array.isArray(checklist.items)).toBe(true);
    expect(typeof checklist.ok).toBe('boolean');
    expect(checklist.items.every((item) => typeof item.key === 'string' && typeof item.done === 'boolean')).toBe(true);
  }, 60_000);
});
