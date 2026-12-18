// Local-only HTTP bridge for exercising the real mobile route handlers.
// Requires an explicitly selected disposable database and never mounts delivery routes.
import express from 'express';

const url = process.env.TEST_DATABASE_URL;
const target = url ? new URL(url) : null;
if (!target || !['127.0.0.1', 'localhost'].includes(target.hostname) ||
    !target.pathname.endsWith('_test') || process.env.DATABASE_URL !== url ||
    process.env.NODE_ENV !== 'test') {
  throw new Error('An explicit matching local *_test database is required.');
}

const { loadConfig } = await import('../../src/shared/config/config.loader.js');
const { createLogger } = await import('../../src/shared/logger/logger.js');
const { createPrismaClient } = await import('../../src/shared/database/prisma.js');
const config = loadConfig();
createLogger(config);
const db = createPrismaClient({ config: { ...config, database: { ...config.database, url: url! } } });
const identity = await db.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
if (identity[0]?.name !== decodeURIComponent(target.pathname.slice(1))) {
  throw new Error('Database identity mismatch.');
}
const auth = await import('../../src/modules/auth/compat/mobile-auth.adapter.js');
const me = await import('../../src/legacy/web/routes/mobile/me/route.js');
const app = express();
app.use(express.json({ limit: '32kb' }));
app.get('/ready', (_req, res) => res.json({ ready: true }));
type Handler = (request: Request) => Promise<Response>;
function bridge(handler: Handler) {
  return async (req: express.Request, res: express.Response) => {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(key, value);
      }
      const request = new Request(`http://127.0.0.1:3317${req.originalUrl}`, {
        method: req.method, headers,
        ...(req.method === 'GET' ? {} : { body: JSON.stringify(req.body ?? {}) }),
      });
      const response = await handler(request);
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.send(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.status(500).json({ ok: false });
    }
  };
}
app.post('/api/mobile/auth/register', bridge(auth.handleMobileRegister));
app.post('/api/mobile/auth/login', bridge(auth.handleMobileLogin));
app.post('/api/mobile/auth/refresh', bridge(auth.handleMobileRefresh));
app.post('/api/mobile/auth/logout', bridge(auth.handleMobileLogout));
let simulateExpiry = process.env.REHEARSAL_EXPIRE_NEXT_ME === '1';
app.get('/api/mobile/me', (req, res, next) => {
  if (simulateExpiry) {
    simulateExpiry = false;
    res.status(401).json({ ok: false, error: { code: 'UNAUTHORIZED' } });
    return;
  }
  next();
}, bridge(me.GET));
app.patch('/api/mobile/me', bridge(me.PATCH));
app.listen(3317, '127.0.0.1', () => console.log('Local authentication rehearsal ready on port 3317.'));
