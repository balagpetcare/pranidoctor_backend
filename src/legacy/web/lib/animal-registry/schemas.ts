import { z } from "zod";

const trimmed = (max: number) => z.string().trim().max(max).optional();
const angle = z.enum(["LEFT", "RIGHT", "FRONT", "REAR", "TOP", "BOTTOM", "OTHER"]);

/** One uploaded photo. The file itself is uploaded first via /api/mobile/upload (purpose ANIMAL_PHOTO). */
export const photoInputSchema = z
  .object({
    angle,
    mediaAssetId: z.string().trim().min(1).max(100).optional(),
    url: z.string().trim().url().max(2000).optional(),
  })
  .strict()
  .refine((p) => p.mediaAssetId != null || p.url != null, {
    message: "Each photo needs a mediaAssetId or a url",
    path: ["mediaAssetId"],
  });

/** Optional weight/size data the owner already has. Nothing here is required. */
export const measurementInputSchema = z
  .object({
    source: z.enum(["TAPE", "KNOWN", "ESTIMATE"]),
    weightKg: z.coerce.number().positive().max(99999).optional(),
    heartGirthCm: z.coerce.number().positive().max(999).optional(),
    bodyLengthCm: z.coerce.number().positive().max(999).optional(),
    note: trimmed(500),
  })
  .strict()
  .superRefine((m, ctx) => {
    const hasAny = m.weightKg != null || m.heartGirthCm != null || m.bodyLengthCm != null;
    if (!hasAny) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Provide a weight or a tape measurement", path: ["weightKg"] });
    }
    if (m.source === "TAPE" && m.heartGirthCm == null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Tape measurement needs chest girth", path: ["heartGirthCm"] });
    }
    if ((m.source === "KNOWN" || m.source === "ESTIMATE") && m.weightKg == null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "A known or estimated weight needs weightKg", path: ["weightKg"] });
    }
  });

export const createAnimalBodySchema = z
  .object({
    speciesCode: z.string().trim().min(1).max(40),
    breedCode: trimmed(60),
    breedNote: trimmed(200),
    /** Optional: animals can be registered first and added to a farm later. Pets are never placed in a farm. */
    farmId: z.string().trim().min(1).max(100).optional(),
    name: trimmed(120),
    sex: z.enum(["MALE", "FEMALE", "UNKNOWN"]).optional(),
    dateOfBirth: z.string().trim().optional(),
    ageMonths: z.coerce.number().int().min(0).max(1200).optional(),
    color: trimmed(80),
    tagNumber: trimmed(120),
    notes: trimmed(4000),
    photos: z.array(photoInputSchema).min(1).max(12),
    measurement: measurementInputSchema.optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.dateOfBirth != null && b.ageMonths != null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Provide only one of dateOfBirth or ageMonths", path: ["dateOfBirth"] });
    }
    if (b.dateOfBirth != null) {
      const d = new Date(b.dateOfBirth);
      if (Number.isNaN(d.getTime())) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "dateOfBirth must be a valid ISO date", path: ["dateOfBirth"] });
      } else if (d > new Date()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "dateOfBirth cannot be in the future", path: ["dateOfBirth"] });
      }
    }
  });

export const patchAnimalBodySchema = z
  .object({
    /** Explicit terminal status; existing records remain available in history. */
    status: z.enum(["SOLD", "DECEASED"]).optional(),
    breedCode: trimmed(60),
    breedNote: trimmed(200),
    name: trimmed(120),
    sex: z.enum(["MALE", "FEMALE", "UNKNOWN"]).optional(),
    dateOfBirth: z.string().trim().optional(),
    ageMonths: z.coerce.number().int().min(0).max(1200).optional(),
    color: trimmed(80),
    tagNumber: trimmed(120),
    notes: trimmed(4000),
    /** String = move into this farm, null = take out of its farm. */
    farmId: z.string().trim().min(1).max(100).nullable().optional(),
  })
  .strict()
  .refine((b) => !(b.dateOfBirth != null && b.ageMonths != null), {
    message: "Provide only one of dateOfBirth or ageMonths",
    path: ["dateOfBirth"],
  })
  .refine((b) => {
    if (b.dateOfBirth == null) return true;
    const d = new Date(b.dateOfBirth);
    return !Number.isNaN(d.getTime()) && d <= new Date();
  }, {
    message: "dateOfBirth must be a valid date in the past",
    path: ["dateOfBirth"],
  });

export const assignAnimalsBodySchema = z
  .object({ animalIds: z.array(z.string().trim().min(1).max(100)).min(1).max(200) })
  .strict();

export const addPhotoBodySchema = z.object({ photo: photoInputSchema }).strict();
export const addMeasurementBodySchema = z.object({ measurement: measurementInputSchema }).strict();

export const catalogQuerySchema = z.object({
  /** Limit to species that may be added inside this farm (checks the farm's type). */
  farmId: z.string().trim().min(1).max(100).optional(),
  kind: z.enum(["LARGE", "PET"]).optional(),
});

export type CreateAnimalBody = z.infer<typeof createAnimalBodySchema>;
export type PatchAnimalBody = z.infer<typeof patchAnimalBodySchema>;
export type PhotoInput = z.infer<typeof photoInputSchema>;
export type MeasurementInput = z.infer<typeof measurementInputSchema>;
