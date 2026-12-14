/**
 * Fills reference text (indications, dosage, contraindications, warnings, pregnancy, interactions) on each
 * CatalogMedicineGeneric from the public openFDA drug-label database, with the source link kept per component.
 *
 *   npx tsx scripts/enrich-catalog-medicines.ts              # dry-run: looks up the first 3 pending generics, prints, writes nothing
 *   npx tsx scripts/enrich-catalog-medicines.ts --apply      # writes; resumable (skips generics already looked up)
 *   ... --apply --retry-errors --retry-notfound              # look those up again
 *   ... --apply --max-requests 900                           # request budget for this run
 *
 * openFDA allows 1,000 requests/day per IP without a key, 120,000/day with a free key (set OPENFDA_API_KEY).
 * When the budget or the daily limit is reached the script stops cleanly; just run it again later and it continues.
 *
 * Only the `ref*` columns are written. Withdrawal periods, prescriptionRequired and doctorNotes are doctor-owned
 * and are never touched. Human drug labels carry no livestock withdrawal periods, so those stay empty unless a doctor sets them.
 */
import { openDb } from './catalog-medicine/db.js';
import { lookupComponent, overallStatus, RateLimitError, splitComponents, type ComponentRef } from './catalog-medicine/openfda.js';

const arg = (n: string) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const apply = process.argv.includes('--apply');
  const apiKey = process.env.OPENFDA_API_KEY || undefined;
  const budget = Number(arg('--max-requests') ?? (apiKey ? 20000 : 900));
  const statuses = ['PENDING'];
  if (process.argv.includes('--retry-errors')) statuses.push('ERROR');
  if (process.argv.includes('--retry-notfound')) statuses.push('NOT_FOUND');

  const { prisma, close } = await openDb();
  try {
    const todo = await prisma.catalogMedicineGeneric.findMany({
      where: { refStatus: { in: statuses } },
      orderBy: { name: 'asc' },
      take: apply ? undefined : 3,
      select: { id: true, name: true },
    });
    console.log(`${todo.length} generics to look up (request budget ${budget}${apiKey ? ', with API key' : ', no API key'}).`);
    const counter = { n: 0 };
    const tally: Record<string, number> = {};
    let stoppedEarly = false;

    for (const g of todo) {
      let parts: ComponentRef[] = [];
      let status: string;
      try {
        for (const c of splitComponents(g.name)) {
          parts.push(await lookupComponent(c, { apiKey, counter, budget, delayMs: 300 }));
        }
        status = parts.length ? overallStatus(parts) : 'NOT_FOUND';
      } catch (e) {
        if (e instanceof RateLimitError) {
          console.log(`\nstopping: ${e.message}. Run again later to continue (set OPENFDA_API_KEY for 120,000/day).`);
          stoppedEarly = true;
          break;
        }
        status = 'ERROR';
        parts = [];
        console.log(`\n${g.name}: ${(e as Error).message}`);
      }
      tally[status] = (tally[status] ?? 0) + 1;
      if (!apply) {
        console.log(`${g.name} → ${status}`, parts.map((p) => `${p.name}:${p.status}${p.url ? ' ' + p.url : ''}`).join(' | '));
        continue;
      }
      await prisma.catalogMedicineGeneric.update({
        where: { id: g.id },
        data: {
          refStatus: status,
          refSource: 'OPENFDA',
          refFetchedAt: new Date(),
          refComponents: parts as never,
        },
      });
      process.stdout.write(`\r${Object.values(tally).reduce((a, b) => a + b, 0)}/${todo.length}  requests ${counter.n}`);
    }
    console.log(`\nresult ${JSON.stringify(tally)}, requests used ${counter.n}${stoppedEarly ? ' (stopped early)' : ''}`);
    if (!apply) console.log('dry-run — nothing written (use --apply).');
  } finally {
    await close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
