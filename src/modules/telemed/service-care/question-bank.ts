import { Prisma } from '../../../generated/prisma/index.js';
/**
 * Question bank for doctor question forms. Content lives in the database and is edited by
 * admins; the apps only read it. Reads are cached briefly in memory (cleared on every admin write).
 */
import { z } from 'zod';

import { getPrisma } from '../../../shared/database/prisma.js';
import { BIRD_SPECIES } from '../../service-flow/bird-species.catalog.js';

const slug = z.string().trim().regex(/^[a-z0-9_]{2,40}$/, 'কোড ছোট হাতের ইংরেজি অক্ষর, সংখ্যা ও _ দিয়ে লিখুন');
const optText = z.string().trim().min(1).max(60);

export const categoryInput = z.object({
  code: slug,
  title: z.string().trim().min(1).max(80),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  isActive: z.boolean().optional(),
});
const itemFlags = z
  .object({
    options: z.array(optText).max(12).optional(),
    above: z.number().finite().optional(),
    below: z.number().finite().optional(),
  })
  .nullish();
export const itemInput = z
  .object({
    code: slug,
    categoryId: z.string().trim().min(1),
    text: z.string().trim().min(1).max(200),
    type: z.enum(['single', 'multi', 'number', 'text']),
    options: z.array(optText).max(12).optional(),
    unit: z.string().trim().max(20).nullish(),
    answerKey: slug.nullish(),
    species: z.array(slug).max(12).optional(),
    /// MALE | FEMALE; omit for both. Milk and pregnancy questions are FEMALE.
    sex: z.enum(['MALE', 'FEMALE']).nullish(),
    /// Admin-set notable-answer rule: which options, or which number range, the doctor app should highlight.
    flags: itemFlags,
    sortOrder: z.number().int().min(0).max(100000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => (v.type !== 'single' && v.type !== 'multi') || (v.options?.length ?? 0) >= 2, { message: 'বাছাইয়ের প্রশ্নে কমপক্ষে ২টি বিকল্প দিন', path: ['options'] });
export const groupInput = z.object({
  code: slug,
  label: z.string().trim().min(1).max(60),
  speciesCodes: z.array(z.string().trim().min(1).max(60)).max(60).optional(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  isActive: z.boolean().optional(),
});
export const termInput = z.object({
  kind: z.enum(['SIGN', 'DISEASE', 'TEST']),
  code: slug.max(60),
  label: z.string().trim().min(1).max(120),
  groups: z.array(slug).max(12).optional(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  isActive: z.boolean().optional(),
});
export const setInput = z.object({
  title: z.string().trim().min(1).max(80),
  itemCodes: z.array(slug).min(1).max(30),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  isActive: z.boolean().optional(),
});

export type BankItemDto = {
  code: string;
  text: string;
  type: string;
  options: string[];
  unit: string | null;
  key: string | null;
  species: string[];
  /** MALE / FEMALE when the question only applies to one sex; null for both. */
  sex?: string | null;
  flags: { options?: string[]; above?: number; below?: number } | null;
};
export type BankDto = {
  speciesGroups: Array<{ code: string; label: string }>;
  categories: Array<{ code: string; title: string; questions: BankItemDto[] }>;
  sets: Array<{ id: string; title: string; itemCodes: string[] }>;
};

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

let cache: { at: number; value: BankDto } | null = null;
let termsCache: { at: number; value: TermsDto } | null = null;
let catalogCache: { at: number; value: CatalogDto } | null = null;
const CACHE_MS = 60_000;
export function clearQuestionBankCache(): void {
  cache = null;
  catalogCache = null;
  termsCache = null;
}

/** What the apps see: active content only, in display order. */
export async function readQuestionBank(now = Date.now()): Promise<BankDto> {
  if (cache && now - cache.at < CACHE_MS) return cache.value;
  const prisma = getPrisma();
  const [groups, cats, sets] = await Promise.all([
    prisma.telemedSpeciesGroup.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] }),
    prisma.telemedQuestionCategory.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      include: { items: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] } },
    }),
    prisma.telemedQuestionSet.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }] }),
  ]);
  const value: BankDto = {
    speciesGroups: groups.map((g) => ({ code: g.code, label: g.label })),
    categories: cats
      .filter((c) => c.items.length > 0)
      .map((c) => ({
        code: c.code,
        title: c.title,
        questions: c.items.map((i) => ({ code: i.code, text: i.text, type: i.type, options: strList(i.options), unit: i.unit, key: i.answerKey, species: strList(i.species), sex: i.sex, flags: (i.flags as BankItemDto['flags']) ?? null })),
      })),
    sets: sets.map((s) => ({ id: s.id, title: s.title, itemCodes: strList(s.itemCodes) })),
  };
  cache = { at: now, value };
  return value;
}

export class BankError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'CONFLICT' | 'IN_USE',
    message: string,
  ) {
    super(message);
  }
}

/** Prisma (exactOptionalPropertyTypes) rejects explicit undefined: drop unset keys before writing. */
const defined = (o: object): never => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as never;

const isUnique = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

/** Admin side: everything, including switched-off content. */
export async function adminReadQuestionBank() {
  const prisma = getPrisma();
  const [groups, species, categories, items, sets, terms] = await Promise.all([
    prisma.telemedSpeciesGroup.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] }),
    prisma.animalSpecies.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { labelBn: 'asc' }], select: { code: true, labelBn: true } }),
    prisma.telemedQuestionCategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }] }),
    prisma.telemedQuestionItem.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
    prisma.telemedQuestionSet.findMany({ orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }] }),
    prisma.telemedClinicalTerm.findMany({ orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { label: 'asc' }] }),
  ]);
  return {
    terms: terms.map((t) => ({ ...t, groups: strList(t.groups) })),
    speciesGroups: groups.map((g) => ({ ...g, speciesCodes: strList(g.speciesCodes) })),
    speciesCatalog: species.map((x) => ({ code: x.code, label: x.labelBn })),
    categories,
    items: items.map((i) => ({ ...i, options: strList(i.options), species: strList(i.species) })),
    sets: sets.map((s) => ({ ...s, itemCodes: strList(s.itemCodes) })),
  };
}

export async function adminWrite(kind: 'category' | 'item' | 'set' | 'group' | 'term', op: 'create' | 'update' | 'delete', input: unknown, id?: string) {
  const prisma = getPrisma();
  try {
    const out = await run();
    clearQuestionBankCache();
    return out;
  } catch (e) {
    if (isUnique(e)) throw new BankError('CONFLICT', 'এই কোড আগে থেকেই আছে');
    if (typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2025') throw new BankError('NOT_FOUND', 'পাওয়া যায়নি');
    throw e;
  }

  async function run() {
    if (kind === 'group') {
      if (op === 'create') return prisma.telemedSpeciesGroup.create({ data: defined(groupInput.parse(input)) });
      if (op === 'update') return prisma.telemedSpeciesGroup.update({ where: { id: id! }, data: defined(groupInput.partial().parse(input)) });
      const g = await prisma.telemedSpeciesGroup.findUnique({ where: { id: id! }, select: { code: true } });
      if (!g) throw new BankError('NOT_FOUND', 'পাওয়া যায়নি');
      const used = (await prisma.telemedQuestionItem.findMany({ select: { species: true } })).some((i) => strList(i.species).includes(g.code));
      if (used) throw new BankError('IN_USE', 'এই গ্রুপে প্রশ্ন বরাদ্দ আছে। আগে প্রশ্নগুলো থেকে সরান বা গ্রুপটি বন্ধ করুন');
      return prisma.telemedSpeciesGroup.delete({ where: { id: id! } });
    }
    if (kind === 'term') {
      if (op === 'create') {
        const d = termInput.parse(input);
        return prisma.telemedClinicalTerm.create({ data: defined({ ...d, groups: d.groups ?? [] }) });
      }
      if (op === 'update') return prisma.telemedClinicalTerm.update({ where: { id: id! }, data: defined(termInput.partial().parse(input)) });
      return prisma.telemedClinicalTerm.delete({ where: { id: id! } });
    }
    if (kind === 'category') {
      if (op === 'create') return prisma.telemedQuestionCategory.create({ data: defined(categoryInput.parse(input)) });
      if (op === 'update') return prisma.telemedQuestionCategory.update({ where: { id: id! }, data: defined(categoryInput.partial().parse(input)) });
      if ((await prisma.telemedQuestionItem.count({ where: { categoryId: id! } })) > 0) throw new BankError('IN_USE', 'এই বিভাগে প্রশ্ন আছে। আগে প্রশ্নগুলো সরান বা বিভাগটি বন্ধ করুন');
      return prisma.telemedQuestionCategory.delete({ where: { id: id! } });
    }
    if (kind === 'item') {
      if (op === 'create') {
        const d = itemInput.parse(input);
        return prisma.telemedQuestionItem.create({ data: defined({ ...d, options: d.options ?? [], species: d.species ?? [], unit: d.unit || null, answerKey: d.answerKey || null, flags: d.flags ?? Prisma.JsonNull }) });
      }
      if (op === 'update') {
        const d = itemInput.innerType().partial().parse(input);
        return prisma.telemedQuestionItem.update({
          where: { id: id! },
          data: defined({
            ...d,
            ...(d.unit !== undefined ? { unit: d.unit || null } : {}),
            ...(d.answerKey !== undefined ? { answerKey: d.answerKey || null } : {}),
            ...(d.flags !== undefined ? { flags: d.flags ?? Prisma.JsonNull } : {}),
          }),
        });
      }
      return prisma.telemedQuestionItem.delete({ where: { id: id! } });
    }
    if (op === 'create') return prisma.telemedQuestionSet.create({ data: defined(setInput.parse(input)) });
    if (op === 'update') return prisma.telemedQuestionSet.update({ where: { id: id! }, data: defined(setInput.partial().parse(input)) });
    return prisma.telemedQuestionSet.delete({ where: { id: id! } });
  }
}

export type TermDto = { code: string; label: string; groups: string[] };
export type TermsDto = { signs: TermDto[]; diseases: TermDto[]; tests: TermDto[] };

/** Signs, diseases and tests for the prescription wizard (active only). The app filters by the animal's species group. */
export async function readClinicalTerms(now = Date.now()): Promise<TermsDto> {
  if (termsCache && now - termsCache.at < CACHE_MS) return termsCache.value;
  const rows = await getPrisma().telemedClinicalTerm.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] });
  const pick = (kind: string): TermDto[] => rows.filter((r) => r.kind === kind).map((r) => ({ code: r.code, label: r.label, groups: strList(r.groups) }));
  const value: TermsDto = { signs: pick('SIGN'), diseases: pick('DISEASE'), tests: pick('TEST') };
  termsCache = { at: now, value };
  return value;
}

export type CatalogDto = {
  species: Array<{ code: string; label: string; group: string | null; breeds: Array<{ code: string; label: string }> }>;
  /** Pet-bird types from the booking catalog (`BIRD_SPECIES`), the same list the add-animal flow offers. */
  birdSpecies: Array<{ code: string; label: string }>;
};

/**
 * Species codes are stored upper case (`COW`, `PET_BIRD`), while the apps send them lower case and the
 * admin group editor keeps whatever case was typed. Match a caller's code against the catalog ignoring
 * case and hand back the catalog's own spelling, so a group is actually found and stored rows agree.
 */
export function matchCatalogSpecies<T extends { code: string }>(species: readonly T[], raw: unknown): T | null {
  if (typeof raw !== 'string') return null;
  const needle = raw.trim();
  if (!/^[A-Za-z0-9_]{2,40}$/.test(needle)) return null;
  const upper = needle.toUpperCase();
  return species.find((s) => s.code.trim().toUpperCase() === upper) ?? null;
}

function groupOf(groups: ReadonlyArray<{ code: string; speciesCodes: unknown }>, speciesCode: string): string | null {
  const upper = speciesCode.trim().toUpperCase();
  return groups.find((g) => strList(g.speciesCodes).some((c) => c.trim().toUpperCase() === upper))?.code ?? null;
}

/** Species and breeds from the live animal catalog, each species tagged with its question-bank group. */
export async function readAnimalCatalog(now = Date.now()): Promise<CatalogDto> {
  if (catalogCache && now - catalogCache.at < CACHE_MS) return catalogCache.value;
  const prisma = getPrisma();
  const [species, groups] = await Promise.all([
    prisma.animalSpecies.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { labelBn: 'asc' }],
      select: {
        code: true,
        labelBn: true,
        breeds: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { labelBn: 'asc' }], select: { code: true, labelBn: true } },
      },
    }),
    prisma.telemedSpeciesGroup.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }] }),
  ]);
  const value: CatalogDto = {
    species: species.map((s) => ({
      code: s.code,
      label: s.labelBn,
      group: groupOf(groups, s.code),
      breeds: s.breeds.map((b) => ({ code: b.code, label: b.labelBn })),
    })),
    birdSpecies: BIRD_SPECIES.map(([code, labelBn]) => ({ code, label: labelBn })),
  };
  catalogCache = { at: now, value };
  return value;
}

/**
 * The questions for one animal: items whose species list is empty or contains the animal's group,
 * minus items whose answer is already known (answerKey in `known`), minus items restricted to the
 * other sex.
 *
 * An unknown group (null) keeps only the species-less questions. It used to keep every question,
 * which put udder and pregnancy questions in front of a bird, a dog or a rabbit consultation —
 * the doctor had to scroll past a hundred irrelevant lines to find the general ones.
 *
 * An unknown sex keeps sex-restricted questions too: an animal whose record has no sex is not a male
 * animal, and hiding the milk questions from a cow because the field was left empty loses more than
 * showing one line the doctor skips.
 *
 * Pure function: the route feeds it the cached bank and catalog.
 */
export function planForGroup(bank: BankDto, group: string | null, known: readonly string[] = [], sex: string | null = null) {
  const knownSet = new Set(known);
  const sexKey = sex ? sex.toUpperCase() : null;
  const categories = bank.categories
    .map((c) => ({
      code: c.code,
      title: c.title,
      questions: c.questions.filter(
        (q) =>
          (q.species.length === 0 || (group !== null && q.species.includes(group))) &&
          (!q.sex || sexKey === null || q.sex === sexKey) &&
          !(q.key && knownSet.has(q.key)),
      ),
    }))
    .filter((c) => c.questions.length > 0);
  // Only questions that actually apply to this animal survive filtering above. A quick set is offered
  // only when at least one of its questions applies — and its item codes are trimmed to those that do.
  // Before this, every set was returned unfiltered, so a pet bird was offered the cattle, lactation and
  // reproduction sets of other species (R9).
  const survivors = new Set(categories.flatMap((c) => c.questions.map((q) => q.code)));
  const sets = bank.sets
    .map((s) => ({ ...s, itemCodes: s.itemCodes.filter((code) => survivors.has(code)) }))
    .filter((s) => s.itemCodes.length > 0);
  return { group, categories, sets };
}

export type DoctorQuestionRow = {
  id: string; text: string; type: string; options: string[]; unit: string | null;
  groupCode: string | null; isActive: boolean; createdAt: Date;
};

/**
 * The doctor's own saved questions, newest last, optionally for one species group. An empty list for
 * a user without a doctor profile: reading is harmless, writing is what is guarded.
 */
export async function readDoctorQuestions(doctorUserId: string, groupCode: string | null): Promise<DoctorQuestionRow[]> {
  const prisma = getPrisma();
  const doctor = await prisma.doctorProfile.findUnique({ where: { userId: doctorUserId }, select: { id: true } });
  if (!doctor) return [];
  const rows = await prisma.telemedDoctorQuestion.findMany({
    where: { doctorUserId, isActive: true, ...(groupCode ? { groupCode } : {}) },
    orderBy: [{ createdAt: 'asc' }],
  });
  return rows.map((r) => ({
    id: r.id, text: r.text, type: r.type, options: strList(r.options), unit: r.unit,
    groupCode: r.groupCode, isActive: r.isActive, createdAt: r.createdAt,
  }));
}

/**
 * A doctor's own questions, in the shape the send screen reads.
 *
 * The code has to fit the 20-character `id` a sent form allows, so it is `dq` plus the tail of the
 * row id rather than the whole thing; `doctorQuestionId` carries the full id for deleting the saved
 * question. These codes never reach the shared bank, so they cannot collide with a bank code.
 */
export function doctorQuestionsAsItems(rows: readonly DoctorQuestionRow[]): Array<BankItemDto & { doctorQuestionId: string }> {
  return rows.map((r) => ({
    code: `dq${r.id.slice(-12)}`, text: r.text, type: r.type, options: r.options, unit: r.unit,
    key: null, species: [], sex: null, flags: null, doctorQuestionId: r.id,
  }));
}

export const doctorQuestionInput = z
  .object({
    text: z.string().trim().min(3).max(200),
    type: z.enum(['single', 'multi', 'number', 'text']),
    options: z.array(optText).max(12).optional(),
    unit: z.string().trim().max(20).nullish(),
    groupCode: z.string().trim().max(40).nullish(),
  })
  .refine((v) => (v.type !== 'single' && v.type !== 'multi') || (v.options?.length ?? 0) >= 2, {
    message: 'বাছাইয়ের প্রশ্নে কমপক্ষে ২টি বিকল্প দিন',
    path: ['options'],
  });

/** Saves a doctor's question for later reuse. Null when the caller has no doctor profile. */
export async function saveDoctorQuestion(doctorUserId: string, input: unknown): Promise<DoctorQuestionRow | null> {
  const d = doctorQuestionInput.parse(input);
  const prisma = getPrisma();
  const doctor = await prisma.doctorProfile.findUnique({ where: { userId: doctorUserId }, select: { id: true } });
  if (!doctor) return null;
  const row = await prisma.telemedDoctorQuestion.create({
    data: {
      doctorUserId,
      groupCode: d.groupCode?.trim() || null,
      text: d.text,
      type: d.type,
      options: d.options ?? [],
      unit: d.unit?.trim() || null,
    },
  });
  return {
    id: row.id, text: row.text, type: row.type, options: strList(row.options), unit: row.unit,
    groupCode: row.groupCode, isActive: row.isActive, createdAt: row.createdAt,
  };
}

/** Switches one of the doctor's own questions off. Only its own author can reach it. */
export async function deleteDoctorQuestion(doctorUserId: string, id: string): Promise<boolean> {
  const result = await getPrisma().telemedDoctorQuestion.updateMany({
    where: { id, doctorUserId },
    data: { isActive: false },
  });
  return result.count > 0;
}
