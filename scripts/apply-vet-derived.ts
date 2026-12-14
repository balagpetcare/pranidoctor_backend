/**
 * Fills the generic name and dosage form of the veterinary (VET_SOURCE) medicines.
 *
 * Why: the AgroMukam export has no generic / dosage-form columns, so all 639 vet medicines were promoted without them.
 * The values here were derived from each product's own composition text ("Each ml contains Ivermectin 10 mg ...")
 * and its product name; see data/catalog-import/vet-derived.json (one row per vet medicine code).
 *
 *   npx tsx scripts/apply-vet-derived.ts            # dry-run (counts only)
 *   npx tsx scripts/apply-vet-derived.ts --apply    # writes
 *
 * Safe to re-run: it only fills EMPTY fields (genericId / dosageForm) and never overwrites anything a doctor set.
 * An existing generic with the same name (case-insensitive, e.g. one from the human catalogue) is reused, so the openFDA
 * reference data attached to it applies to the vet product too; otherwise a new generic is created (code GEN-V-xxxxxxxx).
 * Afterwards run the enrichment script to fetch online label info for the newly created generics.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDb } from './catalog-medicine/db.js';

type Row = {
  code: string;
  generic_name: string | null;
  generic_source: string | null;
  dosage_form: string | null;
};

const argFile = process.argv.find((a) => a.startsWith('--file='))?.slice(7);
const FILE = resolve(argFile ?? '../data/catalog-import/vet-derived.json');

async function main() {
  const apply = process.argv.includes('--apply');
  const rows = JSON.parse(readFileSync(FILE, 'utf8')) as Row[];
  const { prisma, close } = await openDb();
  try {
    const meds = await prisma.catalogMedicine.findMany({
      where: { originTag: 'VET_SOURCE', code: { in: rows.map((r) => r.code) } },
      select: { id: true, code: true, genericId: true, dosageForm: true },
    });
    const byCode = new Map(meds.map((m) => [m.code, m]));
    console.log(`file rows: ${rows.length}, vet medicines found in DB: ${meds.length}`);

    const genericCache = new Map<string, string>();
    let newGenerics = 0;
    let reused = 0;
    let genericSet = 0;
    let formSet = 0;
    let skippedHasGeneric = 0;

    const genericIdFor = async (name: string): Promise<string> => {
      const key = name.toLowerCase();
      const cached = genericCache.get(key);
      if (cached) return cached;
      const existing = await prisma.catalogMedicineGeneric.findFirst({
        where: { name: { equals: name, mode: 'insensitive' } },
        select: { id: true },
      });
      if (existing) {
        reused++;
        genericCache.set(key, existing.id);
        return existing.id;
      }
      newGenerics++;
      if (!apply) {
        genericCache.set(key, `dry-${key}`);
        return `dry-${key}`;
      }
      const code = `GEN-V-${createHash('sha1').update(key).digest('hex').slice(0, 8).toUpperCase()}`;
      const g = await prisma.catalogMedicineGeneric.upsert({
        where: { code },
        update: {},
        create: { code, name: name.slice(0, 400) },
        select: { id: true },
      });
      genericCache.set(key, g.id);
      return g.id;
    };

    for (const r of rows) {
      const m = byCode.get(r.code);
      if (!m) continue;
      const data: { genericId?: string; dosageForm?: string } = {};
      if (r.generic_name) {
        if (m.genericId) skippedHasGeneric++;
        else {
          data.genericId = await genericIdFor(r.generic_name);
          genericSet++;
        }
      }
      if (r.dosage_form && !m.dosageForm) {
        data.dosageForm = r.dosage_form;
        formSet++;
      }
      if (apply && Object.keys(data).length) {
        await prisma.catalogMedicine.update({ where: { id: m.id }, data });
      }
    }

    console.log(
      `${apply ? 'APPLIED' : 'DRY-RUN'}: generic linked on ${genericSet} medicines ` +
        `(${reused} existing generics reused, ${newGenerics} new), dosage form set on ${formSet}, ` +
        `${skippedHasGeneric} already had a generic (left alone)`,
    );
    if (!apply) console.log('nothing written — add --apply to write.');
    else console.log('next: npx tsx scripts/enrich-catalog-medicines.ts --apply   (fetches label info for the new generics)');
  } finally {
    await close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
