/**
 * Import the Bangladeshi veterinary medicines + supplements (AgroMukam package) into the medicine catalogue.
 *
 *   npx tsx scripts/import-vet-medicines.ts                 # dry run: prints the plan, writes nothing
 *   npx tsx scripts/import-vet-medicines.ts --apply         # writes (after saving a JSON backup)
 *   options: --file <path>  --limit <n>  --draft (import as DRAFT instead of ACTIVE)  --no-backup
 *
 * Safe to run again: records already in the database are recognised by medicine code, variant code or
 * source product id, and only EMPTY fields are filled. Doctor-entered values are never overwritten.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './catalog-medicine/db.js';
import { buildPlan, companyNorm, norm, type Action, type DbState, type ImportDoc, type MedicineSnap, type VariantSnap } from './catalog-medicine/vet-import-plan.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const APPLY = flag('apply');
const file = path.resolve(opt('file') ?? path.join(__dirname, '../../data/bd-vet-medicines-import/pranidoctor_medicines.json'));
const limit = opt('limit') ? Number(opt('limit')) : undefined;

const chunk = <T>(a: T[], n: number) => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k, v]) => !k.startsWith('_') && v !== undefined));

async function main() {
  const doc: ImportDoc = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (limit) doc.medicines = doc.medicines.slice(0, limit);
  const { prisma, close } = await openDb();
  const db = prisma as any; // new columns are not in the generated client until `prisma generate` has run
  try {
    // ---- current database state
    const [meds, vars, gens, comps] = await Promise.all([
      db.catalogMedicine.findMany({ select: { id: true, code: true, brandName: true, manufacturer: true, dosageForm: true, genericId: true, companyId: true, categoryCode: true, productType: true, sourceClinical: true, speciesHint: true, animalTypes: true, importFlags: true, sourceGroup: true } }),
      db.catalogMedicineVariant.findMany({ select: { id: true, code: true, medicineId: true, sourceSite: true, sourceProductId: true, listing: true, images: true } }),
      db.catalogMedicineGeneric.findMany({ select: { id: true, code: true, name: true } }),
      db.catalogMedicineCompany.findMany({ select: { id: true, code: true, name: true } }),
    ]);
    const st: DbState = { medicinesByCode: new Map(), variantsByCode: new Map(), variantsBySource: new Map(), genericsByCode: new Map(), genericsByNorm: new Map(), companiesByCode: new Map(), companiesByNorm: new Map() };
    const codeById = new Map<string, string>();
    for (const m of meds) {
      codeById.set(m.id, m.code);
      const s: MedicineSnap = { id: m.id, code: m.code, brandName: m.brandName, manufacturer: m.manufacturer, dosageForm: m.dosageForm, genericId: m.genericId, companyId: m.companyId, categoryCode: m.categoryCode, productType: m.productType ?? null, hasSourceClinical: m.sourceClinical != null, speciesHint: m.speciesHint ?? [], animalTypes: m.animalTypes ?? [], importFlagsCount: (m.importFlags ?? []).length, sourceGroup: m.sourceGroup ?? null };
      st.medicinesByCode.set(m.code, s);
    }
    for (const v of vars) {
      const pid = v.sourceProductId ?? (v.listing && typeof v.listing === 'object' ? (v.listing as any).source_id ?? null : null);
      const site = v.sourceSite ?? (v.listing && typeof v.listing === 'object' ? (v.listing as any).source ?? 'agromukam.com' : null);
      const s: VariantSnap = { id: v.id, code: v.code, medicineId: v.medicineId, medicineCode: codeById.get(v.medicineId) ?? '?', sourceProductId: v.sourceProductId ?? null, hasListing: v.listing != null, hasImages: v.images != null };
      st.variantsByCode.set(v.code, s);
      if (pid) st.variantsBySource.set(`${site}|${pid}`, s);
    }
    for (const g of gens) { st.genericsByCode.set(g.code, g.id); st.genericsByNorm.set(norm(g.name), { id: g.id, code: g.code }); }
    for (const c of comps) { st.companiesByCode.set(c.code, c.id); st.companiesByNorm.set(companyNorm(c.name), { id: c.id, code: c.code }); }

    const plan = buildPlan(doc, st, { draft: flag('draft') });
    console.log(`File: ${file}`);
    console.log(`In database now: ${meds.length} medicines, ${vars.length} variants, ${gens.length} generics, ${comps.length} companies`);
    console.log('Plan:', JSON.stringify(plan.counts), `new companies ${plan.companiesToCreate.length}, new generics ${plan.genericsToCreate.length}`);
    if (plan.preflightErrors.length) { console.error('STOP — the file itself has duplicates/errors:\n' + plan.preflightErrors.join('\n')); process.exitCode = 1; return; }
    const conflicts = plan.actions.filter((a): a is Extract<Action, { kind: 'CONFLICT' }> => a.kind === 'CONFLICT');
    for (const c of conflicts.slice(0, 20)) console.log('CONFLICT (skipped):', c.recordCode, c.medicines.join(', '));
    if (!APPLY) { console.log('\nDry run only. Nothing written. Add --apply to write.'); return; }

    // ---- backup
    if (!flag('no-backup')) {
      const dir = path.resolve(__dirname, '../../data/backups'); fs.mkdirSync(dir, { recursive: true });
      const out = path.join(dir, `medicines-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      const [fm, fv, fg, fc] = await Promise.all([db.catalogMedicine.findMany(), db.catalogMedicineVariant.findMany(), db.catalogMedicineGeneric.findMany(), db.catalogMedicineCompany.findMany()]);
      fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), medicines: fm, variants: fv, generics: fg, companies: fc }));
      console.log('Backup saved:', out);
    }

    // ---- companies and generics first
    for (const c of plan.companiesToCreate) {
      const hit = await db.catalogMedicineCompany.findFirst({ where: { OR: [{ code: c.code }, { name: c.name }] }, select: { id: true } });
      const id = hit?.id ?? (await db.catalogMedicineCompany.create({ data: { code: c.code, name: c.name.slice(0, 200), notes: c.aliases?.length ? `Also written as: ${c.aliases.join('; ')}`.slice(0, 1000) : null, isActive: true }, select: { id: true } })).id;
      st.companiesByCode.set(c.code, id);
    }
    for (const g of plan.genericsToCreate) {
      const hit = await db.catalogMedicineGeneric.findFirst({ where: { OR: [{ code: g.code }, { name: g.name }] }, select: { id: true } });
      const id = hit?.id ?? (await db.catalogMedicineGeneric.create({ data: { code: g.code, name: g.name.slice(0, 200) }, select: { id: true } })).id;
      st.genericsByCode.set(g.code, id);
    }
    const resolve = (o: Record<string, unknown>) => {
      const d = strip(o);
      const gc = o._genericCode as string | null | undefined, cc = o._companyCode as string | null | undefined;
      if (gc && st.genericsByCode.get(gc)) d.genericId = st.genericsByCode.get(gc);
      if (cc && st.companiesByCode.get(cc)) d.companyId = st.companiesByCode.get(cc);
      return d;
    };

    // ---- medicines
    let created = 0, enriched = 0, vcreated = 0, failed = 0;
    for (const a of plan.actions) {
      if (a.kind === 'CONFLICT') continue;
      try {
        let medId: string;
        if (a.kind === 'CREATE') {
          const m = await db.catalogMedicine.create({ data: resolve(a.data), select: { id: true } });
          medId = m.id; created++;
        } else {
          medId = a.medicineId; enriched++;
          const d = resolve(a.fill);
          if (Object.keys(d).length) await db.catalogMedicine.update({ where: { id: medId }, data: d });
          for (const vf of a.variantFills) await db.catalogMedicineVariant.update({ where: { id: vf.id }, data: vf.data });
        }
        for (const part of chunk(a.variants, 200)) {
          const r = await db.catalogMedicineVariant.createMany({ data: part.map((v) => ({ ...v, medicineId: medId })), skipDuplicates: true });
          vcreated += r.count;
        }
      } catch (e) { failed++; console.error('FAILED', a.recordCode, (e as Error).message.split('\n').slice(-2).join(' ')); }
    }
    console.log(`\nWritten: ${created} medicines created, ${enriched} enriched, ${vcreated} variants added, ${failed} failed.`);

    // ---- verification
    const dupSrc = await db.$queryRawUnsafe(`SELECT "sourceSite","sourceProductId",COUNT(*)::int AS n FROM "CatalogMedicineVariant" WHERE "sourceProductId" IS NOT NULL GROUP BY 1,2 HAVING COUNT(*)>1 LIMIT 20`);
    const dupBrand = await db.$queryRawUnsafe(`SELECT lower("brandName") AS brand, COALESCE("dosageForm",'') AS form, COALESCE("productType",'') AS type, COUNT(*)::int AS n FROM "CatalogMedicine" WHERE "originTag"='VET_SOURCE' GROUP BY 1,2,3 HAVING COUNT(*)>1 ORDER BY n DESC LIMIT 20`);
    const total = await db.catalogMedicine.count();
    const byType = await db.$queryRawUnsafe(`SELECT COALESCE("productType",'(none)') AS type, COUNT(*)::int AS n FROM "CatalogMedicine" GROUP BY 1 ORDER BY 2 DESC`);
    console.log('Medicines in catalogue now:', total, JSON.stringify(byType));
    console.log('Duplicate source products (must be empty):', JSON.stringify(dupSrc));
    console.log('Same brand + form + type (review if any):', JSON.stringify(dupBrand));
    if (dupSrc.length) process.exitCode = 2;
  } finally { await close(); }
}
main().catch((e) => { console.error(e); process.exit(1); });
