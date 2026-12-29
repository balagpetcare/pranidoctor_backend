import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

function envFile(): Record<string, string> {
  const path = new URL('../../../.env', import.meta.url);
  if (!fs.existsSync(path)) return {};
  return Object.fromEntries(fs.readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line && !line.startsWith('#')).map((line) => {
    const index = line.indexOf('=');
    return [line.slice(0, index), line.slice(index + 1)];
  }));
}

describe('admin book detail HTTP handler', () => {
  it('returns book detail without serializing nested BigInt file rows', async () => {
    const env = envFile();
    const base = 'http://127.0.0.1:3001';
    const login = await fetch(`${base}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.77' },
      body: JSON.stringify({ email: env.ADMIN_SEED_EMAIL, password: env.ADMIN_SEED_PASSWORD }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    expect(cookie).toBeTruthy();

    const response = await fetch(`${base}/api/admin/books/cmy50uog00005z08o6f2mqxlo`, {
      headers: { cookie: cookie! },
    });
    expect(response.status).toBe(200);
    const payload = await response.json() as { ok: boolean; data: { currentFile: { sizeBytes: number } | null } };
    expect(payload.ok).toBe(true);
    expect(payload.data.currentFile).toBeTruthy();
  }, 30000);

  it('adds rights through real handler and clears rights checklist blocker', async () => {
    const env = envFile();
    const base = 'http://127.0.0.1:3001';
    const bookId = 'cmy50uog00005z08o6f2mqxlo';
    const login = await fetch(`${base}/api/admin/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.78' },
      body: JSON.stringify({ email: env.ADMIN_SEED_EMAIL, password: env.ADMIN_SEED_PASSWORD }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    expect(cookie).toBeTruthy();
    const added = await fetch(`${base}/api/admin/books/${bookId}/rights`, {
      method: 'POST', headers: { cookie: cookie!, 'content-type': 'application/json' },
      body: JSON.stringify({ ownerType: 'OWN_WORK', allowedUses: 'READ', documentName: 'LOCAL-TEST-RIGHTS' }),
    });
    expect(added.status).toBe(201);
    const rights = await added.json() as { data: { id: string } };
    const checked = await fetch(`${base}/api/admin/books/${bookId}/publish-check`, { headers: { cookie: cookie! } });
    expect(checked.status).toBe(200);
    const payload = await checked.json() as { data: { items: Array<{ key: string; done: boolean }> } };
    expect(payload.data.items.find((item) => item.key === 'rights')?.done).toBe(true);
    expect(payload.data.items.find((item) => item.key === 'blockers')?.done).toBe(true);
  }, 30000);
});
