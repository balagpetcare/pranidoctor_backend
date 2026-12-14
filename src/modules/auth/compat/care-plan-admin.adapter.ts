import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { DEFAULT_NEW_ANIMAL_POLICY, NEW_ANIMAL_POLICY_LIMITS, validateNewAnimalPolicy } from '../../care-plan/new-animal.rules.js';
import { loadNewAnimalPolicy, saveNewAnimalPolicy } from '../../care-plan/new-animal.service.js';

const policySchema = z
  .object({
    enabled: z.boolean(),
    dewormWaitDays: z.number().int(),
    vaccineGapDays: z.number().int(),
    maxHoldDays: z.number().int(),
    newWindowDays: z.number().int(),
  })
  .strict();

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** GET /api/admin/care-plan/new-animal-policy — the days a new animal waits (dewormer first, vaccine after it). */
export async function handleAdminNewAnimalPolicyGet(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  return jsonOk({ policy: await loadNewAnimalPolicy(), defaults: DEFAULT_NEW_ANIMAL_POLICY, limits: NEW_ANIMAL_POLICY_LIMITS });
}

/** PUT /api/admin/care-plan/new-animal-policy — save the days; applies to every animal's care plan straight away. */
export async function handleAdminNewAnimalPolicyPut(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = policySchema.safeParse(await readJson(request));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422, { detail: p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  const problems = validateNewAnimalPolicy(p.data);
  if (problems.length > 0) return jsonError('VALIDATION_ERROR', problems[0] ?? 'তথ্য সঠিক নয়', 422, { detail: problems });
  return jsonOk({ policy: await saveNewAnimalPolicy(p.data) });
}
