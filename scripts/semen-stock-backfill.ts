import 'dotenv/config';
import { Pool } from 'pg';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const apply = process.argv.includes('--apply');
const pool = new Pool({ connectionString: databaseUrl });

try {
  const client = await pool.connect();
  try {
    const inventory = await client.query<{ id: string; currentquantity: number }>(
      'SELECT "id", "currentQuantity" AS currentquantity FROM "TechnicianSemenInventory" ORDER BY "id"',
    );
    const existing = await client.query<{ idempotencykey: string }>(
      'SELECT "idempotencyKey" AS idempotencykey FROM "SemenStockMovement" WHERE "type" = \'OPENING_BALANCE\'',
    );
    const existingKeys = new Set(existing.rows.map((row) => row.idempotencykey));
    const pending = inventory.rows.filter(({ id }) => !existingKeys.has(`semen-stock:opening-balance:${id}`));
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', inventoryRows: inventory.rowCount, existingOpeningBalanceRows: inventory.rowCount - pending.length, rowsToCreate: pending.length }, null, 2));

    if (apply && pending.length > 0) {
      await client.query('BEGIN');
      try {
        let created = 0;
        for (const row of pending) {
          const result = await client.query(
            `INSERT INTO "SemenStockMovement" ("id", "inventoryId", "type", "quantityDelta", "balanceAfter", "reason", "actorUserId", "actorRole", "referenceType", "referenceId", "idempotencyKey")
             VALUES (gen_random_uuid()::text, $1, 'OPENING_BALANCE', $2, $2, $3, $4, $5, $6, $1, $7)
             ON CONFLICT ("idempotencyKey") DO NOTHING`,
            [row.id, row.currentquantity, 'Opening balance imported from TechnicianSemenInventory', 'system:semen-stock-backfill', 'SYSTEM', 'TechnicianSemenInventory', `semen-stock:opening-balance:${row.id}`],
          );
          created += result.rowCount ?? 0;
        }
        await client.query('COMMIT');
        console.log(JSON.stringify({ created }, null, 2));
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
