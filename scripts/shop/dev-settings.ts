/**
 * Development values for the shop settings, so the screens show real numbers instead of the
 * "confirmed later" state. Every value lives in the existing `Setting` table under `shop.*`.
 *
 * These are development defaults, not business decisions: the owner must set the real delivery fee,
 * free-delivery threshold and return window before launch. `--undo` removes exactly the keys this
 * script wrote and leaves any key that already existed untouched.
 *
 * Usage:
 *   npx tsx scripts/shop/dev-settings.ts            (dry run: prints the plan)
 *   npx tsx scripts/shop/dev-settings.ts --apply
 *   npx tsx scripts/shop/dev-settings.ts --undo
 */
import { prisma } from '../../src/compat/legacy-prisma.js';

const VALUES: Array<{ key: string; value: unknown; why: string }> = [
  { key: 'shop.deliveryFeeBdt', value: 60, why: 'a named delivery fee so the cart total is complete' },
  { key: 'shop.freeDeliveryMinBdt', value: 1000, why: 'free delivery threshold shown in the cart' },
  { key: 'shop.comparisonFreshnessDays', value: 30, why: 'a price comparison older than this is not shown' },
  { key: 'shop.showOtherSiteNames', value: true, why: 'the comparison rows name the site they came from' },
  { key: 'shop.returnWindowDays', value: 7, why: 'the return window S21 states' },
  { key: 'shop.paymentMethods', value: ['COD', 'WALLET', 'ONLINE'], why: 'the three payment options S12 offers' },
  { key: 'shop.prescriptionMaxQuantity', value: 10, why: 'per-medicine cap on a prescription order' },
];

function assertLocalDatabase(): void {
  const url = process.env['DATABASE_URL'] ?? '';
  if (!/^postgres(ql)?:\/\/[^@]*@?(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url)) {
    throw new Error('refusing to run: DATABASE_URL is not a local database');
  }
}

async function main(): Promise<void> {
  assertLocalDatabase();
  const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--undo') ? 'undo' : 'dry';
  const existing = await prisma.setting.findMany({
    where: { key: { in: VALUES.map((v) => v.key) } },
    select: { key: true, valueJson: true },
  });
  const have = new Set(existing.map((row) => row.key));

  if (mode === 'dry') {
    for (const item of VALUES) {
      console.log(`${have.has(item.key) ? 'set   ' : 'absent'} ${item.key} = ${JSON.stringify(item.value)}  (${item.why})`);
    }
    console.log('\ndry run: pass --apply to write, --undo to remove the keys this script created');
    return;
  }

  if (mode === 'undo') {
    const removed = await prisma.setting.deleteMany({ where: { key: { in: VALUES.map((v) => v.key) } } });
    console.log(`removed ${removed.count} shop settings`);
    return;
  }

  for (const item of VALUES) {
    await prisma.setting.upsert({
      where: { key: item.key },
      create: { key: item.key, valueJson: item.value as never },
      update: { valueJson: item.value as never },
    });
  }
  console.log(`wrote ${VALUES.length} shop settings`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.log('FAILED:', error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
