/**
 * Question bank for doctor question forms. Content lives in the database and is edited by
 * admins; the apps only read it. Reads are cached briefly in memory (cleared on every admin write).
 */
import { z } from 'zod';

import { getPrisma } from '../../../shared/database/prisma.js';

const slug = z.string().trim().regex(/^[a-z0-9_]{2,40}$/, 'কোড ছোট হাতের ইংরেজি অক্ষর, সংখ্যা ও _ দিয়ে লিখুন');
const optText = z.string().trim().min(1).max(60);

export const categoryInput = z.object({
  code: slug,
  title: z.string().trim().min(1).max(80),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  isActive: z.boolean().optional(),
});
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
        questions: c.items.map((i) => ({ code: i.code, text: i.text, type: i.type, options: strList(i.options), unit: i.unit, key: i.answerKey, species: strList(i.species) })),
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
        return prisma.telemedQuestionItem.create({ data: defined({ ...d, options: d.options ?? [], species: d.species ?? [], unit: d.unit || null, answerKey: d.answerKey || null }) });
      }
      if (op === 'update') {
        const d = itemInput.innerType().partial().parse(input);
        return prisma.telemedQuestionItem.update({ where: { id: id! }, data: defined({ ...d, ...(d.unit !== undefined ? { unit: d.unit || null } : {}), ...(d.answerKey !== undefined ? { answerKey: d.answerKey || null } : {}) }) });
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
};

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
      group: groups.find((g) => strList(g.speciesCodes).includes(s.code))?.code ?? null,
      breeds: s.breeds.map((b) => ({ code: b.code, label: b.labelBn })),
    })),
  };
  catalogCache = { at: now, value };
  return value;
}
