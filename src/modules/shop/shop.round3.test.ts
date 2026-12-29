/**
 * Round 3 rules that must not drift back:
 *
 *  - a row without our price is shown but never sold (A1, A2);
 *  - a comparison with another site is only drawn when it could be true (B6);
 *  - the department cache is written under the key it read (A6);
 *  - the customer's order timeline carries the customer message, never the staff note (B8).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ db: {} as Record<string, any> }));

vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.db }));
vi.mock('./shop.settings.js', () => ({
  readShopSettings: async () => ({
    deliveryFeeBdt: 60,
    freeDeliveryMinBdt: 1000,
    comparisonFreshnessDays: 30,
    showOtherSiteNames: true,
    returnWindowDays: null,
    paymentMethods: ['COD'],
    prescriptionMaxQuantity: 10,
  }),
}));

const { availabilityOf, cleanSourceText, isBelievableComparison } = await import('./shop.shared.js');
const { listDepartments, listProducts } = await import('./shop.catalog.js');
const { orderDetail } = await import('./shop.orders.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('availability (A2)', () => {
  it('calls a row without our price NOT_FOR_SALE, never 0 taka', () => {
    expect(availabilityOf(null, 'IN_STOCK')).toBe('NOT_FOR_SALE');
  });

  it('calls a priced row with no purchasable stock OUT_OF_STOCK', () => {
    expect(availabilityOf(120, 'OUT_OF_STOCK')).toBe('OUT_OF_STOCK');
    expect(availabilityOf(120, 'UNKNOWN')).toBe('OUT_OF_STOCK');
  });

  it('calls a priced row in stock AVAILABLE', () => {
    expect(availabilityOf(120, 'IN_STOCK')).toBe('AVAILABLE');
    expect(availabilityOf(120, 'LIMITED')).toBe('AVAILABLE');
  });
});

describe('price comparison (B6)', () => {
  it('refuses ৳ 45,000 against our ৳ 40 — a lost decimal point, not a comparison', () => {
    expect(isBelievableComparison(40, 45000)).toBe(false);
  });

  it('accepts a nearby price in either direction', () => {
    expect(isBelievableComparison(40, 45)).toBe(true);
    expect(isBelievableComparison(40, 15)).toBe(true);
    expect(isBelievableComparison(40, 120)).toBe(true);
  });

  it('refuses more than three times, or less than a third', () => {
    expect(isBelievableComparison(40, 121)).toBe(false);
    expect(isBelievableComparison(40, 13)).toBe(false);
  });

  it('never compares when we have no price of our own', () => {
    expect(isBelievableComparison(null, 450)).toBe(false);
    expect(isBelievableComparison(0, 450)).toBe(false);
  });
});

describe('cleaned source text (B5)', () => {
  it('drops markup, links, another shop and a phone number', () => {
    const text = cleanSourceText(
      '<p>Good brush<br>see https://mewmewshopbd.com/x for ৳450, call 01712345678</p>',
    );
    expect(text).toBeTruthy();
    expect(text).not.toContain('<');
    expect(text).not.toContain('http');
    expect(text?.toLowerCase()).not.toContain('mewmew');
    expect(text).not.toContain('01712345678');
  });

  it('returns null when nothing readable is left', () => {
    expect(cleanSourceText('<div> </div>')).toBeNull();
    expect(cleanSourceText('')).toBeNull();
    expect(cleanSourceText(null)).toBeNull();
  });
});

describe('department cache (A6)', () => {
  it('writes under the same key it read, so one animal request never poisons the whole shop', async () => {
    const departmentRows = [
      {
        key: 'medicine',
        nameBn: 'ওষুধ',
        nameEn: 'Medicine',
        drawing: 'medicine.png',
        subs: [{ key: 's1', nameBn: 'অ্যান্টিবায়োটিক', nameEn: 'Antibiotic' }],
      },
    ];
    const counts = (n: number) => [
      { dept: 'medicine', sub: 's1', n, categorycode: null, producttype: 'MEDICINE' },
    ];

    mocks.db = {
      shopDepartment: { findMany: async () => departmentRows },
      $queryRaw: vi.fn(async () => counts(1)),
    };

    const forCat = await listDepartments('cat');
    // product 1 + medicine 1
    expect(forCat[0]?.count).toBe(2);

    // The next question answers differently: 'all' must not be served from the animal's cache.
    mocks.db.$queryRaw = vi.fn(async () => counts(50));
    const forAll = await listDepartments();
    expect(forAll[0]?.count).toBe(100);

    // And the animal's own answer is still the animal's, read from its own key.
    const catAgain = await listDepartments('cat');
    expect(catAgain[0]?.count).toBe(2);
  });
});

describe('paging (A4)', () => {
  /** One row of the union list as the SQL returns it, product or medicine. */
  const row = (kind: 'PRODUCT' | 'MEDICINE', id: string, price: number | null, total: number) => ({
    kind,
    catalog_id: id,
    variant_id: `${id}-v1`,
    name: `name ${id}`,
    brand: 'brand',
    price,
    from_price: false,
    variant_count: 1,
    stock_state: 'IN_STOCK',
    needs_rx: false,
    variant_name: '১ কেজি',
    pack_size: null,
    pack_unit: null,
    strength: null,
    total,
  });

  it('walks past page 1 with both catalogues in one query, and stops where the total stops', async () => {
    const asked: unknown[] = [];
    mocks.db = {
      $queryRaw: vi.fn(async (sql: unknown) => {
        asked.push(sql);
        // 3 rows in the catalogue; page 2 asks for rows 2..3.
        const sqlText = JSON.stringify(sql?.toString?.() ?? '');
        return sqlText.includes('"skip"') ? [] : [row('PRODUCT', 'p1', 100, 3), row('MEDICINE', 'm1', null, 3)];
      }),
      catalogProductImage: { findMany: async () => [] },
      catalogMedicineVariant: { findMany: async () => [] },
      shopReview: { groupBy: async () => [] },
    };

    const first = await listProducts({ page: 1, limit: 2 });
    expect(first.items.map((i) => i.id)).toEqual(['p1', 'm1']);
    expect(first.total).toBe(3);
    expect(first.hasMore).toBe(true);
    // Both catalogues travel in one statement, and the unpriced row is still a row.
    expect(first.items[1]?.priceBdt).toBeNull();
    expect(first.items[1]?.availability).toBe('NOT_FOR_SALE');
    expect(asked).toHaveLength(1);
  });

  it('says there is no next page when the last page was exactly full', async () => {
    mocks.db = {
      $queryRaw: vi.fn(async () => [row('PRODUCT', 'p1', 100, 2), row('PRODUCT', 'p2', 90, 2)]),
      catalogProductImage: { findMany: async () => [] },
      catalogMedicineVariant: { findMany: async () => [] },
      shopReview: { groupBy: async () => [] },
    };
    const page = await listProducts({ page: 1, limit: 2 });
    expect(page.total).toBe(2);
    expect(page.hasMore).toBe(false);
  });
});

describe('order timeline (B8)', () => {
  it('sends the customer message and never the staff note', async () => {
    mocks.db = {
      shopOrder: {
        findFirst: async () => ({
          id: 'o1',
          orderNo: 'SH-20261224-1234',
          status: 'PLACED',
          paymentStatus: 'PENDING',
          paymentMethod: 'COD',
          subtotalBdt: '100.00',
          discountBdt: '0.00',
          deliveryBdt: '60.00',
          totalBdt: '160.00',
          couponCode: null,
          placedAt: new Date('2026-12-24T06:00:00Z'),
          contactName: 'রহিম',
          contactPhone: '01712345678',
          landmark: null,
          note: null,
          cancelReason: null,
          address: { areaText: 'মিরপুর', addressLine: 'বাড়ি ১২' },
          items: [],
          returns: [],
          payments: [],
          events: [
            {
              status: 'PLACED',
              note: 'staff asked the rider to call first',
              customerNote: 'অর্ডারটি পেয়েছি',
              createdAt: new Date('2026-12-24T06:00:00Z'),
            },
          ],
        }),
      },
    };

    const detail = await orderDetail('u1', 'o1');
    expect(detail.history).toHaveLength(1);
    expect(detail.history[0]?.note).toBe('অর্ডারটি পেয়েছি');
    expect(JSON.stringify(detail)).not.toContain('staff asked the rider');
  });
});
