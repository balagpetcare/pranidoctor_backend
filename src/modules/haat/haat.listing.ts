import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { createPrismaWeightStore, requireCurrentWeight } from '../animal-weight/index.js';

import { haatErrors } from './haat.errors.js';
import { areaSelect, areaLabel, resolveHaatPlace } from './haat.location.js';
import { eligibleAnimal, needsMilkWithdrawal, speciesFitsCategory } from './haat.rules.js';

export const DAY_MS = 86_400_000;
export const OPEN_STATUSES = ['DRAFT', 'PENDING', 'ACTIVE', 'REJECTED', 'SUSPENDED'] as const;

const text = (value: unknown, max: number): string | null => {
  const s = typeof value === 'string' ? value.trim().slice(0, max) : '';
  return s || null;
};
const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 1_000_000_000 ? value : null;
const date = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

export async function customerProfileId(userId: string): Promise<string> {
  const profile = await getPrisma().customerProfile.findUnique({ where: { userId }, select: { id: true } });
  return profile?.id ?? '';
}

/** The animal must be the seller's, alive, healthy, of this category, and carry a confirmed weight that is still valid. */
export async function sellableAnimal(animalId: string, sellerId: string, categoryCode: string, now = new Date()) {
  const animal = await getPrisma().animal.findUnique({ where: { id: animalId }, include: { species: true, breed: true } });
  if (!animal || !eligibleAnimal(animal, await customerProfileId(sellerId))) throw haatErrors.animalNotEligible();
  if (!speciesFitsCategory(categoryCode, animal.species.code)) throw haatErrors.animalWrongCategory();
  const weight = await requireCurrentWeight(createPrismaWeightStore(), animal.id, 'GENERAL', now);
  if (!weight.ok) throw haatErrors.weightRequired();
  return {
    animal,
    snapshot: {
      speciesCode: animal.species.code,
      breedCode: animal.breed?.code ?? null,
      weightKg: weight.kg,
      weightMeasuredAt: weight.measuredAt,
      ageDays: animal.dateOfBirth ? Math.max(0, Math.floor((now.getTime() - animal.dateOfBirth.getTime()) / DAY_MS)) : null,
    },
  };
}

export type ListingFields = Omit<Prisma.HaatListingUncheckedCreateInput, 'id' | 'sellerId' | 'status' | 'photos'>;

/** Reads and checks a posted form. Fields of other listing kinds are cleared, so an edit leaves nothing stale behind. */
export async function readListingForm(body: Record<string, unknown>, sellerId: string, listingId: string | null): Promise<ListingFields> {
  const db = getPrisma();
  const category = await db.haatCategory.findFirst({ where: { id: text(body['categoryId'], 80) ?? '', enabled: true } });
  if (!category) throw haatErrors.categoryClosed();
  const title = text(body['title'], 180);
  if (!title) throw haatErrors.titleRequired();
  const priceBdt = positive(body['priceBdt']);
  if (!priceBdt) throw haatErrors.priceInvalid();
  const place = await resolveHaatPlace(text(body['areaId'], 80) ?? '');
  if (!place) throw haatErrors.areaRequired();

  const fields: ListingFields = {
    categoryId: category.id,
    title,
    description: text(body['description'], 3000),
    priceBdt,
    priceBasis: body['priceBasis'] === 'PER_UNIT' ? 'PER_UNIT' : 'TOTAL',
    negotiable: body['negotiable'] === true,
    ...place,
    animalId: null,
    speciesCode: null,
    breedCode: null,
    ageDays: null,
    weightKg: null,
    weightMeasuredAt: null,
    shareHealth: false,
    medicineGivenRecently: false,
    withdrawalMeatUntil: null,
    withdrawalMilkUntil: null,
    count: null,
    avgWeightKg: null,
    produceKind: null,
    produceForm: null,
    quantity: null,
    unit: null,
    landDecimal: null,
    harvestDate: null,
    harvestBy: null,
    transport: null,
  };

  if (category.type === 'ANIMAL') {
    const animalId = text(body['animalId'], 80);
    if (!animalId) throw haatErrors.animalRequired();
    const { animal, snapshot } = await sellableAnimal(animalId, sellerId, category.code);
    const other = await db.haatListing.findFirst({
      where: { animalId, status: { in: [...OPEN_STATUSES] }, ...(listingId ? { id: { not: listingId } } : {}) },
      select: { id: true },
    });
    if (other) throw haatErrors.animalAlreadyListed();
    Object.assign(fields, snapshot, { animalId, shareHealth: body['shareHealth'] === true });
    if (body['medicineGivenRecently'] === true) {
      const meat = date(body['withdrawalMeatUntil']);
      const milk = date(body['withdrawalMilkUntil']);
      if (!meat) throw haatErrors.meatDateRequired();
      if (!milk && needsMilkWithdrawal(animal)) throw haatErrors.milkDateRequired();
      Object.assign(fields, { medicineGivenRecently: true, withdrawalMeatUntil: meat, withdrawalMilkUntil: milk });
    }
  } else if (category.type === 'POULTRY_LOT') {
    const count = positive(body['count']);
    const avgWeightKg = positive(body['avgWeightKg']);
    if (!count || !Number.isInteger(count) || !avgWeightKg) throw haatErrors.poultryRequired();
    const age = positive(body['ageDays']);
    Object.assign(fields, { count, avgWeightKg, ageDays: age ? Math.round(age) : null });
  } else if (category.type === 'PRODUCE') {
    const produceKind = text(body['produceKind'], 120);
    const quantity = positive(body['quantity']);
    const unit = text(body['unit'], 40);
    if (!produceKind || !quantity || !unit) throw haatErrors.produceRequired();
    Object.assign(fields, { produceKind, quantity, unit, produceForm: 'HARVESTED', transport: text(body['transport'], 500) });
    if (body['produceForm'] === 'STANDING') {
      const landDecimal = positive(body['landDecimal']);
      const harvestDate = date(body['harvestDate']);
      if (!landDecimal || !harvestDate) throw haatErrors.landRequired();
      Object.assign(fields, { produceForm: 'STANDING', landDecimal, harvestDate, harvestBy: text(body['harvestBy'], 120) });
    }
  }
  return fields;
}

/** Photos are files the seller uploaded from the app (`POST /api/mobile/upload`), so they live in `UploadedFile`. */
export async function readPhotoIds(value: unknown, ownerUserId: string, maxPhotos: number): Promise<string[]> {
  const ids = [...new Set((Array.isArray(value) ? value : []).filter((v): v is string => typeof v === 'string' && v !== ''))];
  if (!ids.length) return [];
  if (ids.length > maxPhotos) throw haatErrors.photoInvalid();
  const owned = await getPrisma().uploadedFile.count({
    where: { id: { in: ids }, ownerUserId, status: 'ACTIVE', fileCategory: 'ANIMAL_PHOTO', mimeType: { startsWith: 'image/' } },
  });
  if (owned !== ids.length) throw haatErrors.photoInvalid();
  return ids;
}

const comparable = (value: unknown): string =>
  value == null ? '' : value instanceof Date ? value.toISOString() : typeof value === 'object' ? String(Number(value)) : String(value);

/** Snapshot fields follow the animal and place, not what the seller typed, so they never count as an edit. */
const DERIVED = new Set(['lat', 'lng', 'ageDays', 'weightKg', 'weightMeasuredAt', 'speciesCode', 'breedCode']);
export function changedFields(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys(after).filter((key) => {
    if (DERIVED.has(key)) return false;
    const [a, b] = [before[key], after[key]];
    if (typeof b === 'number') return Number(a ?? NaN) !== b;
    return comparable(a) !== comparable(b);
  });
}

export const listingInclude = {
  category: { select: { id: true, code: true, type: true, labelBn: true, labelEn: true } },
  area: areaSelect,
  photos: { orderBy: { sortOrder: 'asc' as const }, select: { assetId: true } },
  animal: {
    select: {
      name: true,
      tagNumber: true,
      sex: true,
      species: { select: { labelBn: true, labelEn: true } },
      breed: { select: { labelBn: true, labelEn: true } },
    },
  },
} satisfies Prisma.HaatListingInclude;

export type ListingRow = Prisma.HaatListingGetPayload<{ include: typeof listingInclude }>;

/** What any buyer may see. Coordinates, the animal's id, name and tag stay with the owner. */
export function publicListing(row: ListingRow) {
  return {
    id: row.id,
    sellerId: row.sellerId,
    status: row.status,
    title: row.title,
    description: row.description,
    priceBdt: row.priceBdt == null ? null : Number(row.priceBdt),
    priceBasis: row.priceBasis,
    negotiable: row.negotiable,
    category: row.category,
    area: areaLabel(row.area),
    photos: row.photos.map((p) => ({ assetId: p.assetId, url: `/api/mobile/uploads/${p.assetId}` })),
    speciesCode: row.speciesCode,
    breedCode: row.breedCode,
    species: row.animal?.species ?? null,
    breed: row.animal?.breed ?? null,
    sex: row.animal?.sex ?? null,
    ageDays: row.ageDays,
    weightKg: row.weightKg == null ? null : Number(row.weightKg),
    weightMeasuredAt: row.weightMeasuredAt,
    shareHealth: row.shareHealth,
    medicineGivenRecently: row.medicineGivenRecently,
    withdrawalMeatUntil: row.withdrawalMeatUntil,
    withdrawalMilkUntil: row.withdrawalMilkUntil,
    count: row.count,
    avgWeightKg: row.avgWeightKg == null ? null : Number(row.avgWeightKg),
    produceKind: row.produceKind,
    produceForm: row.produceForm,
    quantity: row.quantity == null ? null : Number(row.quantity),
    unit: row.unit,
    landDecimal: row.landDecimal == null ? null : Number(row.landDecimal),
    harvestDate: row.harvestDate,
    harvestBy: row.harvestBy,
    transport: row.transport,
    createdAt: row.createdAt,
  };
}

/** The seller's own copy, with everything the edit form needs. */
export function ownListing(row: ListingRow) {
  return {
    ...publicListing(row),
    categoryId: row.categoryId,
    areaId: row.areaId,
    animalId: row.animalId,
    animalName: row.animal?.name ?? row.animal?.tagNumber ?? null,
    rejectReason: row.rejectReason,
    expiresAt: row.expiresAt,
    updatedAt: row.updatedAt,
  };
}

/** Vaccine and deworming facts, read only after the seller switched sharing on. */
export async function healthSummary(animalId: string): Promise<{ vaccineCount: number; lastDewormedOn: string | null }> {
  const db = getPrisma();
  const subject = { subjectKind: 'ANIMAL' as const, subjectId: animalId, deletedAt: null };
  const [vaccineCount, deworm] = await Promise.all([
    db.vaccinationEvent.count({ where: subject }),
    db.dewormEvent.findFirst({ where: subject, orderBy: { administeredOn: 'desc' }, select: { administeredOn: true } }),
  ]);
  return { vaccineCount, lastDewormedOn: deworm?.administeredOn.toISOString().slice(0, 10) ?? null };
}
