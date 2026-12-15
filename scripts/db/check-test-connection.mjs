import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });
const rawUrl = process.env['DATABASE_URL'];
if (!rawUrl) {
  console.error('FAILED: DATABASE_URL not available from process environment or backend .env');
  process.exitCode = 1;
} else {
  let parsed;
  try { parsed = new URL(rawUrl); } catch {
    console.error('FAILED: DATABASE_URL is not a valid URL');
    process.exitCode = 1;
  }
  if (parsed) {
    const host = parsed.hostname;
    const port = parsed.port || '5432';
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] ?? '');
    const user = decodeURIComponent(parsed.username);
    console.log(`Target user=${user} host=${host} port=${port} database=${database}`);
    const client = new Client({ connectionString: rawUrl, connectionTimeoutMillis: 8000 });
    try {
      await client.connect();
      const result = await client.query('SELECT current_database() AS database, inet_server_port() AS port');
      console.log(`OK database=${result.rows[0]?.database} server_port=${result.rows[0]?.port ?? port}`);
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : 'UNKNOWN';
      console.log(`FAILED postgres_error_code=${code}`);
      process.exitCode = 1;
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}
