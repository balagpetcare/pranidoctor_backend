import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const url = process.env.TEST_DATABASE_URL?.trim();
if (!url) throw new Error('TEST_DATABASE_URL is required for the disposable migration target.');
const parsed = new URL(url);
const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] ?? '');
if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase()) || !dbName.endsWith('_test')) {
  throw new Error('Refusing migrations: TEST_DATABASE_URL must be local and end in _test.');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url },
});
