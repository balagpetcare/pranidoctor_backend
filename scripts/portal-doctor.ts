import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const web = resolve(root, '..', 'pranidoctor-web');
const envFile = (file: string) => {
  const out = new Map<string, string>();
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out.set(m[1], m[2].trim());
  }
  return out;
};
const backend = envFile(resolve(root, '.env'));
const webEnv = envFile(resolve(web, '.env.local'));
const pass = (name: string, ok: boolean, fix: string) => console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` - ${fix}`}`);
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const bSecret = backend.get('PORTAL_JWT_SECRET') ?? '';
const wSecret = webEnv.get('PORTAL_JWT_SECRET') ?? '';
pass('backend PORTAL_JWT_SECRET is 32+ chars', bSecret.length >= 32, 'set it in backend .env');
pass('web PORTAL_JWT_SECRET is 32+ chars', wSecret.length >= 32, 'set it in web .env.local');
pass('portal JWT secrets match', bSecret.length >= 32 && bSecret === wSecret && hash(bSecret) === hash(wSecret), 'copy the backend value to web .env.local');
pass('NODE_ENV=development', backend.get('NODE_ENV') === 'development', 'set NODE_ENV=development in backend .env');
pass('EMAIL_PROVIDER=dev-outbox', backend.get('EMAIL_PROVIDER') === 'dev-outbox', 'set EMAIL_PROVIDER=dev-outbox and restart backend');
const db = backend.get('DATABASE_URL') ?? '';
const host = backend.get('DB_HOST') ?? (db.match(/@([^:/?#]+)/)?.[1] ?? '');
pass('database host is local', ['localhost', '127.0.0.1'].includes(host), 'set DB_HOST=127.0.0.1');
const port = Number(backend.get('PORT') ?? 3000);
const backendUrl = `http://127.0.0.1:${port}`;
const webUrl = 'http://127.0.0.1:3001';
const check = async (url: string) => { try { return (await fetch(url)).status > 0; } catch { return false; } };
pass(`backend reachable on port ${port}`, await check(`${backendUrl}/api/health/live`), `start backend with npm run dev on port ${port}`);
pass('web reachable on port 3001', await check(`${webUrl}/portal/login`), 'start web with npm run dev');
const proxy = webEnv.get('BACKEND_URL') ?? webEnv.get('NEXT_PUBLIC_API_URL') ?? `http://localhost:${port}`;
pass('web proxy target matches backend port', new URL(proxy).port === String(port), `set BACKEND_URL=http://localhost:${port} in web .env.local`);
console.log('INFO migrations/demo seed: run npm run db:migrate:deploy and npm run portal:dev-seed if either is missing.');
