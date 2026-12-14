/**
 * Fills the pregnancy-third (early / mid / late) and lactation policies of deworming products from prisma/seed-data/deworm-repro-policies.json.
 *   npx tsx scripts/seed-deworm-repro-policies.ts                      # dry run
 *   npx tsx scripts/seed-deworm-repro-policies.ts --apply              # writes UNVERIFIED products that are not under review
 *   npx tsx scripts/seed-deworm-repro-policies.ts --apply --include-verified   # TEST DB only: also VERIFIED / under-review products; they go back to UNVERIFIED (content changed) — run test:bulk-verify again
 * Only fills fields that are still UNKNOWN; a different value already set by a reviewer is reported, never overwritten.
 * These are proposals from the Bangladesh NVF 2023 + standard practice; a vet confirms each against the registered label.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

type Rule = { generic: string; early: string; mid: string; late: string; lactation: string; basisBn: string };

async function main() {
  const apply = process.argv.includes('--apply');
  const incV = process.argv.includes('--include-verified');
  const data = JSON.parse(readFileSync(resolve(process.cwd(), 'prisma/seed-data/deworm-repro-policies.json'), 'utf8')) as { rules: Rule[] };
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  const { genericKeyOf } = await import('../src/modules/deworming/deworm.sponsor.rules.js');
  const { combineStagePolicies } = await import('../src/modules/deworming/deworm.product.rules.js');
  const { normalizeReproPolicy } = await import('../src/modules/vaccination/product.rules.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  try {
    const byKey = new Map(data.rules.map((r) => [genericKeyOf(r.generic), r]));
    const today = new Date().toISOString().slice(0, 10);
    const products = await prisma.dewormProduct.findMany({
      select: { id: true, code: true, brandNameEn: true, genericNameEn: true, verification: true, submittedAt: true, sourceNote: true, pregnancyEarlyPolicy: true, pregnancyMidPolicy: true, pregnancyLatePolicy: true, lactationPolicy: true },
      orderBy: { code: 'asc' },
    });
    let done = 0, same = 0, conflicts = 0, noRule = 0, skipped = 0;
    for (const p of products) {
      const r = byKey.get(genericKeyOf(p.genericNameEn));
      if (!r) { noRule += 1; console.log(`! no rule for ${p.code} (${p.genericNameEn})`); continue; }
      const cur = { early: p.pregnancyEarlyPolicy, mid: p.pregnancyMidPolicy, late: p.pregnancyLatePolicy, lactation: p.lactationPolicy };
      const want = { early: r.early, mid: r.mid, late: r.late, lactation: r.lactation };
      const next = { ...cur };
      const notes: string[] = [];
      for (const k of ['early', 'mid', 'late', 'lactation'] as const) {
        if (cur[k] === want[k]) continue;
        if (cur[k] === 'UNKNOWN') next[k] = want[k];
        else { notes.push(`${k}: has ${cur[k]}, proposal ${want[k]}`); }
      }
      if (notes.length) { conflicts += 1; console.log(`~ ${p.code}: kept reviewer value — ${notes.join('; ')}`); }
      const changed = (['early', 'mid', 'late', 'lactation'] as const).some((k) => next[k] !== cur[k]);
      if (!changed) { same += 1; continue; }
      if ((p.verification === 'VERIFIED' || p.submittedAt) && !incV) { skipped += 1; console.log(`- ${p.code}: ${p.verification === 'VERIFIED' ? 'VERIFIED' : 'under review'} (use --include-verified on a test DB)`); continue; }
      console.log(`${apply ? '+' : '·'} ${p.code} ${p.brandNameEn}: আর্লি ${next.early} · মিড ${next.mid} · লেট ${next.late} · দুগ্ধ ${next.lactation}`);
      if (apply) {
        const overall = combineStagePolicies({ early: normalizeReproPolicy(next.early), mid: normalizeReproPolicy(next.mid), late: normalizeReproPolicy(next.late) });
        const note = `${today}: গর্ভ-ভাগ ও দুগ্ধ নীতি প্রস্তাব (যাচাই বাকি) — ${r.basisBn}`;
        await prisma.dewormProduct.update({
          where: { id: p.id },
          data: {
            pregnancyEarlyPolicy: next.early, pregnancyMidPolicy: next.mid, pregnancyLatePolicy: next.late, pregnancyPolicy: overall, lactationPolicy: next.lactation,
            sourceNote: p.sourceNote ? `${p.sourceNote}\n${note}` : note,
            ...(p.verification === 'VERIFIED' || p.submittedAt
              ? { verification: 'UNVERIFIED' as const, verifiedByUserId: null, verifiedAt: null, submittedByUserId: null, submittedAt: null, vetReviewedByUserId: null, vetReviewedAt: null, vetReviewHash: null }
              : {}),
          },
        });
      }
      done += 1;
    }
    console.log(`\n${apply ? 'Updated' : 'Would update'}: ${done} · already same: ${same} · reviewer value kept: ${conflicts} · skipped: ${skipped} · no rule: ${noRule}${apply ? '' : '\nAdd --apply to write.'}`);
  } finally {
    await disconnectPrisma();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
