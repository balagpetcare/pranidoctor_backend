import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const here = fileURLToPath(new URL('../../../legacy/web/routes', import.meta.url));
function routeFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const full = join(root, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return entry.name === 'route.ts' ? [full] : [];
  });
}

describe('portal route module loading', () => {
  // Importing all 91 route modules is a chain of ~4.5 s of module evaluation; the default 5 s test timeout is too
  // close to that, so the sweep gets a budget of its own instead of failing intermittently.
  it('imports every portal and portal-admin route module', { timeout: 30_000 }, async () => {
    const roots = [join(here, 'admin', 'portal'), join(here, 'portal'), join(here, 'admin', 'portal-users'), join(here, 'admin', 'portal-invitations')];
    const files = roots.flatMap(routeFiles);
    expect(files.length).toBeGreaterThan(30);
    for (const file of files) await expect(import(pathToFileURL(file).href), relative(here, file)).resolves.toBeDefined();
  });
});

describe('development mail outbox route', () => {
  afterEach(() => { vi.resetModules(); vi.unstubAllEnvs(); vi.doUnmock('@/lib/admin-auth/api-guard.js'); });

  it('returns 404 when disabled', async () => {
    vi.stubEnv('NODE_ENV', 'staging'); vi.stubEnv('EMAIL_PROVIDER', 'dev-outbox');
    const route = await import('../../../legacy/web/routes/admin/portal/dev-mail-outbox/route.js');
    expect((await route.GET(new Request('http://local'))).status).toBe(404);
  });

  it('returns 403 for a non-super-admin', async () => {
    vi.stubEnv('NODE_ENV', 'development'); vi.stubEnv('EMAIL_PROVIDER', 'dev-outbox');
    vi.doMock('@/lib/admin-auth/api-guard.js', () => ({ requireAdminApiActor: async () => ({ ok: true, actor: { id: 'a', role: 'ADMIN' } }) }));
    const route = await import('../../../legacy/web/routes/admin/portal/dev-mail-outbox/route.js');
    expect((await route.GET(new Request('http://local'))).status).toBe(403);
  });

  it('returns messages for a super-admin when enabled', async () => {
    vi.stubEnv('NODE_ENV', 'development'); vi.stubEnv('EMAIL_PROVIDER', 'dev-outbox');
    vi.doMock('@/lib/admin-auth/api-guard.js', () => ({ requireAdminApiActor: async () => ({ ok: true, actor: { id: 'a', role: 'SUPER_ADMIN' } }) }));
    const mail = await import('../../../modules/partner-auth/dev-mail-outbox.js');
    mail.clearDevMail(); mail.pushDevMail({ to: 'portal-demo@pranidoctor.local', subject: 'OTP', text: 'code withheld from test output', html: '<p>OTP</p>' });
    const route = await import('../../../legacy/web/routes/admin/portal/dev-mail-outbox/route.js');
    const response = await route.GET(new Request('http://local'));
    expect(response.status).toBe(200);
    expect((await response.json()).messages).toHaveLength(1);
  });
});
