/**
 * /api/mobile/books — the customer router, mounted in `src/server.ts`.
 *
 * The same mobile JWT the rest of `/api/mobile` uses. Reads are open so a guest can browse and read
 * samples; anything personal needs the bearer token (C2, D2).
 */
import express, { type Request, type Response } from 'express';

import {
  bookById,
  bookDetail,
  bookToc,
  claimFreeBook,
  coverBytes,
  issueLicence,
  listBooks,
  listQueryOf,
  listReviews,
  packageRange,
  pageText,
  pinnedBooks,
  sampleBytes,
  searchBooks,
  authorPhotoBytes,
  subjectsWithCounts,
  writeReview,
  type ListQuery,
} from './books.catalog.js';
import { bookMediaBytes } from './books.admin.js';
import { bookPrice, listMyOrders, placeBookOrder, salePolicy, verifyBookPayment } from './books.orders.js';import { bodyObject, prisma, queryNumber, queryString, rateLimit, sendError, sendOk, BooksError } from './books.shared.js';
import { authorPage, forgetDevices, myBooks, setAuthorFollow, setFavorite, syncBook } from './books.sync.js';
import { UserRole, UserStatus } from '../../generated/prisma/index.js';
import { assertJwtSessionActive, touchJwtSession } from '../auth/session-guard.helper.js';
import { verifyMobileJwt } from '../auth/tokens/mobile-jwt.js';

const router = express.Router();

const param = (req: Request, key: string): string => {
  const raw = req.params[key];
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
};

function bearer(req: Request): string | null {
  return /^Bearer\s+(.+)$/i.exec(req.headers.authorization?.trim() ?? '')?.[1]?.trim() ?? null;
}

async function userIdFrom(req: Request): Promise<string> {
  const token = bearer(req);
  if (!token) throw new BooksError(401, 'UNAUTHORIZED', 'আবার লগইন করুন।');
  const payload = await verifyMobileJwt(token);
  if (!payload) throw new BooksError(401, 'UNAUTHORIZED', 'আবার লগইন করুন।');
  if ((await assertJwtSessionActive(payload, 'mobile')) === 'revoked') throw new BooksError(401, 'UNAUTHORIZED', 'আবার লগইন করুন।');
  const user = await prisma().user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, status: true } });
  if (!user || (user.role !== UserRole.CUSTOMER && user.role !== UserRole.SUPER_ADMIN && user.role !== UserRole.ADMIN) || user.status !== UserStatus.ACTIVE) {
    throw new BooksError(403, 'FORBIDDEN', 'এই কাজটি করার অনুমতি নেই।');
  }
  await touchJwtSession(payload);
  return user.id;
}

async function optionalUserId(req: Request): Promise<string | null> {
  if (!bearer(req)) return null;
  try {
    return await userIdFrom(req);
  } catch {
    return null;
  }
}

/**
 * P11: a book that is not published answers 404 on every public read (contents, reviews, price, sample,
 * cover) unless the caller already owns it. `bookById` still resolves hidden/draft rows, so this gate is
 * what stops a hidden or draft book leaking through a side route.
 */
async function ensureVisible(req: Request, id: string): Promise<void> {
  const book = await bookById(id);
  if (book.status === 'PUBLISHED') return;
  const userId = await optionalUserId(req);
  const owned = userId
    ? await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId: book.id } }, select: { active: true } })
    : null;
  if (!owned?.active) throw new BooksError(404, 'BOOK_NOT_FOUND', 'বইটি পাওয়া যায়নি।');
}

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (error) {
      sendError(res, error);
    }
  };
}

// ---------------------------------------------------------------------------
// Browsing
// ---------------------------------------------------------------------------

router.get(
  '/home',
  handle(async (req, res) => {
    const userId = await optionalUserId(req);
    const [newBooks, pinned, subjects, mine, policy] = await Promise.all([
      listBooks({ sort: 'new', limit: 12 }),
      pinnedBooks(),
      subjectsWithCounts(),
      userId ? myBooks(userId) : Promise.resolve([]),
      salePolicy(),
    ]);
    const continueRows = mine.filter((m) => m.progress && m.stillReadable).slice(0, 5);
    sendOk(res, {
      continueReading: continueRows,
      shelves: [
        { id: 'new', title: 'নতুন বই', books: newBooks.items },
        { id: 'pinned', title: 'বাছাই করা', books: pinned },
      ].filter((s) => s.books.length > 0),
      subjects: subjects.filter((s) => s.bookCount > 0),
      salesOpen: policy.payments.length > 0,
    });
  }),
);

router.get(
  '/subjects',
  handle(async (_req, res) => {
    sendOk(res, { items: await subjectsWithCounts() });
  }),
);

router.get(
  '/list',
  handle(async (req, res) => {
    sendOk(res, await listBooks(listQueryOf(req)));
  }),
);

router.get(
  '/search',
  handle(async (req, res) => {
    const q = queryString(req, 'q') ?? '';
    sendOk(res, await searchBooks(q, Math.min(30, queryNumber(req, 'limit') ?? 20)));
  }),
);

router.get(
  '/covers/:bookId',
  handle(async (req, res) => {
    await ensureVisible(req, param(req, 'bookId'));
    const bytes = await coverBytes(param(req, 'bookId'));
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(bytes);
  }),
);

// P7: a picture or rights document uploaded from the admin, served back as a real file.
router.get(
  '/media/:name',
  handle(async (req, res) => {
    const { bytes, contentType } = await bookMediaBytes(param(req, 'name'));
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000');
    res.end(bytes);
  }),
);

// P7: the author photo the import stored as a key, served as an image the app can open.
router.get(
  '/authors/:authorId/photo',
  handle(async (req, res) => {
    const bytes = await authorPhotoBytes(param(req, 'authorId'));
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(bytes);
  }),
);

router.get(
  '/authors/:id',
  handle(async (req, res) => {
    const userId = await optionalUserId(req);
    sendOk(res, await authorPage(param(req, 'id'), userId));
  }),
);

router.get(
  '/mine',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, { items: await myBooks(userId) });
  }),
);

router.get(
  '/orders',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, { items: await listMyOrders(userId) });
  }),
);

router.post(
  '/sync',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    const bookId = typeof body['bookId'] === 'string' ? body['bookId'] : '';
    if (!bookId) throw new BooksError(422, 'VALIDATION_ERROR', 'কোন বই, তা জানানো হয়নি।');
    const items = (key: string) => (Array.isArray(body[key]) ? (body[key] as never[]) : []);
    sendOk(
      res,
      await syncBook({ bookId, progress: items('progress'), bookmarks: items('bookmarks'), notes: items('notes') }, userId),
    );
  }),
);

router.post(
  '/devices/forget',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, await forgetDevices(userId));
  }),
);

// ---------------------------------------------------------------------------
// One book
// ---------------------------------------------------------------------------

router.get(
  '/:id',
  handle(async (req, res) => {
    const userId = await optionalUserId(req);
    const book = await bookById(param(req, 'id'));
    if (book.status !== 'PUBLISHED') {
      const owned = userId
        ? await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId: book.id } }, select: { active: true } })
        : null;
      if (!owned?.active) throw new BooksError(404, 'BOOK_NOT_FOUND', 'বইটি পাওয়া যায়নি।');
    }
    const detail = await bookDetail(book, userId);
    const policy = await salePolicy();
    sendOk(res, { ...detail, saleOpen: policy.payments.length > 0 });
  }),
);

router.get(
  '/:id/toc',
  handle(async (req, res) => {
    await ensureVisible(req, param(req, 'id'));
    const userId = await optionalUserId(req);
    sendOk(res, await bookToc(param(req, 'id'), userId));
  }),
);

router.get(
  '/:id/reviews',
  handle(async (req, res) => {
    await ensureVisible(req, param(req, 'id'));
    sendOk(res, { items: await listReviews(param(req, 'id')) });
  }),
);

router.post(
  '/:id/reviews',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    const review = await writeReview({
      bookId: param(req, 'id'),
      userId,
      stars: Number(body['stars']),
      tags: Array.isArray(body['tags']) ? (body['tags'] as string[]).map(String).slice(0, 6) : [],
      text: typeof body['text'] === 'string' ? body['text'].trim().slice(0, 2000) || null : null,
    });
    sendOk(res, { id: review.id, stars: review.stars }, 201);
  }),
);

router.get(
  '/:id/sample',
  handle(async (req, res) => {
    rateLimit(`sample:${req.ip ?? 'unknown'}`, 120, 60 * 60 * 1000);
    await ensureVisible(req, param(req, 'id'));
    const bytes = await sampleBytes(param(req, 'id'));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', 'inline; filename="sample.pdf"');
    res.end(bytes);
  }),
);

router.post(
  '/:id/claim',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    rateLimit(`claim:${userId}`, 60, 60 * 60 * 1000);
    const result = await claimFreeBook(param(req, 'id'), userId);
    sendOk(res, { bookId: result.entitlement.bookId, created: result.created });
  }),
);

router.post(
  '/:id/licence',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    const installationId = typeof body['installationId'] === 'string' ? body['installationId'].slice(0, 120) : '';
    if (!installationId) throw new BooksError(422, 'VALIDATION_ERROR', 'ডিভাইস আইডি নেই।');
    const licence = await issueLicence({ bookId: param(req, 'id'), userId, installationId });
    res.setHeader('Cache-Control', 'no-store');
    sendOk(res, licence);
  }),
);

router.get(
  '/:id/page/:page/text',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const page = Number(param(req, 'page'));
    if (!Number.isInteger(page) || page < 1) throw new BooksError(422, 'VALIDATION_ERROR', 'পাতা নম্বর সঠিক নয়।');
    res.setHeader('Cache-Control', 'no-store');
    sendOk(res, await pageText(param(req, 'id'), page, userId));
  }),
);

router.get(
  '/:id/package/:part',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const part = param(req, 'part');
    if (part !== 'pdf' && part !== 'text') throw new BooksError(422, 'VALIDATION_ERROR', 'অংশটি অজানা।');
    const range = await packageRange({
      bookId: param(req, 'id'),
      userId,
      part,
      ...(req.headers.range ? { range: req.headers.range } : {}),
    });
    res.status(range.partial ? 206 : 200);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(range.buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    if (range.partial) res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${range.total}`);
    res.end(range.buffer);
  }),
);

// ---------------------------------------------------------------------------
// Favourites, follows, paid orders
// ---------------------------------------------------------------------------

router.post(
  '/:id/favorite',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const on = bodyObject(req)['on'] !== false;
    sendOk(res, await setFavorite(userId, param(req, 'id'), on));
  }),
);

router.post(
  '/authors/:id/follow',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const on = bodyObject(req)['on'] !== false;
    sendOk(res, await setAuthorFollow(userId, param(req, 'id'), on));
  }),
);

router.get(
  '/:id/price',
  handle(async (req, res) => {
    await ensureVisible(req, param(req, 'id'));
    sendOk(res, await bookPrice(param(req, 'id')));
  }),
);

router.post(
  '/orders',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    const bookId = typeof body['bookId'] === 'string' ? body['bookId'] : '';
    const method = body['method'] === 'ONLINE' ? 'ONLINE' : 'WALLET';
    const idempotencyKey = typeof body['idempotencyKey'] === 'string' && body['idempotencyKey'].trim()
      ? body['idempotencyKey'].trim().slice(0, 120)
      : `book:${userId}:${bookId}:${Date.now()}`;
    sendOk(res, await placeBookOrder({ bookId, userId, method, idempotencyKey }), 201);
  }),
);

router.post(
  '/orders/:id/verify',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    const merchantTransactionId = typeof body['merchantTransactionId'] === 'string' ? body['merchantTransactionId'] : '';
    if (!merchantTransactionId) throw new BooksError(422, 'VALIDATION_ERROR', 'পেমেন্ট আইডি নেই।');
    sendOk(res, await verifyBookPayment(userId, param(req, 'id'), merchantTransactionId));
  }),
);

export { router as booksRouter };
export type { ListQuery };
