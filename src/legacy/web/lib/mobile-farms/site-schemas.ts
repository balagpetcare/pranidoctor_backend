import { z } from "zod";

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === null ? null : v && v.length > 0 ? v : undefined));

const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,59}$/, "invalid code");

export const createSectionBodySchema = z
  .object({ type: code, subType: code.optional() })
  .strict();

export const updateSiteBodySchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    coverPhotoUrl: z
      .string()
      .trim()
      .max(2000)
      .regex(/^(https?:\/\/|\/)\S+$/, "invalid url")
      .nullable()
      .optional(),
    divisionId: text(100),
    districtId: text(100),
    upazilaId: text(100),
    unionId: text(100),
    villageId: text(100),
    villageName: text(200),
    line1: text(500),
    locationLabel: text(500),
  })
  .strict();

export type CreateSectionBody = z.infer<typeof createSectionBodySchema>;
export type UpdateSiteBody = z.infer<typeof updateSiteBodySchema>;
