export type RegistryErrorCode =
  | "SPECIES_NOT_FOUND"
  | "BREED_NOT_FOUND"
  | "FARM_NOT_FOUND"
  | "FARM_REQUIRED"
  | "SPECIES_NOT_ALLOWED_IN_FARM"
  | "PET_CANNOT_JOIN_FARM"
  | "PHOTOS_MISSING_ANGLE"
  | "PHOTOS_TOO_FEW"
  | "ANIMAL_NOT_FOUND"
  | "ANIMAL_NOT_ACTIVE"
  | "TAG_ALREADY_USED";

const STATUS: Record<RegistryErrorCode, number> = {
  SPECIES_NOT_FOUND: 422,
  BREED_NOT_FOUND: 422,
  FARM_NOT_FOUND: 404,
  FARM_REQUIRED: 422,
  SPECIES_NOT_ALLOWED_IN_FARM: 422,
  PET_CANNOT_JOIN_FARM: 422,
  PHOTOS_MISSING_ANGLE: 422,
  PHOTOS_TOO_FEW: 422,
  ANIMAL_NOT_FOUND: 404,
  ANIMAL_NOT_ACTIVE: 409,
  TAG_ALREADY_USED: 409,
};

export class AnimalRegistryError extends Error {
  readonly status: number;
  constructor(
    readonly code: RegistryErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AnimalRegistryError";
    this.status = STATUS[code];
  }
}
