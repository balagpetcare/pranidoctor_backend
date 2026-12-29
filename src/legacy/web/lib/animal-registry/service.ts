import { prisma } from "@/lib/prisma";
import { getUploadedFileBytes } from "@/lib/storage/upload-download";
import { allowedStages, isStage } from "../../../../modules/farm-ops/stage.rules.js";

import {
  askVisionForAnimalWeight,
  getAnimalWeightVisionConfig,
  type AnimalPhotoForVision,
  type AnimalWeightVisionConfig,
} from "../../../../modules/ai/animal-vision/animal-weight-vision.service.js";

import { decideAnalysis } from "./analysis-estimate.js";
import { AnimalRegistryError } from "./errors.js";
import { animalInclude, toAnimalDto, type AnimalDto } from "./mapper.js";
import { parseVisionWeight } from "./vision-result.js";
import { ageMonthsFromDob, checkPhotoSet, dobFromAgeMonths, speciesAllowedInFarm, splitCurrentAndHistory, type PhotoAngle } from "./rules.js";
import type {
  CreateAnimalBody,
  MeasurementInput,
  PatchAnimalBody,
  PhotoInput,
} from "./schemas.js";

const isUniqueViolation = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

async function ownedFarm(customerId: string, farmId: string) {
  const farm = await prisma.farm.findFirst({
    where: { id: farmId, customerId, active: true },
    select: { id: true, type: true },
  });
  if (!farm) throw new AnimalRegistryError("FARM_NOT_FOUND", "Farm not found");
  return farm;
}

/** Validates putting an animal into a farm (or taking it out with null). Pets never join a farm. */
async function resolveFarmForAnimal(
  customerId: string,
  species: { kind: "LARGE" | "PET"; farmTypeCodes: readonly string[] },
  farmId: string | null,
): Promise<string | null> {
  if (farmId === null) return null;
  if (species.kind === "PET") throw new AnimalRegistryError("PET_CANNOT_JOIN_FARM", "Pets cannot be added to a farm");
  const farm = await ownedFarm(customerId, farmId);
  if (!speciesAllowedInFarm(species, farm.type)) {
    throw new AnimalRegistryError(
      "SPECIES_NOT_ALLOWED_IN_FARM",
      "This animal does not match the type of the selected farm",
    );
  }
  return farm.id;
}

/** Puts several of the owner's animals into one farm (all-or-nothing). */
export async function assignAnimalsToFarm(
  customerId: string,
  farmId: string,
  animalIds: string[],
): Promise<AnimalDto[]> {
  const farm = await ownedFarm(customerId, farmId);
  const rows = await prisma.animal.findMany({
    where: { id: { in: animalIds }, ownerId: customerId, deletedAt: null },
    include: { species: { select: { kind: true, farmTypeCodes: true } } },
  });
  if (rows.length !== new Set(animalIds).size) {
    throw new AnimalRegistryError("ANIMAL_NOT_FOUND", "Animal not found");
  }
  for (const r of rows) {
    if (r.species.kind === "PET") throw new AnimalRegistryError("PET_CANNOT_JOIN_FARM", "Pets cannot be added to a farm");
    if (!speciesAllowedInFarm(r.species, farm.type)) {
      throw new AnimalRegistryError(
        "SPECIES_NOT_ALLOWED_IN_FARM",
        "This animal does not match the type of the selected farm",
      );
    }
  }
  const movedIds = rows.filter((r) => r.farmId !== farm.id).map((r) => r.id);
  if (rows.some((r) => r.status !== "ACTIVE")) throw new AnimalRegistryError("ANIMAL_NOT_ACTIVE", "Only active animals can be moved");
  await prisma.$transaction(async (tx) => {
    if (movedIds.length) {
      await tx.livestockAuditLog.createMany({ data: rows.filter((r) => movedIds.includes(r.id)).map((r) => ({
        customerId, action: 'LIVESTOCK_UPDATED' as const, entityType: 'ANIMAL_MOVEMENT', entityId: r.id,
        payload: { event: 'TRANSFER', fromFarmId: r.farmId, toFarmId: farm.id },
      })) });
      await tx.fatteningBatchAnimal.updateMany({
        where: { animalId: { in: movedIds }, removedAt: null }, data: { removedAt: new Date() },
      });
      await tx.animal.updateMany({ where: { id: { in: movedIds }, ownerId: customerId }, data: { farmId: farm.id, shedId: null } });
    }
  });
  const updated = await prisma.animal.findMany({
    where: { id: { in: rows.map((r) => r.id) } },
    include: animalInclude,
  });
  return updated.map(toAnimalDto);
}

// ─── Catalog ────────────────────────────────────────────────────────────────

export async function listCatalog(
  customerId: string,
  query: { farmId?: string; kind?: "LARGE" | "PET" },
) {
  const farm = query.farmId ? await ownedFarm(customerId, query.farmId) : null;
  const rows = await prisma.animalSpecies.findMany({
    where: { isActive: true, ...(query.kind ? { kind: query.kind } : {}) },
    orderBy: [{ sortOrder: "asc" }],
    include: {
      breeds: {
        where: { isActive: true },
        orderBy: [{ sortOrder: "asc" }],
        select: { code: true, labelBn: true, labelEn: true, imageUrl: true },
      },
    },
  });
  const visible = farm ? rows.filter((s) => speciesAllowedInFarm(s, farm.type)) : rows;
  return visible.map((s) => ({
    code: s.code,
    kind: s.kind,
    labelBn: s.labelBn,
    labelEn: s.labelEn,
    requiredAngles: s.requiredAngles,
    minPhotos: s.minPhotos,
    farmTypeCodes: s.farmTypeCodes,
    breeds: s.breeds,
  }));
}

// ─── Animals ────────────────────────────────────────────────────────────────

export async function createAnimal(customerId: string, body: CreateAnimalBody): Promise<AnimalDto> {
  const species = await prisma.animalSpecies.findFirst({
    where: { code: body.speciesCode, isActive: true },
  });
  if (!species) throw new AnimalRegistryError("SPECIES_NOT_FOUND", "Unknown animal species");

  // A farm is optional: animals can be registered first and added to a farm later.
  // If a farm is given it must be the owner's, and the species must match its type. Pets never join a farm.
  let farmId: string | null = null;
  if (species.kind === "PET") {
    if (body.farmId) throw new AnimalRegistryError("PET_CANNOT_JOIN_FARM", "Pets cannot be added to a farm");
  } else if (body.farmId) {
    const farm = await ownedFarm(customerId, body.farmId);
    if (!speciesAllowedInFarm(species, farm.type)) {
      throw new AnimalRegistryError(
        "SPECIES_NOT_ALLOWED_IN_FARM",
        "This animal does not match the type of the selected farm",
      );
    }
    farmId = farm.id;
  } else {
    // No farm chosen: if exactly one active section of the owner's farm accepts this species, use it.
    const sections = await prisma.farm.findMany({
      where: { customerId, active: true },
      select: { id: true, type: true },
    });
    const fits = sections.filter((f) => speciesAllowedInFarm(species, f.type));
    if (fits.length === 1) farmId = fits[0]!.id;
  }

  let breedId: string | null = null;
  if (body.breedCode) {
    const breed = await prisma.animalBreed.findFirst({
      where: { speciesId: species.id, code: body.breedCode, isActive: true },
      select: { id: true },
    });
    if (!breed) throw new AnimalRegistryError("BREED_NOT_FOUND", "Unknown breed for this species");
    breedId = breed.id;
  }

  const check = checkPhotoSet(
    { requiredAngles: species.requiredAngles as PhotoAngle[], minPhotos: species.minPhotos },
    body.photos,
  );
  if (!check.ok) {
    throw new AnimalRegistryError(check.code, "Photos do not meet the requirement for this animal", {
      missingAngles: check.missingAngles,
      needed: check.needed,
    });
  }

  let dateOfBirth: Date | null = null;
  let dobIsApproximate = false;
  if (body.dateOfBirth) dateOfBirth = new Date(body.dateOfBirth);
  else if (body.ageMonths != null) {
    dateOfBirth = dobFromAgeMonths(body.ageMonths);
    dobIsApproximate = true;
  }

  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.animal.create({
        data: {
          ownerId: customerId,
          farmId,
          kind: species.kind,
          speciesId: species.id,
          breedId,
          breedNote: body.breedNote || null,
          name: body.name || null,
          sex: body.sex ?? "UNKNOWN",
          dateOfBirth,
          dobIsApproximate,
          color: body.color || null,
          tagNumber: body.tagNumber || null,
          notes: body.notes || null,
          photos: {
            create: body.photos.map((p, i) => ({
              angle: p.angle,
              mediaAssetId: p.mediaAssetId ?? null,
              url: p.url ?? null,
              sortOrder: i,
            })),
          },
          ...(body.measurement
            ? {
                measurements: {
                  create: {
                    source: body.measurement.source,
                    weightKg: body.measurement.weightKg ?? null,
                    heartGirthCm: body.measurement.heartGirthCm ?? null,
                    bodyLengthCm: body.measurement.bodyLengthCm ?? null,
                    note: body.measurement.note || null,
                  },
                },
              }
            : {}),
        },
        select: { id: true },
      });
      return tx.animal.findUniqueOrThrow({ where: { id: created.id }, include: animalInclude });
    });
    return toAnimalDto(row);
  } catch (e) {
    if (isUniqueViolation(e)) throw new AnimalRegistryError("TAG_ALREADY_USED", "This tag number is already used");
    throw e;
  }
}

export async function listAnimals(
  customerId: string,
  opts: { farmId?: string; kind?: "LARGE" | "PET"; includeArchived?: boolean; unassigned?: boolean },
): Promise<AnimalDto[]> {
  const rows = await prisma.animal.findMany({
    where: {
      ownerId: customerId,
      deletedAt: null,
      ...(opts.includeArchived ? {} : { status: "ACTIVE" }),
      ...(opts.farmId ? { farmId: opts.farmId } : {}),
      ...(opts.unassigned ? { farmId: null, kind: "LARGE" as const } : {}),
      ...(opts.kind ? { kind: opts.kind } : {}),
    },
    orderBy: [{ createdAt: "desc" }],
    include: animalInclude,
  });
  return rows.map(toAnimalDto);
}

async function ownedAnimalRow(customerId: string, id: string) {
  const row = await prisma.animal.findFirst({
    where: { id, ownerId: customerId, deletedAt: null },
    include: animalInclude,
  });
  if (!row) throw new AnimalRegistryError("ANIMAL_NOT_FOUND", "Animal not found");
  return row;
}

export async function getAnimal(customerId: string, id: string): Promise<AnimalDto> {
  return toAnimalDto(await ownedAnimalRow(customerId, id));
}

export async function patchAnimal(customerId: string, id: string, body: PatchAnimalBody): Promise<AnimalDto> {
  const current = await ownedAnimalRow(customerId, id);
  if ((body.status !== undefined || body.farmId !== undefined) && current.status !== "ACTIVE") {
    throw new AnimalRegistryError("ANIMAL_NOT_ACTIVE", "Only active animals can be moved or closed");
  }

  let breedId: string | null | undefined;
  if (body.breedCode !== undefined) {
    if (body.breedCode === "") breedId = null;
    else {
      const breed = await prisma.animalBreed.findFirst({
        where: { speciesId: current.speciesId, code: body.breedCode, isActive: true },
        select: { id: true },
      });
      if (!breed) throw new AnimalRegistryError("BREED_NOT_FOUND", "Unknown breed for this species");
      breedId = breed.id;
    }
  }

  let farmChange: { farmId: string | null } | undefined;
  if (body.farmId !== undefined) {
    const sp = await prisma.animalSpecies.findUniqueOrThrow({
      where: { id: current.speciesId },
      select: { kind: true, farmTypeCodes: true },
    });
    farmChange = { farmId: await resolveFarmForAnimal(customerId, sp, body.farmId) };
  }

  let dob: { dateOfBirth: Date; dobIsApproximate: boolean } | undefined;
  if (body.dateOfBirth) dob = { dateOfBirth: new Date(body.dateOfBirth), dobIsApproximate: false };
  else if (body.ageMonths != null) dob = { dateOfBirth: dobFromAgeMonths(body.ageMonths), dobIsApproximate: true };

  try {
    const moved = farmChange !== undefined && farmChange.farmId !== current.farmId;
    const sex = body.sex ?? current.sex;
    const birth = dob?.dateOfBirth ?? current.dateOfBirth;
    const age = birth ? ageMonthsFromDob(birth) : null;
    const stageInvalid = (body.sex !== undefined || dob !== undefined) && current.stage !== null &&
      (!isStage(current.stage) || !allowedStages(sex, age).includes(current.stage));
    await prisma.$transaction(async (tx) => {
      if (moved || body.status !== undefined) {
        await tx.livestockAuditLog.create({ data: { customerId, action: 'LIVESTOCK_UPDATED',
          entityType: 'ANIMAL_MOVEMENT', entityId: id, payload: {
            event: body.status ?? 'TRANSFER', fromFarmId: current.farmId,
            toFarmId: farmChange === undefined ? current.farmId : farmChange.farmId,
          } } });
      }
      if (moved || body.status !== undefined) {
        await tx.fatteningBatchAnimal.updateMany({
          where: { animalId: id, removedAt: null }, data: { removedAt: new Date() },
        });
      }
      await tx.animal.update({
      where: { id },
      data: {
        ...(breedId !== undefined ? { breedId } : {}),
        ...(body.breedNote !== undefined ? { breedNote: body.breedNote || null } : {}),
        ...(body.name !== undefined ? { name: body.name || null } : {}),
        ...(body.sex !== undefined ? { sex: body.sex } : {}),
        ...(body.color !== undefined ? { color: body.color || null } : {}),
        ...(body.tagNumber !== undefined ? { tagNumber: body.tagNumber || null } : {}),
        ...(body.notes !== undefined ? { notes: body.notes || null } : {}),
        ...(dob ?? {}),
        ...(farmChange ?? {}),
        ...(moved ? { shedId: null } : {}),
        ...(stageInvalid ? { stage: null, stageSince: null } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
      },
      });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AnimalRegistryError("TAG_ALREADY_USED", "This tag number is already used");
    throw e;
  }
  return getAnimal(customerId, id);
}

export async function animalMovementHistory(customerId: string, id: string) {
  await ownedAnimalRow(customerId, id);
  return prisma.livestockAuditLog.findMany({ where: { customerId, entityType: 'ANIMAL_MOVEMENT', entityId: id },
    orderBy: { createdAt: 'desc' }, select: { id: true, payload: true, createdAt: true }, take: 200 });
}

/** Why an animal left the herd. Without details it is simply archived. */
export type LeaveDetails = {
  reason?: "SOLD" | "DECEASED" | "TRANSFERRED" | undefined;
  date?: string | undefined;
  buyer?: string | undefined;
  priceTk?: number | undefined;
  weightKg?: number | undefined;
  note?: string | undefined;
};

export async function archiveAnimal(customerId: string, id: string, details: LeaveDetails = {}): Promise<AnimalDto> {
  const status = details.reason === "SOLD" || details.reason === "DECEASED" ? details.reason : "ARCHIVED";
  const animal = await ownedAnimalRow(customerId, id);
  if (animal.status !== 'ACTIVE') return toAnimalDto(animal);
  await prisma.$transaction(async (tx) => {
    const changed = await tx.animal.updateMany({ where: { id, ownerId: customerId, status: 'ACTIVE' }, data: { status } });
    if (!changed.count) return;
    await tx.fatteningBatchAnimal.updateMany({ where: { animalId: id, removedAt: null }, data: { removedAt: new Date() } });
    await tx.livestockAuditLog.create({ data: { customerId, action: 'LIVESTOCK_UPDATED', entityType: 'ANIMAL_MOVEMENT',
      entityId: id, payload: { event: 'ARCHIVED', fromFarmId: animal.farmId, toFarmId: animal.farmId, ...details } } });
    if (details.reason === "SOLD" && details.priceTk && animal.farmId) {
      // The unique source key keeps a repeated submit from posting the sale twice.
      await tx.farmLedgerEntry.createMany({
        data: [{
          farmId: animal.farmId, direction: "INCOME", category: "ANIMAL_SALE", amountTk: details.priceTk,
          occurredOn: new Date(`${details.date ?? new Date().toISOString().slice(0, 10)}T00:00:00.000Z`),
          animalId: id, counterparty: details.buyer ?? null, note: details.note ?? null,
          recordedByCustomerId: customerId, sourceKey: `animal-sale:${id}`,
        }],
        skipDuplicates: true,
      });
    }
  });
  return getAnimal(customerId, id);
}

export async function addPhoto(customerId: string, id: string, photo: PhotoInput): Promise<AnimalDto> {
  const current = await ownedAnimalRow(customerId, id);
  await prisma.animalPhoto.create({
    data: {
      animalId: id,
      angle: photo.angle,
      mediaAssetId: photo.mediaAssetId ?? null,
      url: photo.url ?? null,
      sortOrder: current.photos.length,
    },
  });
  return getAnimal(customerId, id);
}

export async function addMeasurement(
  customerId: string,
  id: string,
  m: MeasurementInput,
): Promise<AnimalDto> {
  await ownedAnimalRow(customerId, id);
  await prisma.animalMeasurement.create({
    data: {
      animalId: id,
      source: m.source,
      weightKg: m.weightKg ?? null,
      heartGirthCm: m.heartGirthCm ?? null,
      bodyLengthCm: m.bodyLengthCm ?? null,
      note: m.note || null,
    },
  });
  return getAnimal(customerId, id);
}

/**
 * Called when the owner opens the animal profile. Registration itself never runs the AI.
 * Creates one PENDING analysis if the animal has none yet; the worker that fills it in is step 5.
 */
const VISION_ANGLE_ORDER = ["LEFT", "RIGHT", "FRONT", "REAR", "TOP", "BOTTOM", "OTHER"];
const PENDING_STALE_MS = 3 * 60 * 1000;

type AnalysisView = {
  id: string;
  status: string;
  estimatedWeightKg: number | null;
  confidence: number | null;
  detectedBreedCode: string | null;
  detectedColor: string | null;
  bodyCondition: string | null;
  nextSteps: string[] | null;
  completedAt: Date | null;
};

async function loadPhotosForVision(animalId: string): Promise<AnimalPhotoForVision[]> {
  const all = await prisma.animalPhoto.findMany({ where: { animalId, mediaAssetId: { not: null } } });
  // Only the newest photo of each angle: the owner re-uploads photos over time.
  const rows = splitCurrentAndHistory(all).current;
  rows.sort((a, b) => VISION_ANGLE_ORDER.indexOf(a.angle) - VISION_ANGLE_ORDER.indexOf(b.angle));
  const out: AnimalPhotoForVision[] = [];
  for (const row of rows.slice(0, 4)) {
    const file = await getUploadedFileBytes(row.mediaAssetId as string);
    if (typeof file === "string") continue;
    out.push({ angle: row.angle, base64: file.body.toString("base64"), mimeType: file.contentType || "image/jpeg" });
  }
  return out;
}

/** Runs after the HTTP response: asks the admin-selected vision model and records the outcome. */
async function runVisionAnalysis(analysisId: string, animalId: string, cfg: AnimalWeightVisionConfig) {
  const fail = (errorCode: string, nextSteps: string[] = []) =>
    prisma.animalAnalysis.update({
      where: { id: analysisId },
      data: { status: "FAILED", errorCode, nextSteps, completedAt: new Date() },
    });
  try {
    const animal = await prisma.animal.findUnique({ where: { id: animalId }, include: { species: true } });
    if (!animal) return;
    const photos = await loadPhotosForVision(animalId);
    if (photos.length === 0) {
      await fail("NO_PHOTOS");
      return;
    }
    const answer = await askVisionForAnimalWeight(cfg, {
      speciesCode: animal.species.code,
      speciesLabelEn: animal.species.labelEn,
      sex: animal.sex,
      ageMonths: animal.dateOfBirth ? ageMonthsFromDob(animal.dateOfBirth) : null,
      photos,
    });
    const parsed = parseVisionWeight(answer.text, animal.species.code, cfg.minConfidence);
    if (!parsed.ok) {
      await fail(parsed.errorCode, [
        "বুকের ঘের ও শরীরের দৈর্ঘ্য ফিতা দিয়ে মেপে প্রোফাইলে যোগ করুন",
      ]);
      return;
    }
    await prisma.animalAnalysis.update({
      where: { id: analysisId },
      data: {
        status: "DONE",
        modelId: `${answer.providerKey}:${answer.model}`,
        estimatedWeightKg: parsed.value.estimatedWeightKg,
        confidence: parsed.value.confidence,
        detectedColor: parsed.value.detectedColor,
        bodyCondition: parsed.value.bodyCondition,
        result: { raw: answer.text },
        nextSteps: [],
        completedAt: new Date(),
      },
    });
  } catch (e) {
    console.error("[animal-analysis] vision failed", analysisId, e);
    await fail("VISION_PROVIDER_ERROR").catch(() => undefined);
  }
}

export async function requestAnalysis(customerId: string, id: string): Promise<AnalysisView | null> {
  const current = await ownedAnimalRow(customerId, id);
  const latest = current.analyses[0];
  const measurement = current.measurements[0];
  const measuredAfter = Boolean(
    latest && measurement && measurement.source !== "AI" && measurement.createdAt > latest.createdAt,
  );
  const newestPhotoAt = current.photos.reduce<Date | null>(
    (acc, p) => (acc === null || p.createdAt > acc ? p.createdAt : acc),
    null,
  );
  const photosAfter = Boolean(latest && newestPhotoAt && newestPhotoAt > latest.createdAt);
  const staleVisionPending =
    latest?.status === "PENDING" && Date.now() - latest.createdAt.getTime() > PENDING_STALE_MS;
  // An earlier "needs measurement" result is re-tried once the admin turns the vision model on.
  const retryWithVision =
    latest?.status === "FAILED" &&
    latest.errorCode === "NEEDS_MEASUREMENT" &&
    (await getAnimalWeightVisionConfig().catch(() => null)) !== null;
  // Keep the last result unless the owner added a newer measurement, or a running one got stuck.
  if (latest && !measuredAfter && !photosAfter && !staleVisionPending && !retryWithVision) {
    return toAnimalDto(current).analysis as unknown as AnalysisView | null;
  }

  const outcome = decideAnalysis(
    current.species.code,
    measurement
      ? {
          source: measurement.source,
          weightKg: measurement.weightKg == null ? null : Number(measurement.weightKg),
          heartGirthCm: measurement.heartGirthCm == null ? null : Number(measurement.heartGirthCm),
          bodyLengthCm: measurement.bodyLengthCm == null ? null : Number(measurement.bodyLengthCm),
        }
      : null,
  );

  // No measurement to work from: use the vision model the admin selected, if any.
  if (outcome.status === "FAILED" && outcome.errorCode === "NEEDS_MEASUREMENT") {
    const cfg = await getAnimalWeightVisionConfig().catch(() => null);
    if (cfg) {
      const pending = await prisma.animalAnalysis.create({ data: { animalId: id, status: "PENDING" } });
      void runVisionAnalysis(pending.id, id, cfg);
      return {
        id: pending.id,
        status: "PENDING",
        estimatedWeightKg: null,
        confidence: null,
        detectedBreedCode: null,
        detectedColor: null,
        bodyCondition: null,
        nextSteps: null,
        completedAt: null,
      };
    }
  }

  const created = await prisma.animalAnalysis.create({
    data:
      outcome.status === "DONE"
        ? {
            animalId: id,
            status: "DONE",
            modelId: outcome.basis,
            estimatedWeightKg: outcome.estimatedWeightKg,
            confidence: outcome.confidence,
            nextSteps: outcome.nextSteps,
            completedAt: new Date(),
          }
        : {
            animalId: id,
            status: "FAILED",
            errorCode: outcome.errorCode,
            nextSteps: outcome.nextSteps,
            completedAt: new Date(),
          },
  });
  return {
    id: created.id,
    status: created.status,
    estimatedWeightKg: outcome.status === "DONE" ? outcome.estimatedWeightKg : null,
    confidence: outcome.status === "DONE" ? outcome.confidence : null,
    detectedBreedCode: null,
    detectedColor: null,
    bodyCondition: null,
    nextSteps: outcome.nextSteps,
    completedAt: created.completedAt,
  };
}
