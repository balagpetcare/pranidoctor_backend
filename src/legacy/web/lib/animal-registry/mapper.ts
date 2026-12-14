import type { Prisma } from "@/generated/prisma/client";

import { ageMonthsFromDob, splitCurrentAndHistory } from "./rules.js";

export const animalInclude = {
  species: { select: { code: true, kind: true, labelBn: true, labelEn: true } },
  breed: { select: { code: true, labelBn: true, labelEn: true } },
  photos: { orderBy: { sortOrder: "asc" as const } },
  measurements: { orderBy: { measuredAt: "desc" as const }, take: 1 },
  analyses: { orderBy: { createdAt: "desc" as const }, take: 1 },
} satisfies Prisma.AnimalInclude;

export type AnimalRow = Prisma.AnimalGetPayload<{ include: typeof animalInclude }>;

const num = (v: Prisma.Decimal | null | undefined): number | null => (v == null ? null : Number(v));

export function toAnimalDto(row: AnimalRow) {
  const photoDto = (p: AnimalRow["photos"][number]) => ({
    id: p.id,
    angle: p.angle,
    mediaAssetId: p.mediaAssetId,
    url: p.url ?? (p.mediaAssetId ? `/api/mobile/uploads/${p.mediaAssetId}` : null),
    capturedAt: p.createdAt.toISOString(),
  });
  const { current: currentPhotos, history: photoHistory } = splitCurrentAndHistory(row.photos);
  const m = row.measurements[0];
  const a = row.analyses[0];
  return {
    id: row.id,
    kind: row.kind,
    species: row.species,
    breed: row.breed,
    breedNote: row.breedNote,
    farmId: row.farmId,
    name: row.name,
    sex: row.sex,
    dateOfBirth: row.dateOfBirth ? row.dateOfBirth.toISOString().slice(0, 10) : null,
    dobIsApproximate: row.dobIsApproximate,
    ageMonths: row.dateOfBirth ? ageMonthsFromDob(row.dateOfBirth) : null,
    color: row.color,
    tagNumber: row.tagNumber,
    notes: row.notes,
    status: row.status,
    /** Newest photo for each angle. */
    photos: currentPhotos.map(photoDto),
    /** Earlier snapshots, newest first. */
    photoHistory: photoHistory.map(photoDto),
    latestMeasurement: m
      ? {
          id: m.id,
          source: m.source,
          weightKg: num(m.weightKg),
          heartGirthCm: num(m.heartGirthCm),
          bodyLengthCm: num(m.bodyLengthCm),
          confidence: num(m.confidence),
          measuredAt: m.measuredAt.toISOString(),
        }
      : null,
    analysis: a
      ? {
          id: a.id,
          status: a.status,
          estimatedWeightKg: num(a.estimatedWeightKg),
          confidence: num(a.confidence),
          detectedBreedCode: a.detectedBreedCode,
          detectedColor: a.detectedColor,
          bodyCondition: a.bodyCondition,
          nextSteps: a.nextSteps,
          completedAt: a.completedAt ? a.completedAt.toISOString() : null,
        }
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export type AnimalDto = ReturnType<typeof toAnimalDto>;

/** Compact animal for admin lists (prescriptions, billing): species shown by its Bengali label. Null when no animal was registered. */
export function toAnimalBrief(a: { id: string; name: string | null; kind: string; species: { code: string; labelBn: string } } | null) {
  return a ? { id: a.id, name: a.name ?? "", species: a.species.labelBn, animalType: a.kind } : null;
}
