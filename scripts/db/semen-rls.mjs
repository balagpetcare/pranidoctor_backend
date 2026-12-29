#!/usr/bin/env node
/**
 * Row level security for the semen company portal tables.
 *
 * Disabled by default and never part of a migration: the application runs as the database owner, and an owner
 * bypasses its own policies, so switching RLS on does not isolate anything by itself. What actually isolates a
 * company is the layered application scope (`semen-scope.ts`), the partial unique indexes, and the cross-tenant
 * suite driving the real handlers with a rival company's ids. This script is the last layer for the day the
 * backend connects as a non-owner role — at that point the policies below are already in place and take effect
 * without a schema change.
 *
 * Usage (all local only; a remote host is refused):
 *   node scripts/db/semen-rls.mjs --check            print the plan, touch nothing (default)
 *   node scripts/db/semen-rls.mjs --verify           apply inside a transaction, inspect, roll back
 *   node scripts/db/semen-rls.mjs --apply            apply for real, then report the live policy set
 *
 * `--apply` and `--verify` read DATABASE_URL unless --database-url is given. Point --verify at a disposable test
 * database when you want a dry run that exercises the real planner.
 */
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });

/** Every semen portal table is scoped by the organisation column, so one predicate covers them all. */
const TABLES = [
  'CompanyBatchStock',
  'CompanyStockMovement',
  'CompanyTechnicianLink',
  'StockIssue',
  'SemenChangeRequest',
  'SemenStockAlert',
];

const SETTING = 'app.current_organization_id';

const policyName = (table) => `${table}_organisation_isolation`;

const policySql = (table) =>
  [
    `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`,
    `DROP POLICY IF EXISTS "${policyName(table)}" ON "${table}"`,
    `CREATE POLICY "${policyName(table)}" ON "${table}" USING ("organizationId" = current_setting('${SETTING}', true)) WITH CHECK ("organizationId" = current_setting('${SETTING}', true))`,
  ].join(';\n');

const PLANS = TABLES.map((table) => ({ table, sql: policySql(table) }));

function argValue(name) {
  const at = process.argv.indexOf(name);
  return at > -1 ? process.argv[at + 1] : undefined;
}

function target() {
  const url = argValue('--database-url') ?? process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL (or --database-url) is required for --apply / --verify.');
  const parsed = new URL(url);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase())) {
    throw new Error(`Refusing to run: host ${parsed.hostname} is not local.`);
  }
  return url;
}

function printPlan() {
  console.log(`Semen portal RLS plan — ${TABLES.length} tables, session variable ${SETTING}`);
  for (const plan of PLANS) {
    console.log(`\n-- ${plan.table}`);
    console.log(plan.sql);
  }
  console.log('\nDisabled by default. Re-run with --verify or --apply to reach a database.');
}

async function run({ apply }) {
  const url = target();
  const parsed = new URL(url);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] ?? '');
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 8000 });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const plan of PLANS) await client.query(plan.sql);
    const { rows } = await client.query(
      `SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND policyname = ANY($1::text[]) ORDER BY tablename`,
      [TABLES.map(policyName)],
    );
    const created = rows.length;
    const missing = TABLES.filter((t) => !rows.some((r) => r.policyname === policyName(t)));
    if (missing.length) throw new Error(`policies missing after apply: ${missing.join(', ')}`);
    if (apply) {
      await client.query('COMMIT');
      console.log(`APPLIED ${created}/${TABLES.length} policies to database=${database}`);
      console.log('The backend role is the table owner and bypasses RLS: enable it only alongside a non-owner role.');
      return 0;
    }
    await client.query('ROLLBACK');
    console.log(`VERIFIED ${created}/${TABLES.length} policies (rolled back; database=${database} unchanged)`);
    return 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error(`FAILED ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--verify') ? 'verify' : 'check';
if (mode === 'check') {
  printPlan();
  process.exitCode = 0;
} else {
  process.exitCode = await run({ apply: mode === 'apply' });
}
