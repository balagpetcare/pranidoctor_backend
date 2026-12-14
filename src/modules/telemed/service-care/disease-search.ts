import { getPrisma } from '../../../shared/database/prisma.js';

export type DiseaseSuggestion = { code: string; nameBn: string; nameEn: string; isNotifiable: boolean };

/** Active catalogue diseases whose Bengali or English name or code contains the query; up to 20. */
export async function searchDiseases(q: string, species?: string): Promise<DiseaseSuggestion[]> {
  const term = q.trim().slice(0, 60);
  if (term.length < 1) return [];
  const rows = await getPrisma().diseaseCatalog.findMany({
    where: {
      isActive: true,
      OR: [
        { nameBn: { contains: term, mode: 'insensitive' } },
        { nameEn: { contains: term, mode: 'insensitive' } },
        { code: { contains: term, mode: 'insensitive' } },
      ],
    },
    orderBy: [{ nameEn: 'asc' }],
    take: 40,
    select: { code: true, nameBn: true, nameEn: true, isNotifiable: true, speciesGroups: true },
  });
  const sp = species?.trim().toLowerCase();
  const filtered = sp ? rows.filter((r) => r.speciesGroups.length === 0 || r.speciesGroups.includes(sp)) : rows;
  return filtered.slice(0, 20).map(({ speciesGroups: _s, ...r }) => r);
}
