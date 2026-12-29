/**
 * Dev smoke test for the shop API: signs a real mobile token for a dev customer and walks every
 * shop route over HTTP, printing one line per call. Read-mostly; the write calls it makes are an
 * address, a wishlist entry and a quoted cart, all on the dev database only.
 *
 * Run: npx tsx scripts/shop/smoke.ts [baseUrl]
 */
import { prisma } from '../../src/compat/legacy-prisma.js';
import { signMobileCustomerToken } from '../../src/modules/auth/tokens/mobile-jwt.js';

const base = (process.argv[2] ?? process.env['SHOP_SMOKE_BASE'] ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
let failures = 0;
let token = '';

type Reply = { status: number; body: Record<string, unknown> | null };

async function call(method: string, path: string, body?: unknown, auth = true): Promise<Reply> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth && token) headers['authorization'] = `Bearer ${token}`;
  const res = await fetch(`${base}/api/mobile/shop${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    parsed = { raw: text.slice(0, 200) };
  }
  return { status: res.status, body: parsed };
}

function report(label: string, reply: Reply, expect: number, detail?: (body: Record<string, unknown>) => string): void {
  const ok = reply.status === expect;
  if (!ok) failures += 1;
  const data = reply.body?.['data'];
  const err = reply.body?.['error'];
  const extra = ok && detail && data && typeof data === 'object' ? detail(data as Record<string, unknown>) : '';
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${label} -> ${reply.status}${extra ? ` ${extra}` : ''}${
      ok ? '' : ` ${JSON.stringify(err ?? reply.body).slice(0, 240)}`
    }`,
  );
}

function count(body: Record<string, unknown>, key = 'items'): string {
  const value = body[key];
  return Array.isArray(value) ? `(${value.length} items)` : '';
}

async function main(): Promise<void> {
  const user = await prisma.user.findFirst({
    where: { role: 'CUSTOMER', status: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
    select: { id: true, phone: true },
  });
  if (!user) {
    console.log('FAIL no ACTIVE CUSTOMER user in the dev database; create one in the app first.');
    process.exit(1);
  }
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
  console.log(`customer ${user.id} (${user.phone ?? 'no phone'}), session ${session.id}`);
  console.log(`base ${base}`);

  const departments = await call('GET', '/departments', undefined, false);
  report('GET /departments (guest)', departments, 200, (b) => `${count(b)}`);

  report('GET /home (guest)', await call('GET', '/home', undefined, false), 200, (b) =>
    `${(b['departments'] as unknown[] | undefined)?.length ?? 0} depts, ${(b['shelves'] as unknown[] | undefined)?.length ?? 0} shelves`,
  );
  report('GET /home (auth)', await call('GET', '/home'), 200, (b) => (b['overview'] ? 'has overview' : 'no overview'));

  const key = (departments.body?.['data'] as { items?: Array<{ key: string }> } | undefined)?.items?.[0]?.key ?? 'medicine';
  report(`GET /departments/${key}`, await call('GET', `/departments/${key}`, undefined, false), 200, (b) => `${b['count']} items`);
  report('GET /departments/nope', await call('GET', '/departments/nope', undefined, false), 404);

  const list = await call('GET', '/products?limit=5&sort=price_asc', undefined, false);
  report('GET /products', list, 200, (b) => `${b['total']} total`);
  const first = (list.body?.['data'] as { items?: Array<{ kind: string; id: string }> } | undefined)?.items?.[0];

  if (first) {
    const detail = await call('GET', `/products/${first.kind}/${first.id}`, undefined, false);
    report(`GET /products/${first.kind}/${first.id}`, detail, 200, (b) => `${(b['variants'] as unknown[] | undefined)?.length ?? 0} variants`);
    report('GET .../reviews', await call('GET', `/products/${first.kind}/${first.id}/reviews`, undefined, false), 200, (b) => `${b['total'] ?? 0} reviews`);
    report('GET .../questions', await call('GET', `/products/${first.kind}/${first.id}/questions`, undefined, false), 200, count);
  }

  report('GET /filters', await call('GET', `/filters?department=${key}`, undefined, false), 200, (b) => `${(b['brands'] as unknown[] | undefined)?.length ?? 0} brands`);
  report('GET /search?q=ভিটামিন', await call('GET', `/search?q=${encodeURIComponent('ভিটামিন')}`, undefined, false), 200, (b) => `${(b['products'] as { total?: number } | undefined)?.total ?? 0} products`);
  report('GET /search?q=a (too short)', await call('GET', '/search?q=a', undefined, false), 422);
  report('GET /search/recent', await call('GET', '/search/recent'), 200, count);

  report('GET /areas?level=division', await call('GET', '/areas?level=division', undefined, false), 200, count);
  const divisions = (await call('GET', '/areas?level=division', undefined, false)).body?.['data'] as { items?: Array<{ id: string }> } | undefined;
  const divisionId = divisions?.items?.[0]?.id;
  if (divisionId) {
    const districts = await call('GET', `/areas?level=district&parentId=${divisionId}`, undefined, false);
    report('GET /areas?level=district', districts, 200, count);
    const districtId = (districts.body?.['data'] as { items?: Array<{ id: string }> } | undefined)?.items?.[0]?.id;
    if (districtId) {
      const upazilas = await call('GET', `/areas?level=upazila&parentId=${districtId}`, undefined, false);
      report('GET /areas?level=upazila', upazilas, 200, count);
      const upazilaId = (upazilas.body?.['data'] as { items?: Array<{ id: string }> } | undefined)?.items?.[0]?.id;
      if (upazilaId) report('GET /areas?level=union', await call('GET', `/areas?level=union&parentId=${upazilaId}`, undefined, false), 200, count);
    }
  }

  const addresses = await call('GET', '/addresses');
  report('GET /addresses', addresses, 200, count);
  const areaText = 'ঢাকা, মিরপুর';
  const created = await call('POST', '/addresses', {
    recipientName: 'Smoke Test',
    phone: '01712345678',
    areaText,
    addressLine: '১২৩/৪, পরীক্ষামূলক সড়ক',
    isDefault: false,
  });
  report('POST /addresses', created, 201, (b) => `phone masked as ${String(b['phoneMasked'])}`);
  const addressId = created.body?.['data'] as { id?: string } | undefined;

  if (first) {
    const variants = (await call('GET', `/products/${first.kind}/${first.id}`, undefined, false)).body?.['data'] as
      | { variants?: Array<{ id: string; priceBdt: number; available: boolean }> }
      | undefined;
    const variant = variants?.variants?.find((v) => v.priceBdt > 0) ?? variants?.variants?.[0];
    if (variant) {
      report('POST /wishlist', await call('POST', '/wishlist', { kind: first.kind, variantId: variant.id }), 201);
      report('POST /stock-alerts', await call('POST', '/stock-alerts', { kind: first.kind, variantId: variant.id }), 201);
      report('GET /wishlist', await call('GET', '/wishlist'), 200, count);
      report(
        'POST /cart/quote',
        await call('POST', '/cart/quote', { items: [{ kind: first.kind, variantId: variant.id, quantity: 2 }] }),
        200,
        (b) => `total ${String(b['totalBdt'])} delivery ${String(b['deliveryBdt'])}`,
      );
      if (addressId?.id) {
        const placed = await call('POST', '/orders', {
          items: [{ kind: first.kind, variantId: variant.id, quantity: 1 }],
          addressId: addressId.id,
          paymentMethod: 'COD',
          idempotencyKey: `smoke-${Date.now()}`,
        });
        report('POST /orders', placed, 201, (b) => `order ${String(b['orderNo'])} total ${String(b['totalBdt'])}`);
        const orderId = (placed.body?.['data'] as { orderId?: string } | undefined)?.orderId;
        if (orderId) {
          report('GET /orders', await call('GET', '/orders?tab=all'), 200, (b) => `${b['activeCount']} active`);
          report('GET /orders/:id', await call('GET', `/orders/${orderId}`), 200, (b) => `${String(b['status'])} ${(b['items'] as unknown[]).length} items`);
          report('POST /orders/:id/cancel', await call('POST', `/orders/${orderId}/cancel`, { reason: 'smoke test' }), 200, (b) => String(b['status']));
          report('POST /orders/:id/reorder', await call('POST', `/orders/${orderId}/reorder`), 200, (b) => `${(b['lines'] as unknown[]).length} lines`);
        }
      }
    }
  }

  report('GET /overview', await call('GET', '/overview'), 200, (b) => `${String(b['activeOrders'])} active, wallet ${String(b['walletBdt'])}`);
  report('GET /coupons', await call('GET', '/coupons?subtotal=1000'), 200, (b) => `${(b['usable'] as unknown[]).length} usable`);
  report('GET /prescriptions', await call('GET', '/prescriptions'), 200, count);
  report('GET /returns', await call('GET', '/returns'), 200, count);
  report('GET /stock-legend', await call('GET', '/stock-legend', undefined, false), 200, count);
  report('POST /ratings', await call('POST', '/ratings', { kind: first?.kind ?? 'PRODUCT', ids: first ? [first.catalogId] : [] }, false), 200, count);

  report('GET /addresses (no token)', await call('GET', '/addresses', undefined, false), 401);
  report('GET /orders (no token)', await call('GET', '/orders', undefined, false), 401);

  await prisma.userSession.delete({ where: { id: session.id } });
  console.log(failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.log('FAIL uncaught:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
