import { randomUUID } from 'node:crypto';
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { identifierKey, type IdentifierKind } from './animal-identifiers.rules.js';

export type IdentifierView = { id: string; kind: string; value: string; createdAt: Date; hiddenAt: Date | null };

/** Call only after resolving access to the animal and its actual owner. */
export async function listIdentifiers(ownerId: string, animalId: string): Promise<IdentifierView[]> {
  return getPrisma().$queryRaw<IdentifierView[]>`
    SELECT "id", "kind", "value", "createdAt", "hiddenAt" FROM "AnimalIdentifier"
    WHERE "ownerId" = ${ownerId} AND "animalId" = ${animalId} ORDER BY "createdAt" DESC
  `;
}

export async function addIdentifier(ownerId: string, animalId: string, kind: IdentifierKind, value: string) {
  const key = identifierKey(value);
  if (!key) return fail(422, 'INVALID_IDENTIFIER', 'পরিচয় নম্বর সঠিক নয়।');
  const db = getPrisma();
  const animal = await db.animal.findFirst({ where: { id: animalId, ownerId, deletedAt: null, status: 'ACTIVE' }, select: { id: true } });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'সক্রিয় প্রাণী পাওয়া যায়নি।');
  const id = randomUUID();
  // The partial unique index handles concurrent additions.
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "AnimalIdentifier" ("id", "ownerId", "animalId", "kind", "value", "normalizedValue")
    VALUES (${id}, ${ownerId}, ${animalId}, ${kind}, ${value.trim()}, ${key})
    ON CONFLICT DO NOTHING RETURNING "id"
  `;
  return rows.length ? ok({ id }) : fail(409, 'IDENTIFIER_EXISTS', 'এই ধরনের পরিচয় নম্বর আগেই আছে।');
}

export async function hideIdentifier(ownerId: string, animalId: string, id: string) {
  const db = getPrisma();
  const animal = await db.animal.findFirst({ where: { id: animalId, ownerId, deletedAt: null }, select: { id: true } });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');
  const count = await db.$executeRaw`
    UPDATE "AnimalIdentifier" SET "hiddenAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "animalId" = ${animalId} AND "ownerId" = ${ownerId} AND "hiddenAt" IS NULL
  `;
  return count ? ok({ hidden: true }) : fail(404, 'IDENTIFIER_NOT_FOUND', 'পরিচয় নম্বর পাওয়া যায়নি।');
}

export async function findIdentifier(ownerId: string, value: string) {
  const key = identifierKey(value);
  if (!key) return ok({ animalIds: [] as string[] });
  const rows = await getPrisma().$queryRaw<Array<{ animalId: string }>>`
    SELECT DISTINCT i."animalId" FROM "AnimalIdentifier" i
    JOIN "Animal" a ON a."id" = i."animalId"
    WHERE i."ownerId" = ${ownerId} AND a."ownerId" = ${ownerId}
      AND i."normalizedValue" = ${key} AND i."hiddenAt" IS NULL
      AND a."deletedAt" IS NULL AND a."status" = 'ACTIVE'
    LIMIT 100
  `;
  return ok({ animalIds: rows.map((r) => r.animalId) });
}
