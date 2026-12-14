import { z } from 'zod';

import { UploadedFileStatus } from '../../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';

type Ctx = { params: Promise<{ id: string }> };

/** Where a farmer's phone fetches a breed photo (public by opaque id; see mobile/uploads/[id]). */
export const breedImagePath = (fileId: string): string => `/api/mobile/uploads/${fileId}`;

/** GET /api/admin/animal-catalog — every species with all its breeds and their photo, for the breed-photo page. */
export async function handleAdminAnimalCatalogGet(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const rows = await getPrisma().animalSpecies.findMany({
    orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    include: { breeds: { orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] } },
  });
  return jsonOk({
    species: rows.map((s) => ({
      code: s.code,
      kind: s.kind,
      labelBn: s.labelBn,
      labelEn: s.labelEn,
      isActive: s.isActive,
      breeds: s.breeds.map((b) => ({
        id: b.id,
        code: b.code,
        labelBn: b.labelBn,
        labelEn: b.labelEn,
        isActive: b.isActive,
        imageUrl: b.imageUrl,
      })),
    })),
  });
}

const imageBodySchema = z.object({ fileId: z.string().min(1).nullable() }).strict();

/**
 * PUT /api/admin/animal-catalog/breeds/:id — set (fileId) or remove (fileId null) the breed's photo.
 * The file must be an admin breed-image upload that is still active.
 */
export async function handleAdminBreedImagePut(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const { id } = await ctx.params;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    raw = undefined;
  }
  const p = imageBodySchema.safeParse(raw);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);

  const prisma = getPrisma();
  const breed = await prisma.animalBreed.findUnique({ where: { id }, select: { id: true } });
  if (!breed) return jsonError('NOT_FOUND', 'জাত পাওয়া যায়নি', 404);

  if (p.data.fileId !== null) {
    const file = await prisma.uploadedFile.findFirst({
      where: { id: p.data.fileId, status: UploadedFileStatus.ACTIVE, fileCategory: 'ADMIN_ANIMAL_BREED_IMAGE' },
      select: { id: true },
    });
    if (!file) return jsonError('VALIDATION_ERROR', 'ছবির ফাইলটি পাওয়া যায়নি', 422);
  }

  const updated = await prisma.animalBreed.update({
    where: { id },
    data: { imageUrl: p.data.fileId === null ? null : breedImagePath(p.data.fileId) },
    select: { id: true, code: true, imageUrl: true },
  });
  return jsonOk({ breed: updated });
}
