/**
 * Outage behaviour: run with MinIO STOPPED (expects accurate 503 code), then started (expects success).
 *   npx tsx scripts/dev/e2e-storage-outage.ts
 */
import sharp from 'sharp';
import { prisma } from '../../src/legacy/web/lib/prisma.js';
import { signMobileCustomerToken } from '../../src/modules/auth/tokens/mobile-jwt.js';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3010';
const user = await prisma.user.findUniqueOrThrow({ where: { email: 'e2e-partner@example.test' } });
const doc = await prisma.doctorProfile.findUniqueOrThrow({ where: { userId: user.id } });
const off = await prisma.providerServiceOffering.findFirstOrThrow({ where: { providerId: doc.id, title: 'E2E checkup' }, orderBy: { createdAt: 'desc' } });
const token = await signMobileCustomerToken(user.id);
const buf = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 5, g: 5, b: 5 } } }).png().toBuffer();
const form = new FormData();
form.append('file', new File([new Uint8Array(buf)], 'o.png', { type: 'image/png' }));
const t0 = Date.now();
const res = await fetch(`${BASE}/api/mobile/partner/services/${off.id}/images`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
const body = await res.text();
console.log(JSON.stringify({ status: res.status, ms: Date.now() - t0, body: body.slice(0, 220) }));
await prisma.$disconnect?.();
process.exit(0);
