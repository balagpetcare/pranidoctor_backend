/**
 * Imports the Bangladesh deworming product catalog (prisma/seed-data/deworm-products.json, BDNVF 2023 ch.2).
 *
 *   npx tsx scripts/import-deworm-products.ts            # dry-run (কিছু লেখে না)
 *   npx tsx scripts/import-deworm-products.ts --apply    # লেখে
 *
 * Safe & re-runnable. Products land UNVERIFIED with pregnancy/lactation policy UNKNOWN (blocking): the clinical
 * team verifies dose, withdrawal and repro policy from the label photo in admin. Drug-level NVF statements go
 * to sourceNote only. Existing products (same code) are never overwritten. New companies are PENDING_VERIFICATION.
 * Pack prices are written as MRP history rows dated at the formulary date, source "BDNVF 2023".
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

type Pack = { packType: string; quantity: number | null; unit: string; price: number | null };
type Row = {
  code: string; brand: string; genericEn: string; genericBn: string; company: string; form: string; strength: string; drugClass: string;
  parasiteClasses: string[]; targetCodes: string[]; useCategories: string[]; groupCodes: string[];
  nvfPregLact: string; nvfWithdrawal: string; packs: Pack[]; priceDate: string; note: string | null; sources: Array<{ label: string; url: string }>; confidence: string;
};
type Data = { newTargets: Record<string, { nameBn: string; nameEn: string }>; products: Row[] };

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const slug = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 26);

async function main() {
  const apply = process.argv.includes('--apply');
  const data = JSON.parse(readFileSync(resolve(process.cwd(), 'prisma/seed-data/deworm-products.json'), 'utf8')) as Data;

  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  try {
    // targets: create missing new ones as DRAFT (rules are added separately by the clinical team)
    const dbT = new Set((await prisma.dewormTarget.findMany({ select: { code: true } })).map((t) => t.code));
    const newTargets: string[] = [];
    for (const [code, n] of Object.entries(data.newTargets)) {
      if (dbT.has(code)) continue;
      newTargets.push(code);
      dbT.add(code);
      if (apply) await prisma.dewormTarget.create({ data: { code, nameBn: n.nameBn, nameEn: n.nameEn, status: 'DRAFT' } });
    }
    const dbG = new Set((await prisma.vaccinationGroup.findMany({ select: { code: true } })).map((g) => g.code));

    const dbC = await prisma.vetCompany.findMany({ select: { id: true, nameEn: true, shortNameEn: true } });
    const cMap = new Map<string, string | null>();
    const newCompanies: string[] = [];
    const companyFor = async (name: string): Promise<string | null> => {
      const key = norm(name);
      if (!key) return null;
      if (cMap.has(key)) return cMap.get(key) ?? null;
      const first = key.split(' ')[0];
      const hit = dbC.find((c) => [c.nameEn, c.shortNameEn ?? ''].some((x) => { const n = norm(x); return n && (n === key || (!key.includes(' ') && n.split(' ')[0] === first)); }));
      if (hit) { cMap.set(key, hit.id); return hit.id; }
      newCompanies.push(name);
      let id: string | null = null;
      if (apply) {
        const code = `VC_${slug(name)}`;
        const ex = await prisma.vetCompany.findUnique({ where: { companyCode: code }, select: { id: true } });
        id = ex?.id ?? (await prisma.vetCompany.create({ data: { companyCode: code, nameBn: name, nameEn: name, status: 'PENDING_VERIFICATION' }, select: { id: true } })).id;
      }
      cMap.set(key, id);
      return id;
    };

    const existing = new Set((await prisma.dewormProduct.findMany({ select: { code: true } })).map((p) => p.code));
    let created = 0, skippedExisting = 0, packsCreated = 0, pricesCreated = 0, packsSkippedNoQty = 0;
    const droppedGroups = new Set<string>();
    for (const r of data.products) {
      if (existing.has(r.code)) { skippedExisting++; continue; }
      const groups = r.groupCodes.filter((g) => dbG.has(g));
      r.groupCodes.filter((g) => !dbG.has(g)).forEach((g) => droppedGroups.add(g));
      const cid = await companyFor(r.company);
      const sourceNote = [`BDNVF 2023 অধ্যায় ২ (ওষুধ-স্তরের তথ্য, লেবেল-যাচাই বাকি)।`, `গর্ভাবস্থা/দুগ্ধকাল: ${r.nvfPregLact}`, `অপেক্ষার সময়: ${r.nvfWithdrawal}`, r.note ? `নোট: ${r.note}` : ''].filter(Boolean).join('\n');
      if (apply) {
        const p = await prisma.dewormProduct.create({
          data: {
            code: r.code, brandNameBn: r.brand, brandNameEn: r.brand, genericNameBn: r.genericBn, genericNameEn: r.genericEn,
            companyId: cid, targetCodes: r.targetCodes.filter((t) => dbT.has(t)), groupCodes: groups, drugClass: r.drugClass.slice(0, 64),
            verification: 'UNVERIFIED', isActive: true,
            pregnancyPolicy: 'UNKNOWN', lactationPolicy: 'UNKNOWN',
            useCategories: r.useCategories, parasiteClasses: r.parasiteClasses, dosageForm: r.form, strengthText: r.strength,
            sourceNote, sourceConfidence: 'NVF_SINGLE', labelUrl: r.sources[0]?.url ?? null,
          },
          select: { id: true },
        });
        let order = 0;
        for (const k of r.packs) {
          if (k.quantity === null) { packsSkippedNoQty++; continue; }
          const pack = await prisma.dewormProductPack.create({ data: { productId: p.id, packType: k.packType, quantity: k.quantity, unit: k.unit, sortOrder: order++ }, select: { id: true } });
          packsCreated++;
          if (k.price !== null) {
            await prisma.dewormProductPrice.create({ data: { packId: pack.id, priceKind: 'MRP', amountBdt: k.price, effectiveFrom: new Date(`${r.priceDate}T00:00:00.000Z`), source: 'BDNVF 2023' } });
            pricesCreated++;
          }
        }
      }
      created++;
    }
    console.log(JSON.stringify({ mode: apply ? 'APPLY' : 'DRY-RUN', products: data.products.length, wouldCreateOrCreated: created, skippedExisting, packsCreated, pricesCreated, packsSkippedNoQty, newTargets, newCompanies: [...new Set(newCompanies)].length, newCompanyNames: [...new Set(newCompanies)], groupCodesNotInCatalog: [...droppedGroups] }, null, 2));
    if (!apply) console.log('\nকিছু লেখা হয়নি। লিখতে: npx tsx scripts/import-deworm-products.ts --apply');
  } finally {
    await disconnectPrisma();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
