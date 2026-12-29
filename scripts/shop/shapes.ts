/**
 * Dumps one real response per shop route shape to JSON, so the Flutter models are written against
 * what the server actually sends instead of against the document.
 *
 * Read-only: it calls only GET routes plus `POST /cart/quote` with a variant picked from the list.
 * Run: npx tsx scripts/shop/shapes.ts [outFile]
 */
import { writeFileSync } from 'node:fs';

import { prisma } from '../../src/compat/legacy-prisma.js';
import { signMobileCustomerToken } from '../../src/modules/auth/tokens/mobile-jwt.js';

const base = (process.argv[3] ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const out = process.argv[2] ?? 'reports/api-samples.json';

let token = '';

async function get(path: string, withAuth = true): Promise<unknown> {
  const res = await fetch(`${base}/api/mobile/shop${path}`, {
    headers: {
      accept: 'application/json',
      ...(withAuth && token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  return body['data'] ?? body['error'] ?? body;
}

async function post(path: string, body: unknown): Promise<unknown> {
  const res = await fetch(`${base}/api/mobile/shop${path}`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  return parsed['data'] ?? parsed['error'] ?? parsed;
}

async function main(): Promise<void> {
  const user = await prisma.user.findFirst({
    where: { role: 'CUSTOMER', status: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
    select: { id: true, phone: true },
  });
  if (!user) throw new Error('no active CUSTOMER row to sign a token for');
  const session = await prisma.userSession.create({
    data: {
      userId: user.id,
      channel: 'MOBILE',
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() + 86_400_000),
    },
    select: { id: true },
  });
  token = await signMobileCustomerToken(user.id, session.id);

  const products = (await get('/products')) as { items?: Array<Record<string, unknown>> };
  const first = products.items?.[0] ?? {};
  const kind = String(first['kind'] ?? 'PRODUCT');
  const id = String(first['id'] ?? '');
  const variantId = String(first['variantId'] ?? '');

  const samples: Record<string, unknown> = {
    home: await get('/home'),
    departments: await get('/departments'),
    search: await get('/search?q=%E0%A6%96'),
    products: await get('/products'),
    filters: await get('/filters'),
    productDetail: id ? await get(`/products/${kind}/${encodeURIComponent(id)}`) : null,
    reviews: id ? await get(`/products/${kind}/${encodeURIComponent(id)}/reviews`) : null,
    questions: id ? await get(`/products/${kind}/${encodeURIComponent(id)}/questions`) : null,
    quote: variantId
      ? await post('/cart/quote', { items: [{ kind, variantId, quantity: 1 }] })
      : null,
    orders: await get('/orders?tab=all'),
    overview: await get('/overview'),
    addresses: await get('/addresses'),
    wishlist: await get('/wishlist'),
    coupons: await get('/coupons?subtotal=500'),
    prescriptions: await get('/prescriptions'),
    returns: await get('/returns'),
    areas: await get('/areas?level=division'),
    ratings: await post('/ratings', { kind, ids: id ? [id] : [] }),
    stockLegend: await get('/stock-legend'),
  };

  const orders = samples['orders'] as { items?: Array<{ id?: string }> } | null;
  const orderId = orders?.items?.[0]?.id;
  samples['orderDetail'] = orderId ? await get(`/orders/${encodeURIComponent(orderId)}`) : null;

  writeFileSync(out, JSON.stringify(samples, null, 2), 'utf8');
  console.log(`wrote ${out} (${Object.keys(samples).length} shapes)`);
  process.exit(0);
}

void main();
