/**
 * Repairs brand names the old import cut short ("Do" for Doxin, "Mo" for Moxilin, "Co" for Coxguard…) and
 * cleans junk characters out of the saved source text.
 *
 *   npx tsx scripts/fix-vet-brand-names.ts            # dry run, lists what would change
 *   npx tsx scripts/fix-vet-brand-names.ts --apply    # writes
 *
 * Only rows whose brand is still exactly what the import file says are touched (anything a person edited is left alone).
 * The old brand is kept in importFlags as OLD_BRAND:<name>.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './catalog-medicine/db.js';
import { brandFix, deepClean, type ImportDoc } from './catalog-medicine/vet-import-plan.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APPLY = process.argv.includes('--apply');
const file = path.resolve(__dirname, '../../data/bd-vet-medicines-import/pranidoctor_medicines.json');

async function main() {
  const doc: ImportDoc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { prisma, close } = await openDb();
  const db = prisma as any;
  try {
    let fixed = 0, skipped = 0, cleaned = 0, review = 0;
    const examples: string[] = [], reviewList: string[] = [];
    for (const r of doc.medicines) {
      const code = r.existing_code ?? r.code;
      const row = await db.catalogMedicine.findUnique({ where: { code }, select: { id: true, brandName: true, displayName: true, importFlags: true, sourceClinical: true } });
      if (!row) { skipped++; continue; }
      const data: Record<string, unknown> = {};
      const fix = brandFix(r.brand_name, r.brand_name_proposed);
      if (fix && row.brandName === r.brand_name) {
        data.brandName = fix;
        if (!row.displayName || row.displayName.toLowerCase() === row.brandName.toLowerCase()) data.displayName = fix;
        data.importFlags = [...(row.importFlags ?? []).filter((f: string) => !f.startsWith('BRAND_FIX:')), `OLD_BRAND:${row.brandName}`.slice(0, 80)];
        if (examples.length < 12) examples.push(`${row.brandName} → ${fix}   (${r.variants[0]?.name ?? ''})`);
        fixed++;
      } else if (r.brand_name_proposed && r.brand_name.replace(/[^A-Za-z]/g, '').length <= 3 && r.brand_name_proposed.toLowerCase().startsWith(r.brand_name.toLowerCase()) && r.brand_name_proposed.toLowerCase() !== r.brand_name.toLowerCase() && row.brandName === r.brand_name) {
        review++; if (reviewList.length < 20) reviewList.push(`${r.brand_name} ⇢ ${r.brand_name_proposed}`);
      }
      if (row.sourceClinical) {
        const c = deepClean(row.sourceClinical);
        if (JSON.stringify(c) !== JSON.stringify(row.sourceClinical)) { data.sourceClinical = c; cleaned++; }
      }
      if (APPLY && Object.keys(data).length) await db.catalogMedicine.update({ where: { id: row.id }, data });
    }
    console.log(`${APPLY ? 'Changed' : 'Would change'}: ${fixed} brand names, ${cleaned} source-text cleanups. Not in database: ${skipped}. Left for manual review: ${review}`);
    console.log('Examples:\n  ' + examples.join('\n  '));
    if (reviewList.length) console.log('Manual review (proposal looked unclean):\n  ' + reviewList.join('\n  '));
    if (!APPLY) console.log('\nDry run only. Add --apply to write.');
  } finally { await close(); }
}
main().catch((e) => { console.error(e); process.exit(1); });
