/** Pure rules for the admin animal directory: query parsing and search classification. No database. */
import { z } from 'zod';

import { normalizeBdMobilePhone } from '../auth/phone.js';
import { decodeCursor, latinDigits, SEARCH_MIN_LENGTH } from '../customer-directory/directory.rules.js';
import { STAGES } from '../farm-ops/stage.rules.js';

export const ANIMAL_STATUSES = ['ACTIVE', 'SOLD', 'DECEASED', 'ARCHIVED'] as const;
export const ANIMAL_SEXES = ['FEMALE', 'MALE', 'UNKNOWN'] as const;

const id = z.string().trim().min(1).max(60);
const code = z.string().trim().min(1).max(60);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cursor = z.string().max(400).refine((v) => decodeCursor(v) !== null, 'Invalid cursor');

export const animalQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    species: code.optional(),
    /** Only together with a species: breed codes repeat between species. */
    breed: code.optional(),
    status: z.enum(ANIMAL_STATUSES).optional(),
    stage: z.enum(STAGES).optional(),
    sex: z.enum(ANIMAL_SEXES).optional(),
    /** Animals of one person: a user id or a customer profile id. */
    owner: id.optional(),
    /** Registered on or after / on or before, as calendar days in Bangladesh. */
    from: day.optional(),
    to: day.optional(),
    after: cursor.optional(),
    before: cursor.optional(),
    limit: z.coerce.number().int().min(10).max(100).default(30),
  })
  .refine((v) => !(v.after && v.before), 'Use either after or before')
  .refine((v) => !v.breed || v.species, 'Choose a species before a breed');
export type AnimalQuery = z.infer<typeof animalQuerySchema>;

export type AnimalSearch =
  /** The owner's complete phone number: every stored spelling of it. */
  | { kind: 'phone'; exact: string[] }
  | { kind: 'id'; id: string }
  /** Animal name, tag, ear tag / RFID / farm code, or the owner's name, in each way the digits may be written. */
  | { kind: 'text'; variants: string[] }
  | { kind: 'too_short' };

const BENGALI = '০১২৩৪৫৬৭৮৯';
const bengaliDigits = (s: string): string => s.replace(/\d/g, (d) => BENGALI[Number(d)]!);

export function classifyAnimalSearch(raw: string): AnimalSearch {
  const text = raw.trim();
  if ([...text].length < SEARCH_MIN_LENGTH) return { kind: 'too_short' };
  const compact = latinDigits(text).replace(/[\s()+-]/g, '');
  const full = /^\d+$/.test(compact) ? normalizeBdMobilePhone(compact) : null;
  if (full) return { kind: 'phone', exact: [full, `+${full}`, full.slice(2), full.slice(3)] };
  if (/^c[a-z0-9]{20,30}$/.test(text)) return { kind: 'id', id: text };
  return { kind: 'text', variants: [...new Set([text, latinDigits(text), bengaliDigits(text)])] };
}
