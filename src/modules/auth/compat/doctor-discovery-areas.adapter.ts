import { z } from 'zod';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';

export async function handleDiscoveryAreas(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const q = z.string().trim().min(2).max(80).safeParse(new URL(request.url).searchParams.get('q'));
  if (!q.success) return jsonError('VALIDATION_ERROR', 'এলাকার অন্তত দুই অক্ষর লিখুন।', 422);
  const items = await getPrisma().area.findMany({
    where: { isActive: true, type: 'UPAZILA',
      OR: [{ name: { contains: q.data, mode: 'insensitive' } }, { nameBn: { contains: q.data } }] },
    select: { id: true, name: true, nameBn: true, type: true, parent: { select: { name: true, nameBn: true } } },
    orderBy: [{ type: 'asc' }, { name: 'asc' }], take: 30,
  });
  return jsonOk({ items });
}
