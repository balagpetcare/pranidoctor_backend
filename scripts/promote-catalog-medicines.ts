/**
 * Promotes the staged medicine batch (CatalogStagingMedicine) into the live catalog tables
 * (CatalogMedicineGeneric / CatalogMedicine / CatalogMedicineVariant).
 *
 *   npx tsx scripts/promote-catalog-medicines.ts            # dry-run (counts only)
 *   npx tsx scripts/promote-catalog-medicines.ts --apply    # writes
 *
 * Idempotent: rows are matched by their unique `code`; existing live rows (and anything a doctor edited on them)
 * are never overwritten. Staging rows are marked PROMOTED. There is no vet-verification step.
 */
import { openDb } from './catalog-medicine/db.js';
import { mapMedicine, type StagedMedicinePayload } from './catalog-medicine/promote-map.js';

const CHUNK = 500;

async function main() {
  const apply = process.argv.includes('--apply');
  const { prisma, close } = await openDb();
  try {
    const batch = await prisma.catalogImportBatch.findFirst({
      where: { kind: 'MEDICINES', status: 'STAGED' },
      orderBy: { createdAt: 'desc' },
    });
    if (!batch) throw new Error('No STAGED medicines batch. Run: npm run db:import:catalog-staging -- --apply');

    const pending = await prisma.catalogStagingMedicine.count({
      where: { batchId: batch.id, promotedAt: null },
    });
    console.log(`batch ${batch.id}: ${batch.recordCount} staged, ${pending} not yet promoted`);
    if (!apply) {
      console.log('dry-run — nothing written (use --apply).');
      return;
    }

    let medicines = 0;
    let variants = 0;
    let generics = 0;
    for (;;) {
      const rows = await prisma.catalogStagingMedicine.findMany({
        where: { batchId: batch.id, promotedAt: null },
        orderBy: { code: 'asc' },
        take: CHUNK,
      });
      if (rows.length === 0) break;

      const mapped = rows.map((r) => mapMedicine(r.payload as unknown as StagedMedicinePayload));

      const genericRows = new Map<string, string>();
      for (const m of mapped) if (m.generic) genericRows.set(m.generic.code, m.generic.name);
      if (genericRows.size) {
        const res = await prisma.catalogMedicineGeneric.createMany({
          data: [...genericRows].map(([code, name]) => ({ code, name })),
          skipDuplicates: true,
        });
        generics += res.count;
      }
      const genericIds = new Map(
        (
          await prisma.catalogMedicineGeneric.findMany({
            where: { code: { in: [...genericRows.keys()] } },
            select: { id: true, code: true },
          })
        ).map((g) => [g.code, g.id]),
      );

      const medRes = await prisma.catalogMedicine.createMany({
        data: mapped.map(({ medicine: { genericCode, ...m } }) => ({
          ...m,
          genericId: genericCode ? (genericIds.get(genericCode) ?? null) : null,
        })),
        skipDuplicates: true,
      });
      medicines += medRes.count;

      const medIds = new Map(
        (
          await prisma.catalogMedicine.findMany({
            where: { code: { in: mapped.map((m) => m.medicine.code) } },
            select: { id: true, code: true },
          })
        ).map((m) => [m.code, m.id]),
      );
      const varData = mapped.flatMap((m) =>
        m.variants.map(({ medicineCode, listing, images, ...v }) => ({
          ...v,
          medicineId: medIds.get(medicineCode)!,
          listing: (listing ?? undefined) as never,
          images: (images ?? undefined) as never,
        })),
      );
      const varRes = await prisma.catalogMedicineVariant.createMany({ data: varData, skipDuplicates: true });
      variants += varRes.count;

      await prisma.catalogStagingMedicine.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { reviewState: 'PROMOTED', promotedAt: new Date() },
      });
      process.stdout.write(`\rpromoted ${medicines} medicines`);
    }
    console.log(`\ndone: +${generics} generics, +${medicines} medicines, +${variants} variants`);
    const live = await prisma.catalogMedicine.count();
    console.log(`live CatalogMedicine rows now: ${live}`);
  } finally {
    await close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
