#!/usr/bin/env node
/**
 * Plan check for the semen company portal queries.
 *
 * Read-only: every statement runs inside `BEGIN ... ROLLBACK`, and nothing but `EXPLAIN` (no `ANALYZE`) is sent,
 * so no row reaches the application and no table is touched. The local tables are small, so the planner may prefer
 * a sequential scan simply because scanning four pages is cheap; that says nothing about index coverage. Each
 * query is therefore explained twice:
 *
 *   plain        what the planner picks on the data that is actually there
 *   no-seqscan   `enable_seqscan = off` — proves an index exists that can serve the predicate and the ordering
 *
 * Usage: node scripts/db/semen-explain.mjs [--database-url <url>]   (local hosts only; default DATABASE_URL)
 */
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });

/**
 * The queries below mirror the services one for one. `args` names the bind values each query uses, so a query
 * never receives a parameter it does not reference (Postgres refuses unused binds).
 */
const QUERIES = [
  {
    name: 'company stock list',
    args: ['org'],
    sql: `SELECT "batchId", "balance" FROM "CompanyBatchStock" WHERE "organizationId" = $1::text ORDER BY "batchId"`,
  },
  {
    name: 'company ledger page',
    args: ['org'],
    sql: `SELECT "id", "type", "quantityDelta", "balanceAfter", "createdAt"
            FROM "CompanyStockMovement"
           WHERE "organizationId" = $1::text
           ORDER BY "createdAt" DESC
           LIMIT 50`,
  },
  {
    name: 'company ledger by batch',
    args: ['batch'],
    sql: `SELECT "id", "type", "quantityDelta", "balanceAfter"
            FROM "CompanyStockMovement"
           WHERE "batchId" = $1::text
           ORDER BY "createdAt" DESC
           LIMIT 50`,
  },
  {
    name: 'bulls list',
    args: ['provider'],
    sql: `SELECT "id", "code", "name"
            FROM "SemenBull"
           WHERE "semenProviderId" = $1::text AND "status" = 'APPROVED'
           ORDER BY "code" ASC
           LIMIT 20`,
  },
  {
    name: 'technician links',
    args: ['org'],
    sql: `SELECT "id", "status", "internalCode"
            FROM "CompanyTechnicianLink"
           WHERE "organizationId" = $1::text
           ORDER BY "status" ASC, "invitedAt" DESC
           LIMIT 200`,
  },
  {
    name: 'issues in transit',
    args: ['org'],
    sql: `SELECT "id", "batchId", "quantityIssued"
            FROM "StockIssue"
           WHERE "organizationId" = $1::text AND "status" = 'IN_TRANSIT'
           ORDER BY "createdAt" DESC
           LIMIT 50`,
  },
  {
    name: 'open alerts',
    args: ['org'],
    sql: `SELECT "id", "kind", "subject"
            FROM "SemenStockAlert"
           WHERE "organizationId" = $1::text AND "state" = 'OPEN'
           ORDER BY "createdAt" DESC
           LIMIT 20`,
  },
  {
    name: 'admin change queue',
    args: [],
    sql: `SELECT "id", "targetType", "targetId"
            FROM "SemenChangeRequest"
           WHERE "status" = 'PENDING'
           ORDER BY "createdAt" ASC
           LIMIT 20`,
  },
  {
    name: 'live usage page (link-gated)',
    args: ['org', 'provider'],
    sql: `SELECT r."serviceDate", r."strawCount", r."semenBullId"
            FROM "AiServiceRecord" r
            JOIN "AiTechnicianProfile" p ON p."id" = r."technicianProfileId"
           WHERE r."semenProviderId" = $2::text
             AND r."serviceDate" >= now() - interval '30 days'
             AND EXISTS (
                   SELECT 1 FROM "CompanyTechnicianLink" l
                    WHERE l."aiTechnicianId" = p."id"
                      AND l."organizationId" = $1::text
                      AND l."status" = 'ACTIVE')
           ORDER BY r."serviceDate" DESC
           LIMIT 200`,
  },
];

const TABLES = [
  'CompanyBatchStock',
  'CompanyStockMovement',
  'CompanyTechnicianLink',
  'StockIssue',
  'SemenStockAlert',
  'SemenChangeRequest',
  'SemenBull',
  'AiServiceRecord',
];

function argValue(name) {
  const at = process.argv.indexOf(name);
  return at > -1 ? process.argv[at + 1] : undefined;
}

function target() {
  const url = argValue('--database-url') ?? process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL (or --database-url) is required.');
  const parsed = new URL(url);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase())) {
    throw new Error(`Refusing to run: host ${parsed.hostname} is not local.`);
  }
  return url;
}

const plan = async (client, sql, params, noSeqScan) => {
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL enable_seqscan = ${noSeqScan ? 'off' : 'on'}`);
    const { rows } = await client.query(`EXPLAIN (COSTS, FORMAT TEXT) ${sql}`, params);
    return rows.map((row) => row['QUERY PLAN'].trim());
  } finally {
    await client.query('ROLLBACK');
  }
};

const indexLine = (lines) => lines.find((line) => /\b(Index Scan|Index Only Scan|Bitmap Index Scan)\b/.test(line));

const main = async () => {
  const client = new Client({ connectionString: target(), connectionTimeoutMillis: 8000 });
  await client.connect();
  let failures = 0;
  try {
    const { rows: idRows } = await client.query(
      `SELECT (SELECT "id" FROM "Organization" LIMIT 1) AS org,
              (SELECT "id" FROM "SemenBatch" LIMIT 1) AS batch,
              (SELECT "id" FROM "SemenProvider" LIMIT 1) AS provider`,
    );
    const ids = idRows[0] ?? {};
    console.log(`Arguments: org=${ids.org} batch=${ids.batch} provider=${ids.provider}`);

    const { rows: sizes } = await client.query(
      `SELECT c.relname AS name, c.reltuples::bigint AS estimate
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
        ORDER BY c.relname`,
      [TABLES],
    );
    console.log('\nTable row estimates (-1 means never analysed)');
    for (const row of sizes) console.log(`  ${row.name}: ${row.estimate}`);

    for (const query of QUERIES) {
      const params = query.args.map((key) => ids[key] ?? null);
      const plain = await plan(client, query.sql, params, false);
      const forced = await plan(client, query.sql, params, true);
      const index = indexLine(forced);
      console.log(`\n=== ${query.name}`);
      console.log(`  plain:      ${plain[0]}`);
      console.log(`  no-seqscan: ${forced[0]}`);
      console.log(`  index available: ${index ? index.trim() : 'NONE - investigate'}`);
      if (!index) failures += 1;
    }
    console.log(`\n${QUERIES.length - failures}/${QUERIES.length} queries have an index that can serve them.`);
    if (failures > 0) process.exitCode = 1;
  } finally {
    await client.end().catch(() => undefined);
  }
};

await main().catch((error) => {
  console.error(`FAILED ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
