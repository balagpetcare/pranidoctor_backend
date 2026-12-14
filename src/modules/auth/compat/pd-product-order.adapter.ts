import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import {
  getPdProduct,
  listMainPriceRows,
} from '../../feed-formulation/service/feed-store.prisma.js';

type Ctx = { params: Promise<{ id: string }> };

/** Selling price of 1 kg: the admin's confirmed price for engine products, else the product's default. */
export async function pdSellPricePerKg(
  code: string
): Promise<{ sellTkPerKg: number; packSizesKg: number[]; nameBn: string } | null> {
  const r = await getPdProduct(code);
  if (!r || r.archived || r.status !== 'ACTIVE') return null;
  const rows = r.engineLinked ? await listMainPriceRows(undefined) : [];
  const row = rows.find((i) => i.ingredientCode === r.code && i.regionKey === '');
  const sell = row ? Number(row.priceBdtPerKg) : r.defaultPriceTkPerKg;
  return { sellTkPerKg: sell, packSizesKg: r.packSizesKg, nameBn: r.nameBn };
}

export const packPriceTk = (sellTkPerKg: number, kg: number): number =>
  Math.round(sellTkPerKg * kg);

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

const orderSchema = z
  .object({
    packKg: z.number().positive().max(1000),
    quantity: z.number().int().min(1).max(100),
    contactName: z.string().trim().min(2).max(120),
    contactPhone: z.string().trim().min(6).max(32),
    address: z.string().trim().min(5).max(400),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** POST /api/mobile/feed/pd-products/:id/order — the farmer asks for a pack; the team calls back. */
export async function handleMobilePdOrderCreate(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const code = (await ctx.params).id;
  const p = orderSchema.safeParse(await body(request));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'নাম, ফোন ও ঠিকানা সঠিকভাবে লিখুন', 422);
  const info = await pdSellPricePerKg(code);
  if (!info) return jsonError('NOT_FOUND', 'পণ্যটি পাওয়া যায়নি', 404);
  if (!info.packSizesKg.includes(p.data.packKg))
    return jsonError('VALIDATION_ERROR', 'এই প্যাক সাইজ পাওয়া যায় না', 422);
  const unit = packPriceTk(info.sellTkPerKg, p.data.packKg);
  const prisma = getPrisma();
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  let order = null;
  for (let attempt = 0; attempt < 5 && !order; attempt++) {
    const orderNo = `PD-${ymd}-${Math.floor(1000 + Math.random() * 9000)}`;
    try {
      order = await prisma.pdProductOrder.create({
        data: {
          orderNo,
          userId: auth.ctx.userId,
          customerProfileId: auth.ctx.customerProfileId,
          productCode: code,
          productNameBn: info.nameBn,
          packKg: p.data.packKg,
          quantity: p.data.quantity,
          unitPriceTk: unit,
          totalTk: unit * p.data.quantity,
          contactName: p.data.contactName,
          contactPhone: p.data.contactPhone,
          address: p.data.address,
          note: p.data.note ?? null,
        },
      });
    } catch {
      order = null; // order number clash: try another
    }
  }
  if (!order) return jsonError('SERVER_ERROR', 'অর্ডার জমা হয়নি, আবার চেষ্টা করুন', 500);
  return jsonOk({
    order: { orderNo: order.orderNo, totalTk: Number(order.totalTk), status: order.status },
  });
}

/** GET /api/mobile/feed/pd-orders — the signed-in farmer's own product-order history. */
export async function handleMobilePdOrders(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const rows = await getPrisma().pdProductOrder.findMany({
    where: { userId: auth.ctx.userId },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return jsonOk({
    items: rows.map((o) => ({
      orderNo: o.orderNo,
      productCode: o.productCode,
      productNameBn: o.productNameBn,
      packKg: Number(o.packKg),
      quantity: o.quantity,
      totalKg: Number(o.packKg) * o.quantity,
      unitPriceTk: Number(o.unitPriceTk),
      totalTk: Number(o.totalTk),
      status: o.status,
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
      address: o.address,
    })),
  });
}

const STATUSES = ['NEW', 'CONFIRMED', 'DELIVERED', 'CANCELLED'] as const;

/** GET /api/admin/pd-products/orders?status=&q= */
export async function handleAdminPdOrdersList(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const u = new URL(request.url);
  const st = u.searchParams.get('status') ?? '';
  const q = (u.searchParams.get('q') ?? '').trim().slice(0, 60);
  const prisma = getPrisma();
  const where = {
    ...((STATUSES as readonly string[]).includes(st) ? { status: st } : {}),
    ...(q
      ? {
          OR: [
            { orderNo: { contains: q, mode: 'insensitive' as const } },
            { contactName: { contains: q, mode: 'insensitive' as const } },
            { contactPhone: { contains: q } },
            { productNameBn: { contains: q } },
          ],
        }
      : {}),
  };
  const [rows, counts] = await Promise.all([
    prisma.pdProductOrder.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.pdProductOrder.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  return jsonOk({
    items: rows.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      productCode: o.productCode,
      productNameBn: o.productNameBn,
      packKg: Number(o.packKg),
      quantity: o.quantity,
      unitPriceTk: Number(o.unitPriceTk),
      totalTk: Number(o.totalTk),
      contactName: o.contactName,
      contactPhone: o.contactPhone,
      address: o.address,
      note: o.note,
      status: o.status,
      adminNote: o.adminNote,
      createdAt: o.createdAt.toISOString(),
    })),
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
  });
}

const updateSchema = z
  .object({
    id: z.string().min(1),
    status: z.enum(STATUSES),
    adminNote: z.string().trim().max(500).optional(),
  })
  .strict();

/** PUT /api/admin/pd-products/orders — move an order to a new status. */
export async function handleAdminPdOrderUpdate(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = updateSchema.safeParse(await body(request));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const prisma = getPrisma();
  const found = await prisma.pdProductOrder.findUnique({
    where: { id: p.data.id },
    select: { id: true },
  });
  if (!found) return jsonError('NOT_FOUND', 'অর্ডার পাওয়া যায়নি', 404);
  await prisma.pdProductOrder.update({
    where: { id: p.data.id },
    data: {
      status: p.data.status,
      ...(p.data.adminNote !== undefined ? { adminNote: p.data.adminNote || null } : {}),
    },
  });
  return jsonOk({ ok: true });
}
