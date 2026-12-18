/** Validate locally by default. --apply inserts inactive suggestions without overwriting admin edits. */
import { doctorCatalogCategories, doctorCatalogItems, validateDoctorCatalog } from './doctor_service_catalog.data.js';

async function main() {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== '--apply' && a !== '--dry-run') || (args.includes('--apply') && args.includes('--dry-run'))) {
    throw new Error('Use --dry-run or --apply.');
  }
  validateDoctorCatalog();
  if (!args.includes('--apply')) {
    console.log(JSON.stringify({ mode: 'dry-run', categories: doctorCatalogCategories.length, items: doctorCatalogItems.length }));
    return;
  }
  const { loadEnvironment } = await import('../../src/shared/config/load-env.js');
  loadEnvironment();
  const { prisma, disconnectPrisma } = await import('../../src/lib/prisma.js');
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7274011)`;
      const ids = new Map<string, string>();
      let categoriesCreated = 0;
      let itemsCreated = 0;
      for (const c of doctorCatalogCategories) {
        const parentId = c.parent ? ids.get(c.parent) : null;
        if (c.parent && !parentId) throw new Error(`Missing parent: ${c.key}`);
        const existing = await tx.catalogCategory.findUnique({ where: { key: c.key } });
        if (existing && (existing.parentId !== parentId || existing.speciesTrack !== c.track)) {
          throw new Error(`Category key conflicts with existing configuration: ${c.key}`);
        }
        const row = existing ?? await tx.catalogCategory.create({ data: {
          key: c.key, nameBn: c.nameBn, parentId: parentId ?? null, speciesTrack: c.track,
        } });
        if (!existing) categoriesCreated++;
        ids.set(c.key, row.id);
      }
      for (const item of doctorCatalogItems) {
        if (await tx.serviceCatalogItem.findUnique({ where: { key: item.key } })) continue;
        const categoryId = ids.get(item.categoryKey);
        if (!categoryId) throw new Error(`Missing category: ${item.categoryKey}`);
        await tx.serviceCatalogItem.create({ data: {
          key: item.key, titleBn: item.title, description: item.description,
          category: item.category, mode: item.mode, providerKinds: ['DOCTOR'], species: item.species,
          isActive: false, categories: { create: { categoryId } },
        } });
        itemsCreated++;
      }
      return { categoriesCreated, itemsCreated };
    }, { timeout: 120_000 });
    console.log(JSON.stringify({ mode: 'apply', ...result }));
  } finally {
    await disconnectPrisma();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Catalog seed failed');
  process.exitCode = 1;
});
