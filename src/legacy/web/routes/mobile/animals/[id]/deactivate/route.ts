import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { registryErrorResponse } from "@/lib/animal-registry/http";
import { archiveAnimal } from "@/lib/animal-registry/service";
import { requireMobileCustomer } from "@/lib/mobile-auth/guard";

const text = (max: number) => z.string().trim().min(1).max(max).optional();

/** Every field is optional: older app versions send no body and simply archive. */
const bodySchema = z
  .object({
    reason: z.enum(["SOLD", "DECEASED", "TRANSFERRED"]).optional(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine((v) => {
        const d = new Date(`${v}T00:00:00.000Z`);
        // Dhaka is UTC+6, so "today" there can be a day ahead of UTC.
        return Number.isFinite(d.getTime()) && d.toISOString().startsWith(v) && d.getTime() <= Date.now() + 6 * 3_600_000;
      })
      .optional(),
    buyer: text(120),
    priceTk: z.number().positive().max(100_000_000).optional(),
    weightKg: z.number().positive().max(2000).optional(),
    note: text(300),
  })
  .strict();

type RouteParams = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: RouteParams) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const raw = await request.text();
  let json: unknown = {};
  if (raw.trim()) {
    try {
      json = JSON.parse(raw);
    } catch {
      return jsonError("INVALID_JSON", "Request body must be JSON", 400);
    }
  }
  const parsed = bodySchema.safeParse(json ?? {});
  if (!parsed.success) return jsonError("VALIDATION_ERROR", "তথ্য সঠিক নয়", 422, parsed.error.flatten());
  try {
    return jsonOk({ animal: await archiveAnimal(auth.ctx.customerProfileId, id, parsed.data) });
  } catch (e) {
    return registryErrorResponse(e, "Could not archive animal");
  }
}
