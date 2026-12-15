import fs from 'node:fs';
const rows = JSON.parse(fs.readFileSync('reports/dev-db-leftovers-final.json', 'utf8'));
const totalMovements = rows.reduce((count, row) => count + row.movementCount, 0);
const lines = [
  '# Dev database semen-stock test leftovers',
  '',
  'Read-only inventory queried from `pranidoctor_dec2`; no rows were deleted. Recognize these fixtures by linked user emails matching `stock-<12-hex-test-suffix>-<ordinal>@test.local`, linked service title `Integration test semen`, and movement idempotency keys prefixed by the same suffix. The portal dev user/organization created by `scripts/create-dev-portal-user.ts` were not queried or changed.',
  '',
  `Fixture inventory rows: ${rows.length}`,
  `Movement rows: ${totalMovements}`,
  '',
  '| Inventory ID | Movement count | Movement IDs | Test suffixes |',
  '|---|---:|---|---|',
  ...rows.map((row) => {
    const suffixes = [...new Set(row.keys.map((key) => key.split('-')[0]))];
    return `| ${row.inventoryId} | ${row.movementCount} | ${row.movementIds.length ? row.movementIds.join(', ') : '—'} | ${suffixes.join(', ') || '—'} |`;
  }),
  '',
];
fs.writeFileSync('reports/dev-db-test-leftovers.md', lines.join('\n'));
console.log(`Wrote ${rows.length} inventory rows / ${totalMovements} movements.`);
