import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { normalizeNewAnimalPolicy, type NewAnimalPolicy } from './new-animal.rules.js';

export const NEW_ANIMAL_POLICY_KEY = 'care-plan.new-animal-policy';

export async function loadNewAnimalPolicy(): Promise<NewAnimalPolicy> {
  const row = await getPrisma().setting.findUnique({ where: { key: NEW_ANIMAL_POLICY_KEY } });
  return normalizeNewAnimalPolicy(row?.valueJson ?? null);
}

export async function saveNewAnimalPolicy(policy: NewAnimalPolicy): Promise<NewAnimalPolicy> {
  const valueJson = policy as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({ where: { key: NEW_ANIMAL_POLICY_KEY }, create: { key: NEW_ANIMAL_POLICY_KEY, valueJson }, update: { valueJson } });
  return policy;
}
