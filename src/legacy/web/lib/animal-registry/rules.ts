/**
 * Pure registration rules for the unified animal registry (no database, no Prisma imports).
 * The catalog (AnimalSpecies) decides what each species needs; these functions only apply it.
 */
export type PhotoAngle = "LEFT" | "RIGHT" | "FRONT" | "REAR" | "TOP" | "BOTTOM" | "OTHER";

export type SpeciesPhotoRule = {
  requiredAngles: readonly PhotoAngle[];
  minPhotos: number;
};

export type PhotoCheck =
  | { ok: true }
  | {
      ok: false;
      code: "PHOTOS_MISSING_ANGLE" | "PHOTOS_TOO_FEW";
      missingAngles: PhotoAngle[];
      needed: number;
    };

/** Every required angle must be present, and the total must reach the species minimum. */
export function checkPhotoSet(
  rule: SpeciesPhotoRule,
  photos: ReadonlyArray<{ angle: PhotoAngle }>,
): PhotoCheck {
  const present = new Set(photos.map((p) => p.angle));
  const missingAngles = rule.requiredAngles.filter((a) => !present.has(a));
  if (missingAngles.length > 0) {
    return {
      ok: false,
      code: "PHOTOS_MISSING_ANGLE",
      missingAngles,
      needed: Math.max(rule.minPhotos - photos.length, missingAngles.length),
    };
  }
  if (photos.length < rule.minPhotos) {
    return {
      ok: false,
      code: "PHOTOS_TOO_FEW",
      missingAngles: [],
      needed: rule.minPhotos - photos.length,
    };
  }
  return { ok: true };
}

/** A species can be added inside a farm only if it is a LARGE animal listed for that farm type. */
export function speciesAllowedInFarm(
  species: { kind: "LARGE" | "PET"; farmTypeCodes: readonly string[] },
  farmType: string,
): boolean {
  return species.kind === "LARGE" && species.farmTypeCodes.includes(farmType);
}

/** Approximate date of birth from an age in months (the 15th is used to avoid month-edge drift). */
export function dobFromAgeMonths(ageMonths: number, now: Date = new Date()): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15));
  d.setUTCMonth(d.getUTCMonth() - Math.max(0, Math.floor(ageMonths)));
  return d;
}

export function ageMonthsFromDob(dob: Date, now: Date = new Date()): number {
  const months =
    (now.getUTCFullYear() - dob.getUTCFullYear()) * 12 + (now.getUTCMonth() - dob.getUTCMonth());
  return Math.max(0, months);
}

const ANGLE_ORDER: readonly string[] = ["LEFT", "RIGHT", "FRONT", "REAR", "TOP", "BOTTOM", "OTHER"];

/**
 * Photos are never overwritten: every upload is a dated snapshot. The "current" set is the newest
 * photo for each angle; everything else is history (newest first).
 */
export function splitCurrentAndHistory<T extends { angle: string; createdAt: Date; sortOrder?: number }>(
  photos: readonly T[],
): { current: T[]; history: T[] } {
  const newestFirst = [...photos].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (b.sortOrder ?? 0) - (a.sortOrder ?? 0),
  );
  const seen = new Set<string>();
  const current: T[] = [];
  const history: T[] = [];
  for (const p of newestFirst) {
    if (seen.has(p.angle)) history.push(p);
    else {
      seen.add(p.angle);
      current.push(p);
    }
  }
  current.sort((a, b) => ANGLE_ORDER.indexOf(a.angle) - ANGLE_ORDER.indexOf(b.angle));
  return { current, history };
}
