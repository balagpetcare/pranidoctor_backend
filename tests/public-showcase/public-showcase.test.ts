import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock('../../src/shared/database/prisma.js', () => ({ getPrisma: () => ({ $queryRaw: queryRaw }) }));

import { listPublicItems } from '../../src/modules/public-showcase/public-showcase.repository.js';
import { publicListSchema, publicSearchSchema } from '../../src/modules/public-showcase/public-showcase.module.js';

beforeEach(() => { queryRaw.mockReset(); });

describe('public showcase', () => {
  it('validates pagination, types, locale and unknown fields', () => {
    expect(publicListSchema.parse({})).toEqual({ locale: 'bn', page: 1, limit: 15 });
    expect(publicListSchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(publicListSchema.safeParse({ areaId: '../private' }).success).toBe(false);
    expect(publicSearchSchema.safeParse({ q: 'x' }).success).toBe(false);
    expect(publicSearchSchema.safeParse({ q: 'care', types: 'guide,private' }).success).toBe(false);
    expect(publicSearchSchema.safeParse({ q: 'care', token: 'secret' }).success).toBe(false);
    expect(publicSearchSchema.parse({ q: 'care', types: 'guide,product' }).types).toEqual(['guide', 'product']);
  });

  it('binds search input and restricts the public projection', async () => {
    queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0n }]);
    const q = "x' OR 1=1 --";
    const result = await listPublicItems({ locale: 'bn', types: ['guide', 'product'], page: 1, limit: 15, q });
    expect(result).toEqual({ items: [], total: 0 });
    const sql = queryRaw.mock.calls[0]?.[0] as { sql: string; values: unknown[] };
    expect(sql.sql).not.toContain(q);
    expect(sql.values).toContain(q);
    expect(sql.sql).toContain('l."isApproved"');
    expect(sql.sql).toContain('p."updatedAt" <= l."reviewedAt"');
    expect(sql.sql).not.toContain('healthCertFileIds');
    expect(sql.sql).not.toContain('passwordHash');
    expect(sql.sql).not.toContain('pedigreeJson');
  });
});
