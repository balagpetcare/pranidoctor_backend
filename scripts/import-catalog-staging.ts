/**
 * Loads the shop catalog JSON files into the CatalogStaging* tables (staging only — nothing live reads them).
 *
 *   npx tsx scripts/import-catalog-staging.ts                      # dry-run, both files (writes nothing)
 *   npx tsx scripts/import-catalog-staging.ts --apply              # writes
 *   npx tsx scripts/import-catalog-staging.ts --kind products      # one file only (products | medicines)
 *   npx tsx scripts/import-catalog-staging.ts --dir ../data/catalog-import --apply
 *   npx tsx scripts/import-catalog-staging.ts --apply --replace    # drop the same file's earlier batch and reload
 *
 * Safe & re-runnable: a file is identified by its SHA-256. The same file is skipped if it is already STAGED; a batch
 * left in LOADING (interrupted run) is removed and reloaded. Every row lands DRAFT / PENDING; medicine clinical fields
 * (dose, withdrawal, contraindications) are empty until a veterinarian fills and verifies them.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadEnvironment } from '../src/shared/config/load-env.js';
import {
  mapMedicinesFile,
  mapProductsFile,
  sha256,
  validateMapped,
  type Mapped,
  type Stats,
} from './catalog-staging/map.js';

loadEnvironment();

const CHUNK = 500;
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

type Job = { kind: 'products' | 'medicines'; file: string };

async function main() {
  const apply = process.argv.includes('--apply');
  const replace = process.argv.includes('--replace');
  const only = arg('--kind');
  if (only && only !== 'products' && only !== 'medicines') throw new Error('--kind must be products or medicines');
  const dir = resolve(process.cwd(), arg('--dir') ?? '../data/catalog-import');
  const jobs: Job[] = (['products', 'medicines'] as const)
    .filter((k) => !only || k === only)
    .map((kind) => ({ kind, file: `pranidoctor_${kind}.json` }));

  // Read + map + validate everything first, so a bad file stops the run before any write.
  const prepared = jobs.map((job) => {
    const buf = readFileSync(resolve(dir, job.file));
    const stats: Stats = { clamped: {} };
    const doc = JSON.parse(buf.toString('utf8')) as Record<string, unknown>;
    const mapped = job.kind === 'products' ? mapProductsFile(doc, stats) : mapMedicinesFile(doc, stats);
    const errors = validateMapped(mapped as Mapped<{ code: string }>);
    return { job, checksum: sha256(buf), mapped, stats, errors };
  });

  for (const p of prepared) {
    console.log(
      `${p.job.file}: ${p.mapped.recordCount} records, ${p.mapped.categories.length} categories, ` +
        `${p.errors.length} validation errors, clamped ${JSON.stringify(p.stats.clamped)}`,
    );
    for (const e of p.errors.slice(0, 10)) console.log('  !', e);
  }
  if (prepared.some((p) => p.errors.length)) {
    console.error('Validation failed — nothing written.');
    process.exitCode = 1;
    return;
  }

  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();

  try {
    for (const p of prepared) {
      const { mapped, checksum, job } = p;
      const existing = await prisma.catalogImportBatch.findUnique({
        where: { kind_checksum: { kind: mapped.kind, checksum } },
        select: { id: true, status: true },
      });
      if (existing && existing.status === 'STAGED' && !replace) {
        console.log(`${job.file}: already staged (batch ${existing.id}) — skipped. Use --replace to reload.`);
        continue;
      }
      if (!apply) {
        console.log(`${job.file}: dry-run — would ${existing ? 'reload' : 'load'} ${mapped.recordCount} rows (use --apply).`);
        continue;
      }
      if (existing) {
        await prisma.catalogImportBatch.delete({ where: { id: existing.id } }); // cascades to its staging rows
        console.log(`${job.file}: removed earlier batch ${existing.id} (${existing.status}).`);
      }

      const batch = await prisma.catalogImportBatch.create({
        data: {
          kind: mapped.kind,
          sourceFile: job.file,
          checksum,
          version: mapped.version,
          generatedAt: mapped.generatedAt,
          recordCount: mapped.recordCount,
          meta: mapped.meta as never,
          status: 'LOADING',
        },
        select: { id: true },
      });
      await prisma.catalogStagingCategory.createMany({
        data: mapped.categories.map((c) => ({ batchId: batch.id, ...c })),
      });
      for (let i = 0; i < mapped.rows.length; i += CHUNK) {
        const chunk = mapped.rows.slice(i, i + CHUNK).map((r) => ({ batchId: batch.id, ...r, payload: r.payload as never }));
        if (mapped.kind === 'PRODUCTS') await prisma.catalogStagingProduct.createMany({ data: chunk as never });
        else await prisma.catalogStagingMedicine.createMany({ data: chunk as never });
        process.stdout.write(`\r${job.file}: ${Math.min(i + CHUNK, mapped.rows.length)}/${mapped.rows.length}`);
      }
      process.stdout.write('\n');

      const written =
        mapped.kind === 'PRODUCTS'
          ? await prisma.catalogStagingProduct.count({ where: { batchId: batch.id } })
          : await prisma.catalogStagingMedicine.count({ where: { batchId: batch.id } });
      if (written !== mapped.recordCount) {
        throw new Error(`${job.file}: wrote ${written} of ${mapped.recordCount} rows — batch ${batch.id} left in LOADING for inspection`);
      }
      await prisma.catalogImportBatch.update({ where: { id: batch.id }, data: { status: 'STAGED' } });
      console.log(`${job.file}: STAGED as batch ${batch.id} (${written} rows).`);
    }
  } finally {
    await disconnectPrisma();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
