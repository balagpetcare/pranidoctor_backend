/**
 * The mirror property, proven against a real database: a record that the admin panel
 * publishes is a record the public projection returns, and a record whose source data
 * fails a rule disappears from the public projection again.
 *
 * Everything runs inside a transaction that is deliberately rolled back, so the database
 * is left exactly as it was found. Opt in with SHOWCASE_IT_DATABASE_URL (local only).
 */
import { randomUUID } from 'node:crypto';

import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaClient, type Prisma } from '../../generated/prisma/index.js';

import { listCandidates, writePublication } from './public-showcase.admin.repository.js';
import { listPublicItems } from './public-showcase.repository.js';

const url = process.env['SHOWCASE_IT_DATABASE_URL']?.trim() ?? '';
const parsed = url ? new URL(url) : null;
if (parsed && !['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
  throw new Error('Showcase integration requires a local database.');
}

class Rollback extends Error {}

describe.skipIf(!parsed)('public showcase publication on PostgreSQL', () => {
  // Built straight from the URL: the application config factory also demands JWT
  // secrets this suite has no business knowing.
  const pool = parsed ? new Pool({ connectionString: url, max: 4 }) : null;
  let db: PrismaClient;

  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg(pool!) });
  }, 30000);

  afterAll(async () => {
    await db.$disconnect();
    await pool?.end();
  });

  /** Runs `fn` in a transaction that always aborts, then hands back its result. */
  async function rolledBack<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    let result!: T;
    await db
      .$transaction(
        async (tx) => {
          result = await fn(tx);
          throw new Rollback();
        },
        { timeout: 30000 },
      )
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
    return result;
  }

  const one = async (tx: Prisma.TransactionClient, id: string) => {
    const { items } = await listCandidates(tx, 'station', 'bn', { ids: [id], page: 1, limit: 1 });
    const row = items[0];
    if (!row) throw new Error(`station candidate ${id} not found`);
    return row;
  };

  it('publishes a verified station into the public projection, and withdraws it again', async () => {
    const stations = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "SemenProvider" ORDER BY id LIMIT 1`;
    expect(stations.length).toBe(1);
    const stationId = stations[0]!.id;
    const token = `IT-STATION-${randomUUID()}`;

    const findings = await rolledBack(async (tx) => {
      await tx.$executeRaw`UPDATE "SemenProvider"
        SET name = ${token}, "nameBn" = ${token}, "verificationStatus" = 'UNVERIFIED', "isActive" = true
        WHERE id = ${stationId}`;
      await tx.$executeRaw`DELETE FROM "PublicStationListing" WHERE "semenProviderId" = ${stationId}`;

      const unverified = await one(tx, stationId);
      await tx.$executeRaw`UPDATE "SemenProvider" SET "verificationStatus" = 'OFFICIAL' WHERE id = ${stationId}`;
      const verified = await one(tx, stationId);

      await writePublication(tx, 'station', stationId, 'publish', {
        locale: 'bn', authorDisplayName: '', reviewerDisplayName: '',
      });
      const published = await one(tx, stationId);
      const publicAfterPublish = await listPublicItems(
        { locale: 'bn', types: ['station'], q: token, page: 1, limit: 5 },
        tx,
      );

      // A source record that stops qualifying must leave the website on its own.
      await tx.$executeRaw`UPDATE "SemenProvider" SET "verificationStatus" = 'UNVERIFIED' WHERE id = ${stationId}`;
      const downgraded = await one(tx, stationId);
      const publicAfterDowngrade = await listPublicItems(
        { locale: 'bn', types: ['station'], q: token, page: 1, limit: 5 },
        tx,
      );

      await tx.$executeRaw`UPDATE "SemenProvider" SET "verificationStatus" = 'OFFICIAL' WHERE id = ${stationId}`;
      await writePublication(tx, 'station', stationId, 'unpublish', {
        locale: 'bn', authorDisplayName: '', reviewerDisplayName: '',
      });
      const withdrawn = await one(tx, stationId);
      const publicAfterWithdraw = await listPublicItems(
        { locale: 'bn', types: ['station'], q: token, page: 1, limit: 5 },
        tx,
      );

      return {
        unverified, verified, published, downgraded, withdrawn,
        publicAfterPublish, publicAfterDowngrade, publicAfterWithdraw,
      };
    });

    // Blocked before verification: the record itself has to change first.
    expect(findings.unverified.sourceBlockers).toContain('PROVIDER_UNVERIFIED');
    expect(findings.unverified.blockers).toContain('STATION_LISTING_MISSING');
    expect(findings.unverified.publishable).toBe(false);
    expect(findings.unverified.live).toBe(false);

    // Verified but not published: publishable, and the only thing left is the listing.
    expect(findings.verified.sourceBlockers).toEqual([]);
    expect(findings.verified.publishable).toBe(true);
    expect(findings.verified.live).toBe(false);

    // Published: no blocker at all, and the website really returns it.
    expect(findings.published.blockers).toEqual([]);
    expect(findings.published.live).toBe(true);
    expect(findings.published.listed).toBe(true);
    expect(findings.published.publishedAt).toBeInstanceOf(Date);
    expect(findings.publicAfterPublish.total).toBe(1);
    expect(findings.publicAfterPublish.items[0]?.title).toBe(findings.published.title);

    // The website stops rendering it without anyone touching the listing row.
    expect(findings.downgraded.sourceBlockers).toContain('PROVIDER_UNVERIFIED');
    expect(findings.downgraded.live).toBe(false);
    expect(findings.publicAfterDowngrade.total).toBe(0);

    expect(findings.withdrawn.live).toBe(false);
    expect(findings.withdrawn.listed).toBe(true);
    expect(findings.publicAfterWithdraw.total).toBe(0);
  });

  it('publishes an eligible product, creating the listing it needs', async () => {
    const products = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "CatalogProduct"
      WHERE "isActive" AND "archivedAt" IS NULL AND NOT "needsReview"
      ORDER BY id LIMIT 1`;
    expect(products.length).toBe(1);
    const productId = products[0]!.id;
    const token = `IT-PRODUCT-${randomUUID()}`;

    const findings = await rolledBack(async (tx) => {
      await tx.$executeRaw`UPDATE "CatalogProduct" SET "nameEn" = ${token} WHERE id = ${productId}`;
      await tx.$executeRaw`DELETE FROM "PublicProductListing" WHERE "productId" = ${productId}`;

      const before = await listCandidates(tx, 'product', 'bn', { ids: [productId], page: 1, limit: 1 });
      await writePublication(tx, 'product', productId, 'publish', {
        locale: 'bn', authorDisplayName: '', reviewerDisplayName: '',
      });
      const after = await listCandidates(tx, 'product', 'bn', { ids: [productId], page: 1, limit: 1 });
      const published = await listPublicItems(
        { locale: 'bn', types: ['product'], q: token, page: 1, limit: 5 },
        tx,
      );
      return { before: before.items[0]!, after: after.items[0]!, published };
    });

    expect(findings.before.listed).toBe(false);
    expect(findings.before.sourceBlockers).toEqual([]);
    expect(findings.before.publishable).toBe(true);
    expect(findings.after.blockers).toEqual([]);
    expect(findings.after.live).toBe(true);
    expect(findings.published.total).toBe(1);
  });

  it('agrees with the source table count for bulls, which is empty today', async () => {
    const { total } = await listCandidates(db, 'bull', 'bn', { page: 1, limit: 1 });
    const bulls = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) AS count FROM "SemenBull"`;
    expect(total).toBe(Number(bulls[0]!.count));
  });
});
