/**
 * Fills BLANK draft fields of existing deworm products from prisma/seed-data/deworm-enrichment.json (+ route from dosage form).
 *
 *   npx tsx scripts/enrich-deworm-products.ts            # dry-run
 *   npx tsx scripts/enrich-deworm-products.ts --apply    # writes
 *
 * Safety: never overwrites a non-blank field, never touches verification/policy/withdrawal/registration, appends a dated
 * source line to sourceNote. Products stay UNVERIFIED — the vet still checks everything against the label photo.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

type EnrichRow = { code: string; match: string; routeBn?: string; labelDoseText?: string; sourceUrl: string; sourceLabel: string; sourceDate: string; extraNote?: string };

/** Route that follows from the dosage form alone. Powders are skipped (feed/water/drench differs per brand). */
const ROUTE_BY_FORM: Record<string, string> = {
  BOLUS: 'মুখে খাওয়ানো (অরাল)',
  TABLET: 'মুখে খাওয়ানো (অরাল)',
  SUSPENSION: 'মুখে খাওয়ানো (অরাল)',
  SOLUTION: 'মুখে খাওয়ানো (অরাল)',
  SYRUP: 'মুখে খাওয়ানো (অরাল)',
  PASTE: 'মুখে খাওয়ানো (অরাল)',
  INJECTION: 'ইনজেকশন',
  POUR_ON: 'পিঠের ওপর ঢালা (পোর-অন)',
};

async function main() {
  const apply = process.argv.includes('--apply');
  const data = JSON.parse(readFileSync(resolve(process.cwd(), 'prisma/seed-data/deworm-enrichment.json'), 'utf8')) as { rows: EnrichRow[] };
  const byCode = new Map(data.rows.map((r) => [r.code, r]));

  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  try {
    const products = await prisma.dewormProduct.findMany({
      select: { id: true, code: true, dosageForm: true, routeBn: true, labelDoseText: true, sourceNote: true, verification: true },
    });
    const known = new Set(products.map((p) => p.code));
    for (const r of data.rows) if (!known.has(r.code)) console.log(`! enrichment row has no product: ${r.code}`);

    let routeFilled = 0; let doseFilled = 0; let skippedVerified = 0; let touched = 0;
    for (const p of products) {
      if (p.verification === 'VERIFIED') { if (byCode.has(p.code)) skippedVerified += 1; continue; }
      const row = byCode.get(p.code);
      const data2: { routeBn?: string; labelDoseText?: string; sourceNote?: string } = {};
      const blank = (s: string | null) => !s || s.trim() === '';

      const route = blank(p.routeBn) ? row?.routeBn ?? (p.dosageForm ? ROUTE_BY_FORM[p.dosageForm] : undefined) : undefined;
      if (route) { data2.routeBn = route; routeFilled += 1; }
      if (row?.labelDoseText && blank(p.labelDoseText)) { data2.labelDoseText = row.labelDoseText; doseFilled += 1; }
      if (row && (data2.labelDoseText || data2.routeBn)) {
        const line = `\n[উৎস ${row.sourceDate}] ${row.sourceLabel} — ${row.sourceUrl} — মিল: ${row.match}. অযাচাইকৃত; লেবেলের ছবির সাথে মিলিয়ে নিন।${row.extraNote ? ' ' + row.extraNote : ''}`;
        if (!(p.sourceNote ?? '').includes(row.sourceUrl)) data2.sourceNote = (p.sourceNote ?? '') + line;
      }
      if (Object.keys(data2).length === 0) continue;
      touched += 1;
      if (apply) await prisma.dewormProduct.update({ where: { id: p.id }, data: data2 });
    }
    console.log(`${apply ? 'APPLIED' : 'DRY-RUN'}: products touched ${touched}, route filled ${routeFilled}, dose filled ${doseFilled}, skipped(verified) ${skippedVerified}`);
  } finally {
    await disconnectPrisma();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
