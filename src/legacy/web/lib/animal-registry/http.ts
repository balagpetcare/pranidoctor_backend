import { ZodError, type ZodTypeAny, type z } from "zod";

import { jsonError } from "@/lib/api-response";

import { AnimalRegistryError } from "./errors.js";

/** Reads the JSON body and validates it. Returns the parsed value or a ready error Response. */
export async function parseJsonBody<S extends ZodTypeAny>(
  request: Request,
  schema: S,
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return { ok: false, response: jsonError("INVALID_JSON", "Request body must be JSON", 400) };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      response: jsonError("VALIDATION_ERROR", "Invalid payload", 422, parsed.error.flatten()),
    };
  }
  return { ok: true, data: parsed.data };
}

/** Maps registry errors to API errors; anything unexpected becomes a generic 500. */
export function registryErrorResponse(e: unknown, fallback: string): Response {
  if (e instanceof AnimalRegistryError) return jsonError(e.code, e.message, e.status, e.details);
  if (e instanceof ZodError) return jsonError("VALIDATION_ERROR", "Invalid payload", 422, e.flatten());
  return jsonError("DATABASE_ERROR", fallback, 500);
}
