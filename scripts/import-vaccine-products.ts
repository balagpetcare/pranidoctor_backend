/**
 * Imports the Bangladesh vaccine product catalog (prisma/seed-data/vaccine-products.json).
 *
 *   npx tsx scripts/import-vaccine-products.ts            # dry-run (কিছু লেখে না)
 *   npx tsx scripts/import-vaccine-products.ts --apply    # লেখে
 *
 * Safe & re-runnable: products land UNVERIFIED (clinical team verifies reg-no/expiry/label in admin).
 * Existing products (same code) are never overwritten; sponsorships are never touched.
 * Missing diseases/companies are created (companies as PENDING_VERIFICATION).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

type Src = { label: string; url: string };
type Row = { code: string; brand: string; dis: string[]; groups: string[]; mfr: string; mkt: string; spec: string; dose: string; route: string; store: string; srcs: Src[]; tier: string; note: string };
type Data = { diseases: Record<string, { nameBn: string; nameEn: string }>; products: Row[] };

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const slug = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 26);
const ALIAS: Record<string, string> = { 'lri dls': 'lri', 'sk f': 'sk f' };

async function main() {
  const apply = process.argv.includes('--apply');
  const data = JSON.parse(readFileSync(resolve(process.cwd(), 'prisma/seed-data/vaccine-products.json'), 'utf8')) as Data;

  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  try {
    // ── diseases: by code, else by English name; create missing ──
    const dbD = await prisma.vaccineDisease.findMany({ select: { code: true, nameEn: true, nameBn: true } });
    const dMap = new Map<string, string>();
    let newDiseases = 0;
    for (const [code, n] of Object.entries(data.diseases)) {
      const hit = dbD.find((d) => d.code === code) ?? dbD.find((d) => norm(d.nameEn) === norm(n.nameEn) || d.nameBn.trim() === n.nameBn.trim());
      if (hit) dMap.set(code, hit.code);
      else {
        dMap.set(code, code);
        newDiseases++;
        if (apply) await prisma.vaccineDisease.create({ data: { code, nameBn: n.nameBn, nameEn: n.nameEn, aliases: [], notesBn: null, sortOrder: 0 } });
      }
    }
    // ── groups: by code (seed-vaccine-draft-pack এর কোড); না পেলে বাদ + রিপোর্ট ──
    const dbG = new Set((await prisma.vaccinationGroup.findMany({ select: { code: true } })).map((g) => g.code));
    // ── companies ──
    const dbC = await prisma.vetCompany.findMany({ select: { id: true, companyCode: true, nameEn: true, shortNameEn: true } });
    const cMap = new Map<string, string | null>();
    const newCompanies: string[] = [];
    const companyFor = async (name: string): Promise<string | null> => {
      if (!name) return null;
      const key = ALIAS[norm(name)] ?? norm(name);
      if (cMap.has(key)) return cMap.get(key) ?? null;
      const hit = dbC.find((c) => [c.nameEn, c.shortNameEn ?? ''].some((x) => { const n = norm(x); return n && (n === key || n.startsWith(key) || key.startsWith(n)); }));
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

    const existing = new Set((await prisma.vaccineProduct.findMany({ select: { code: true } })).map((p) => p.code));
    let created = 0, skippedExisting = 0, skippedNoGroup = 0;
    const warn: string[] = [];
    for (const r of data.products) {
      if (existing.has(r.code)) { skippedExisting++; continue; }
      const groups = r.groups.filter((g) => dbG.has(g));
      if (groups.length === 0) { skippedNoGroup++; warn.push(`${r.brand}: গ্রুপ ক্যাটালগে নেই (seed-vaccine-draft-pack আগে চালান)`); continue; }
      const diseases = r.dis.map((d) => dMap.get(d) ?? d);
      const generic = r.spec;
      const cid = await companyFor(r.mkt || r.mfr);
      if (apply) {
        await prisma.vaccineProduct.create({
          data: {
            code: r.code,
            brandNameBn: r.brand,
            brandNameEn: r.brand,
            genericNameBn: r.dis.map((d) => data.diseases[d]?.nameBn ?? d).join(' + ') + ' ভ্যাকসিন',
            genericNameEn: generic,
            companyId: cid,
            diseaseCodes: diseases,
            groupCodes: groups,
            routeBn: r.route || null,
            doseText: r.dose || null,
            ageRestrictionText: null,
            storageText: r.store || null,
            labelUrl: r.srcs.find((s) => s.url)?.url ?? null,
            verification: 'UNVERIFIED',
            isActive: true,
          },
        });
      }
      created++;
    }
    console.log(JSON.stringify({ mode: apply ? 'APPLY' : 'DRY-RUN', products: data.products.length, wouldCreateOrCreated: created, skippedExisting, skippedNoGroup, newDiseases, newCompanies: [...new Set(newCompanies)].length, newCompanyNames: [...new Set(newCompanies)], warnings: warn.slice(0, 20) }, null, 2));
    if (!apply) console.log('\nকিছু লেখা হয়নি। লিখতে: npx tsx scripts/import-vaccine-products.ts --apply');
  } finally {
    await disconnectPrisma();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
