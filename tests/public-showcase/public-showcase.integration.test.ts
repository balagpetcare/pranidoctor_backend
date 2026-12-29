import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let client: Client;
vi.mock('../../src/shared/database/prisma.js', () => ({
  getPrisma: () => ({
    $queryRaw: async (sql: { text: string; values: unknown[] }) => (await client.query(sql.text, sql.values)).rows,
  }),
}));
import { guideCategories, listPublicItems } from '../../src/modules/public-showcase/public-showcase.repository.js';

const url = process.env['PUBLIC_SHOWCASE_TEST_URL'];
const enabled = process.env['PUBLIC_SHOWCASE_TEST_EPHEMERAL'] === '1' && Boolean(url);

describe.skipIf(!enabled)('public showcase on an isolated PostgreSQL instance', () => {
  beforeAll(async () => {
    const target = new URL(url!);
    if (target.hostname !== '127.0.0.1' || target.pathname !== '/prani_public_qa') {
      throw new Error('An isolated local QA database is required');
    }
    client = new Client({ connectionString: url });
    await client.connect();
    await client.query(`
      CREATE TABLE "ContentCategory" (id text PRIMARY KEY, slug text, "nameBn" text, "nameEn" text, "isActive" boolean);
      CREATE TABLE "ContentPost" (id text PRIMARY KEY, slug text, title text, summary text, body text,
        "coverImageUrl" text, "categoryId" text, "approvalStatus" text, "isPublished" boolean,
        "publishedAt" timestamp, "updatedAt" timestamp);
      CREATE TABLE "SemenProvider" (id text PRIMARY KEY, name text, "nameBn" text, "isActive" boolean, "verificationStatus" text);
      CREATE TABLE "SemenBull" (id text PRIMARY KEY, name text, code text, "breedId" text, "semenProviderId" text, status text, "needsHumanReview" boolean);
      CREATE TABLE "LivestockBreed" (id text PRIMARY KEY, "nameBn" text, "nameEn" text, "isActive" boolean);
      CREATE TABLE "CatalogProduct" (id text PRIMARY KEY, "nameBn" text, "nameEn" text, "categoryId" text,
        "isActive" boolean, "archivedAt" timestamp, "needsReview" boolean);
      CREATE TABLE "CatalogProductCategory" (id text PRIMARY KEY, code text, "nameBn" text, "nameEn" text, "isActive" boolean);
      CREATE TABLE "DoctorProfile" (id text PRIMARY KEY, "displayName" text, "providerStatus" text);
      CREATE TABLE "AiTechnicianProfile" (id text PRIMARY KEY, "displayName" text, "providerStatus" text, status text);
      CREATE TABLE "HealthWorkerProfile" (id text PRIMARY KEY, "displayName" text, "providerStatus" text);
      CREATE TABLE "DoctorProfileArea" ("doctorId" text, "areaId" text);
      CREATE TABLE "AiTechnicianProfileArea" ("aiTechnicianId" text, "areaId" text);
      CREATE TABLE "HealthWorkerProfileArea" ("healthWorkerId" text, "areaId" text);
    `);
    const migration = await readFile(new URL('../../prisma/migrations/20261221000000_public_showcase/migration.sql', import.meta.url), 'utf8');
    await client.query(migration);
    await client.query(`
      INSERT INTO "ContentCategory" VALUES ('cat', 'care', 'QA category', 'QA category', true);
      INSERT INTO "ContentPost" VALUES
        ('post', 'qa-guide', 'QA guide', 'QA summary', 'QA body', null, 'cat', 'APPROVED', true, now() - interval '2 days', now() - interval '2 days'),
        ('draft', 'qa-draft', 'Hidden guide', null, null, null, 'cat', 'DRAFT', false, null, now());
      INSERT INTO "PublicGuideListing" VALUES
        ('gl', 'post', 'bn', 'QA author', 'QA reviewer', now() - interval '1 day', true),
        ('dl', 'draft', 'bn', 'QA author', 'QA reviewer', now(), true);
      INSERT INTO "SemenProvider" VALUES ('sp', 'QA station', null, true, 'PARTNER'), ('hidden', 'Hidden station', null, true, 'UNVERIFIED');
      INSERT INTO "PublicStationListing" ("id", "semenProviderId", "areaId", "isApproved", "publishedAt")
        VALUES ('station', 'sp', 'area', true, now()), ('hidden-station', 'hidden', null, true, now());
      INSERT INTO "SemenBull" VALUES ('bull', 'QA bull', 'code', null, 'sp', 'APPROVED', false);
      INSERT INTO "PublicBullListing" ("id", "semenBullId", "isApproved", "publishedAt") VALUES ('bl', 'bull', true, now());
      INSERT INTO "CatalogProductCategory" VALUES ('pc', 'qa', 'QA category', 'QA category', true);
      INSERT INTO "CatalogProduct" VALUES ('prod', null, 'QA product', 'pc', true, null, false);
      INSERT INTO "PublicProductListing" ("id", "productId", "isApproved", "publishedAt") VALUES ('pl', 'prod', true, now());
      INSERT INTO "DoctorProfile" VALUES ('doc', 'QA doctor', 'ACTIVE'), ('inactive', 'Hidden doctor', 'INACTIVE');
      INSERT INTO "DoctorProfileArea" VALUES ('doc', 'area');
    `);
  });
  afterAll(async () => { if (client) await client.end(); });

  it('returns only approved public records and handles area, category and search filters', async () => {
    const base = { locale: 'bn' as const, page: 1, limit: 30 };
    const all = await listPublicItems({ ...base, types: ['guide', 'station', 'bull', 'product', 'provider'] });
    expect(all.total).toBe(5);
    expect(all.items.map(i => i.title)).not.toContain('Hidden guide');
    expect((await listPublicItems({ ...base, types: ['guide'], category: 'care' })).total).toBe(1);
    expect((await listPublicItems({ ...base, types: ['product'], category: 'qa' })).total).toBe(1);
    expect((await listPublicItems({ ...base, types: ['provider'], providerKind: 'DOCTOR', areaId: 'area' })).total).toBe(1);
    expect((await listPublicItems({ ...base, types: ['guide'], q: "' OR 1=1 --" })).total).toBe(0);
    expect(await guideCategories('bn')).toEqual([{ slug: 'care', name: 'QA category' }]);
    await client.query('UPDATE "ContentPost" SET "updatedAt" = now() WHERE id = $1', ['post']);
    expect((await listPublicItems({ ...base, types: ['guide'] })).total).toBe(0);
  });
});
