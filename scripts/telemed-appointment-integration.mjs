// Runs against a disposable PostgreSQL container. Never connects to the app database.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

const suffix = randomBytes(6).toString('hex');
const name = 'telemed_it_' + suffix;
const password = randomBytes(24).toString('hex');
let container;
try {
  container = execFileSync('docker', ['run', '--detach', '--rm', '--pull=never',
    '--name', name, '-e', 'POSTGRES_PASSWORD=' + password, '-e', 'POSTGRES_DB=' + name,
    '-p', '127.0.0.1::5432', 'postgres:16-alpine'], { encoding: 'utf8' }).trim();
  const port = execFileSync('docker', ['port', container, '5432/tcp'], { encoding: 'utf8' })
    .trim().split(':').at(-1);
  if (!/^\d+$/.test(port ?? '')) throw new Error('Could not determine the local database port.');
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/${name}`;
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 1000 });
    try { await client.connect(); await client.query('SELECT 1'); ready = true; }
    catch { await new Promise(resolve => setTimeout(resolve, 1000)); }
    finally { await client.end().catch(() => undefined); }
  }
  if (!ready) throw new Error('Temporary PostgreSQL did not become ready.');
  const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'test', TELEMED_INTEGRATION_DB_NAME: name };
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push'], { env, stdio: 'inherit' });
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/telemed-appointment-integration.ts'], { env, stdio: 'inherit' });
} finally {
  if (container) execFileSync('docker', ['stop', container], { stdio: 'ignore' });
}
