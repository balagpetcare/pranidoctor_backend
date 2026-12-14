/**
 * Portal smoke test (steps 1-2). Needs: backend running, DB migrated.
 *
 *   npx tsx scripts/portal-smoke.ts                 # BASE_URL defaults to http://localhost:3000
 *   $env:BASE_URL="http://localhost:3000"; npx tsx scripts/portal-smoke.ts --keep   # keep the fixtures
 *
 * It creates throw-away fixtures (emails smoke-*@example.test, names "SMOKE ..."), exercises the real HTTP
 * endpoints, prints PASS/FAIL per check and removes the fixtures afterwards (unless --keep).
 * The OTP e-mail is not read: a challenge with a known code is written straight to the table, so verify-otp,
 * cookies, logout and expiry are tested without a mailbox. Real e-mail delivery is reported, not asserted.
 */
import { createHash, randomBytes } from 'node:crypto';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const KEEP = process.argv.includes('--keep');
const PASSWORD = 'Smoke-Test-Pass-2026!';
const CODE = '123456';
const MONTH = '2026-12';

type Row = { name: string; ok: boolean; detail: string };
const rows: Row[] = [];
function check(name: string, ok: boolean, detail = ''): boolean {
  rows.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  return ok;
}
const note = (name: string, detail: string) => {
  rows.push({ name, ok: true, detail: `NOTE ${detail}` });
  console.log(`NOTE  ${name}  — ${detail}`);
};

async function http(method: string, path: string, opts: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
      ...(opts.headers ?? {}),
    },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    redirect: 'manual',
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  const setCookie = typeof (res.headers as any).getSetCookie === 'function' ? ((res.headers as any).getSetCookie() as string[]) : [];
  return { status: res.status, json, text, setCookie };
}
const cookieOf = (setCookie: string[]): { header: string; raw: string } | null => {
  const c = setCookie.find((x) => x.startsWith('prani_portal_token='));
  if (!c) return null;
  return { header: c.split(';')[0] as string, raw: c };
};
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const data = (j: any) => (j && typeof j === 'object' && 'data' in j ? j.data : j);

async function main() {
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  const { createOrganization, createGrant, setOrganizationStatus } = await import('../src/modules/portal/organization.service.js');
  const { hashOtp } = await import('../src/modules/portal/portal-auth.service.js');
  const { signPortalToken } = await import('../src/modules/portal/portal-token.js');
  const { createPortalSession, revokePortalSession, hashSid } = await import('../src/modules/portal/portal-session.service.js');

  if (!process.env.PORTAL_JWT_SECRET || process.env.PORTAL_JWT_SECRET.length < 32) {
    console.error('PORTAL_JWT_SECRET (>= 32 chars) must be set for this script AND for the backend it talks to (same value). Use scripts/run-portal-smoke.ps1.');
    process.exit(2);
  }

  /** Removes smoke fixtures by name pattern only (also leftovers of an aborted earlier run). */
  async function cleanup(label: string) {
    const orgs = await prisma.organization.findMany({ where: { nameEn: { startsWith: 'SMOKE ' } }, select: { id: true } });
    const users = await prisma.user.findMany({ where: { email: { startsWith: 'smoke-', endsWith: '@example.test' } }, select: { id: true } });
    const ids = orgs.map((o) => o.id);
    const uids = users.map((u) => u.id);
    try {
      await prisma.aggMedicineUsage.deleteMany({ where: { upazilaKey: { startsWith: 'SMOKE-' } } });
      await prisma.orgLoginChallenge.deleteMany({ where: { userId: { in: uids } } });
      await prisma.portalAccessEvent.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { userId: { in: uids } }] } });
      await prisma.dataAccessGrant.deleteMany({ where: { organizationId: { in: ids } } });
      await prisma.organizationInvite.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { email: { startsWith: 'smoke-', endsWith: '@example.test' } }] } });
      await prisma.organizationMember.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { userId: { in: uids } }] } });
      await prisma.userSession.deleteMany({ where: { userId: { in: uids } } });
      await prisma.organization.deleteMany({ where: { id: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: uids } } });
      note(`cleanup (${label})`, `removed ${ids.length} organisations, ${uids.length} users`);
    } catch (e) {
      await prisma.organization.updateMany({ where: { id: { in: ids } }, data: { status: 'SUSPENDED' } });
      note(`cleanup (${label})`, `could not delete everything (${(e as Error).message.slice(0, 120)}); smoke organisations suspended instead`);
    }
  }
  await cleanup('stale data from earlier runs');

  // ---- reachability -------------------------------------------------------------------------------------
  try {
    const ping = await http('GET', '/api/portal/auth/me');
    if (!check('backend reachable', ping.status === 401, `GET /api/portal/auth/me without cookie → ${ping.status} (expected 401)`)) {
      console.error(`Backend not answering as expected at ${BASE}. Start it with "npm run dev" and retry.`);
    }
  } catch (e) {
    check('backend reachable', false, `${(e as Error).message} (is the backend running at ${BASE}?)`);
    await disconnectPrisma();
    process.exit(1);
  }

  // ---- fixtures -----------------------------------------------------------------------------------------
  const admin = await prisma.user.findFirst({ where: { role: { in: ['SUPER_ADMIN', 'ADMIN'] } }, select: { id: true, role: true } });
  if (!admin) throw new Error('No ADMIN/SUPER_ADMIN user to act as the admin actor.');
  const actor = { id: admin.id, role: String(admin.role) };

  const meds = await prisma.catalogMedicine.findMany({
    where: { companyId: { not: null } },
    select: { id: true, companyId: true, brandName: true },
    take: 400,
  });
  const byCompany = new Map<string, { id: string; brandName: string }>();
  for (const m of meds) if (m.companyId && !byCompany.has(m.companyId)) byCompany.set(m.companyId, { id: m.id, brandName: m.brandName });
  const companies = [...byCompany.entries()];
  if (companies.length < 2) throw new Error('Need at least two catalogue companies that have medicines.');
  const [[coA, brandA], [coB, brandB]] = companies as [[string, { id: string; brandName: string }], [string, { id: string; brandName: string }]];
  const provider = await prisma.semenProvider.findFirst({ select: { id: true } });
  if (!provider) throw new Error('Need at least one SemenProvider.');

  const tag = randomBytes(3).toString('hex');
  const mk = async (label: string, input: Record<string, unknown>) => {
    const r = await createOrganization(actor, { nameBn: `স্মোক ${label}`, nameEn: `SMOKE ${label} ${tag}`, ...input });
    if (!r.ok) throw new Error(`createOrganization ${label}: ${r.code} ${r.message}`);
    await prisma.organization.update({ where: { id: r.value.id }, data: { status: 'ACTIVE' } });
    return r.value.id;
  };
  const orgA = await mk('Medicine A', { type: 'MEDICINE_COMPANY', catalogCompanyId: coA });
  const orgB = await mk('Medicine B', { type: 'MEDICINE_COMPANY', catalogCompanyId: coB });
  const orgC = await mk('Semen C', { type: 'SEMEN_COMPANY', semenProviderId: provider.id });
  check('admin service creates 3 organisations (2 medicine, 1 semen)', true, `${orgA.slice(0, 6)}/${orgB.slice(0, 6)}/${orgC.slice(0, 6)}`);

  const g1 = await createGrant(actor, orgA, { dataset: 'MEDICINE_USAGE', level: 'AGGREGATE', legalBasis: 'smoke test' });
  const g2 = await createGrant(actor, orgC, { dataset: 'SEMEN_USAGE', level: 'AGGREGATE', legalBasis: 'smoke test' });
  check('AGGREGATE grants created for A (medicine) and C (semen); B deliberately has none', g1.ok && g2.ok);

  // invite rows with a known token → real accept-invite endpoint
  const users: Record<string, { email: string; orgId: string; userId?: string }> = {
    A: { email: `smoke-a-${tag}@example.test`, orgId: orgA },
    B: { email: `smoke-b-${tag}@example.test`, orgId: orgB },
    C: { email: `smoke-c-${tag}@example.test`, orgId: orgC },
  };
  for (const [k, u] of Object.entries(users)) {
    const token = randomBytes(24).toString('base64url');
    await prisma.organizationInvite.create({
      data: { organizationId: u.orgId, email: u.email, orgRole: 'ORG_ANALYST', tokenHash: sha(token), expiresAt: new Date(Date.now() + 3600_000), invitedById: admin.id },
    });
    const short = await http('POST', '/api/portal/auth/accept-invite', { body: { token, password: 'short' } });
    if (k === 'A') check('accept-invite rejects a short password', short.status === 422, `status ${short.status}`);
    const ok = await http('POST', '/api/portal/auth/accept-invite', { body: { token, password: PASSWORD } });
    check(`accept-invite works (${k})`, ok.status === 200, `status ${ok.status}`);
    const again = await http('POST', '/api/portal/auth/accept-invite', { body: { token, password: PASSWORD } });
    if (k === 'A') check('invite token cannot be used twice', again.status === 410, `status ${again.status}`);
    u.userId = (await prisma.user.findFirst({ where: { email: u.email }, select: { id: true } }))?.id;
  }
  const members = await prisma.organizationMember.count({ where: { organizationId: { in: [orgA, orgB, orgC] } } });
  check('each accepted invite produced an OrganizationMember', members === 3, `members=${members}`);
  const uA = users.A as { email: string; orgId: string; userId: string };
  const uB = users.B as { email: string; orgId: string; userId: string };
  const uC = users.C as { email: string; orgId: string; userId: string };

  // aggregate rows: A has 7 (visible) + 2 (below 5), B has 9
  await prisma.aggMedicineUsage.createMany({
    data: [
      { periodMonth: MONTH, upazilaKey: 'SMOKE-U1', speciesGroup: 'cattle', brandId: brandA.id, isCatalog: true, prescriptionCount: 7 },
      { periodMonth: MONTH, upazilaKey: 'SMOKE-U2', speciesGroup: 'cattle', brandId: brandA.id, isCatalog: true, prescriptionCount: 2 },
      { periodMonth: MONTH, upazilaKey: 'SMOKE-U1', speciesGroup: 'cattle', brandId: brandB.id, isCatalog: true, prescriptionCount: 9 },
    ],
    skipDuplicates: true,
  });

  // ---- login flow ---------------------------------------------------------------------------------------
  async function loginAs(u: { email: string; userId: string }) {
    const bad = await http('POST', '/api/portal/auth/login', { body: { email: u.email, password: 'wrong-password-123' } });
    const good = await http('POST', '/api/portal/auth/login', { body: { email: u.email, password: PASSWORD } });
    // Replace the mailed code with a known one.
    await prisma.orgLoginChallenge.deleteMany({ where: { userId: u.userId, purpose: 'LOGIN', consumedAt: null } });
    await prisma.orgLoginChallenge.create({
      data: { userId: u.userId, purpose: 'LOGIN', codeHash: hashOtp(u.userId, CODE), expiresAt: new Date(Date.now() + 600_000) },
    });
    const pending = cookieOf(good.setCookie)?.header ?? `prani_portal_token=${await signPortalToken({ sub: u.userId, email: u.email, stage: 'otp_pending' }, 600)}`;
    const wrongOtp = await http('POST', '/api/portal/auth/verify-otp', { cookie: pending, body: { code: '000000' } });
    const rightOtp = await http('POST', '/api/portal/auth/verify-otp', { cookie: pending, body: { code: CODE } });
    const reuse = await http('POST', '/api/portal/auth/verify-otp', { cookie: pending, body: { code: CODE } });
    return { bad, good, wrongOtp, rightOtp, reuse, active: cookieOf(rightOtp.setCookie) };
  }

  const la = await loginAs(uA);
  check('login: wrong password → 401 INVALID_CREDENTIALS', la.bad.status === 401, `status ${la.bad.status}`);
  if (la.good.status === 200) check('login: right password → 200 and e-mail accepted by mailer', true);
  else if (la.good.status === 502) note('login: right password reached the OTP step but the mailer refused', 'MAIL_FAILED (502). Configure SMTP/partner mailer to test real delivery; the rest of the flow was tested with an injected code.');
  else check('login: right password → 200', false, `status ${la.good.status} ${la.good.text.slice(0, 120)}`);
  check('verify-otp: wrong code → 401 OTP_INVALID', la.wrongOtp.status === 401, `status ${la.wrongOtp.status}`);
  check('verify-otp: right code → 200 + session cookie', la.rightOtp.status === 200 && !!la.active, `status ${la.rightOtp.status}`);
  check('verify-otp: the same code cannot be reused', la.reuse.status >= 400, `status ${la.reuse.status}`);
  const raw = la.active?.raw ?? '';
  check('cookie flags: HttpOnly + SameSite=Lax + Path=/', /HttpOnly/i.test(raw) && /SameSite=Lax/i.test(raw) && /Path=\//i.test(raw), raw.replace(/=[^;]+/, '=<token>'));
  if (process.env.NODE_ENV === 'production') check('cookie flag: Secure in production', /;\s*Secure/i.test(raw));
  else note('cookie Secure flag', 'only set in production; not asserted here');
  const ckA = la.active?.header;
  if (!ckA) throw new Error('No active session for A; cannot continue.');

  const lb = await loginAs(uB);
  const lc = await loginAs(uC);
  const ckB = lb.active?.header;
  const ckC = lc.active?.header;
  if (!ckB || !ckC) throw new Error('Could not sign in B/C.');

  const me = await http('GET', '/api/portal/auth/me', { cookie: ckA });
  check('GET /me with session → 200 and the right organisation', me.status === 200 && me.text.includes(`SMOKE Medicine A ${tag}`), `status ${me.status}`);
  const sidA = JSON.parse(Buffer.from(ckA.split('=')[1]!.split('.')[1]!, 'base64url').toString()).sid as string | undefined;
  check('JWT carries a session id (sid)', !!sidA && sidA.length >= 32);
  if (sidA) {
    const row = await prisma.userSession.findFirst({ where: { sidHash: hashSid(sidA) } });
    const dump = JSON.stringify(row);
    const jwt = ckA.split('=')[1]!;
    check('session row exists, is ORG_PORTAL, ACTIVE, linked to the organisation', !!row && String(row.channel) === 'ORG_PORTAL' && String(row.status) === 'ACTIVE' && row.organizationId === orgA, row ? `channel=${row.channel} status=${row.status}` : 'no row');
    check('database holds only sha256(sid): neither the raw sid nor the JWT is stored', !!row && row.sidHash === hashSid(sidA) && !dump.includes(sidA) && !dump.includes(jwt));
    check('no session row is keyed by the raw sid', (await prisma.userSession.count({ where: { sidHash: sidA } })) === 0);
  }
  const otpOnly = cookieOf(la.good.setCookie)?.header;
  if (otpOnly) {
    const early = await http('GET', '/api/portal/medicine/usage?from=2026-12&to=2026-12', { cookie: otpOnly });
    check('an otp_pending cookie cannot read data', early.status === 401, `status ${early.status}`);
  }

  // ---- data scope ---------------------------------------------------------------------------------------
  const q = `from=${MONTH}&to=${MONTH}`;
  const aBrand = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand`, { cookie: ckA });
  check('A reads medicine usage → 200', aBrand.status === 200, `status ${aBrand.status}`);
  check('A sees its own brand and never B\'s brand', aBrand.text.includes(brandA.brandName) && !aBrand.text.includes(brandB.brandName), `A=${brandA.brandName} | B=${brandB.brandName}`);
  const aCells = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand,upazila`, { cookie: ckA });
  const cells: any[] = data(aCells.json)?.rows ?? [];
  const exposesTwo = cells.some((r) => r.count === 2);
  check('cells under 5 are suppressed (count 2 is never returned)', aCells.status === 200 && !exposesTwo && cells.some((r) => r.suppressed), `rows=${cells.length}`);
  const three = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand,upazila,species`, { cookie: ckA });
  check('more than 2 grouping dimensions → 422', three.status === 422, `status ${three.status}`);
  const badDim = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=farmer`, { cookie: ckA });
  check('unknown dimension (e.g. farmer) → 422', badDim.status === 422, `status ${badDim.status}`);

  const bData = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand`, { cookie: ckB });
  check('B has no grant → 403 NO_GRANT, and no data leaks', bData.status === 403 && !bData.text.includes(brandB.brandName), `status ${bData.status}`);
  const spoof = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand&organizationId=${orgB}&catalogCompanyId=${coB}`, { cookie: ckA });
  check('query-string org/company ids are ignored (A still sees only A)', spoof.status === 200 && !spoof.text.includes(brandB.brandName));
  const hdr = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand`, { cookie: ckA, headers: { 'x-portal-org': orgB } });
  check('x-portal-org of an organisation A is not a member of → 403, never B\'s data', hdr.status === 403 && !hdr.text.includes(brandB.brandName), `status ${hdr.status}`);
  const hdrOwn = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand`, { cookie: ckA, headers: { 'x-portal-org': orgA } });
  check('x-portal-org of A\'s own organisation works', hdrOwn.status === 200, `status ${hdrOwn.status}`);

  const aSemen = await http('GET', `/api/portal/semen/usage?${q}&groupBy=month`, { cookie: ckA });
  check('medicine organisation cannot read semen dataset → 403', aSemen.status === 403, `status ${aSemen.status}`);
  const cMed = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=month`, { cookie: ckC });
  check('semen organisation cannot read medicine dataset → 403', cMed.status === 403, `status ${cMed.status}`);
  const cSemen = await http('GET', `/api/portal/semen/usage?${q}&groupBy=month`, { cookie: ckC });
  check('semen organisation reads its own dataset → 200', cSemen.status === 200, `status ${cSemen.status} ${cSemen.text.slice(0, 100)}`);

  const adminProbe = await http('GET', '/api/admin/organizations', { cookie: ckA });
  check('portal cookie cannot call admin organisations list (401/403)', adminProbe.status === 401 || adminProbe.status === 403, `status ${adminProbe.status}`);
  const adminOne = await http('GET', `/api/admin/organizations/${orgB}`, { cookie: ckA });
  check('portal cookie cannot read another organisation via admin API (401/403/404)', [401, 403, 404].includes(adminOne.status), `status ${adminOne.status}`);
  const adminAnon = await http('GET', `/api/admin/organizations/${orgB}`);
  check('anonymous cannot read an organisation via admin API (401/403)', adminAnon.status === 401 || adminAnon.status === 403, `status ${adminAnon.status}`);
  const unknown = await http('GET', `/api/admin/organizations/does-not-exist`, { cookie: ckA });
  check('unknown organisation id with portal cookie → 401/403/404, never 200', [401, 403, 404].includes(unknown.status), `status ${unknown.status}`);

  const events = await prisma.portalAccessEvent.count({ where: { organizationId: { in: [orgA, orgB, orgC] } } });
  check('every portal read/deny was written to PortalAccessEvent', events > 0, `events=${events}`);

  // ---- logout & expiry ----------------------------------------------------------------------------------
  const out = await http('POST', '/api/portal/auth/logout', { cookie: ckA });
  check('logout → 200 and the cookie is cleared', out.status === 200 && /Max-Age=0|Expires=/i.test(out.setCookie.join(' ')), `status ${out.status}`);
  const after = await http('GET', '/api/portal/auth/me', { cookie: ckA });
  check('logout revokes server-side: the copied (still unexpired) cookie is rejected', after.status === 401 && after.json?.error?.code === 'SESSION_ENDED', `status ${after.status} code ${after.json?.error?.code}`);
  const afterData = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand`, { cookie: ckA });
  check('revoked cookie cannot read portal data either', afterData.status === 401 && !afterData.text.includes(brandA.brandName), `status ${afterData.status}`);
  if (sidA) {
    const row = await prisma.userSession.findFirst({ where: { sidHash: hashSid(sidA) } });
    check('session row is REVOKED with reason "logout"', !!row && String(row.status) === 'REVOKED' && row.revokedReason === 'logout' && !!row.revokedAt);
  }
  const mkSession = async (userId: string, email: string, orgId: string, ttl: number) => {
    const sess = await createPortalSession({ userId, organizationId: orgId });
    return { sid: sess.sid, cookie: `prani_portal_token=${await signPortalToken({ sub: userId, email, stage: 'active', sid: sess.sid, stepUpAt: Math.floor(Date.now() / 1000) }, ttl)}` };
  };
  const manual = await mkSession(uA.userId, uA.email, orgA, 3600);
  check('control: a freshly created session works', (await http('GET', '/api/portal/auth/me', { cookie: manual.cookie })).status === 200);
  await revokePortalSession(manual.sid, 'smoke');
  check('a revoked session with a perfectly valid, unexpired JWT is rejected', (await http('GET', '/api/portal/auth/me', { cookie: manual.cookie })).status === 401);
  const forged = `prani_portal_token=${await signPortalToken({ sub: uA.userId, email: uA.email, stage: 'active', sid: 'x'.repeat(43) }, 3600)}`;
  check('a correctly signed token for a session id that was never issued is rejected', (await http('GET', '/api/portal/auth/me', { cookie: forged })).status === 401);
  const crossUser = await createPortalSession({ userId: uB.userId, organizationId: orgB });
  const stolen = `prani_portal_token=${await signPortalToken({ sub: uA.userId, email: uA.email, stage: 'active', sid: crossUser.sid }, 3600)}`;
  check('another user\'s session id inside A\'s token is rejected', (await http('GET', '/api/portal/auth/me', { cookie: stolen })).status === 401);
  const shortLived = (await mkSession(uA.userId, uA.email, orgA, 1)).cookie;
  await new Promise((r) => setTimeout(r, 2500));
  const expired = await http('GET', '/api/portal/auth/me', { cookie: shortLived });
  check('expired session cookie → 401', expired.status === 401, `status ${expired.status}`);
  const garbage = await http('GET', '/api/portal/auth/me', { cookie: 'prani_portal_token=not.a.jwt' });
  check('garbage cookie → 401', garbage.status === 401, `status ${garbage.status}`);

  // OTP abuse: five wrong codes end every live session of the user
  const a2 = await loginAs(uA);
  const ckA2 = a2.active?.header;
  check('second login of A works', !!ckA2 && (await http('GET', '/api/portal/auth/me', { cookie: ckA2 })).status === 200);
  const sentinel = await mkSession(uA.userId, uA.email, orgA, 3600);
  await http('POST', '/api/portal/auth/login', { body: { email: uA.email, password: PASSWORD } });
  await prisma.orgLoginChallenge.deleteMany({ where: { userId: uA.userId, purpose: 'LOGIN', consumedAt: null } });
  await prisma.orgLoginChallenge.create({ data: { userId: uA.userId, purpose: 'LOGIN', codeHash: hashOtp(uA.userId, CODE), expiresAt: new Date(Date.now() + 600_000) } });
  const pendingA = `prani_portal_token=${await signPortalToken({ sub: uA.userId, email: uA.email, stage: 'otp_pending' }, 600)}`;
  let last = 0;
  for (let i = 0; i < 5; i++) last = (await http('POST', '/api/portal/auth/verify-otp', { cookie: pendingA, body: { code: '000000' } })).status;
  const locked = await http('POST', '/api/portal/auth/verify-otp', { cookie: pendingA, body: { code: CODE } });
  check('5 wrong OTP codes lock the challenge (even the right code is refused afterwards)', last === 401 && locked.status === 429, `last=${last} then ${locked.status}`);
  check('OTP abuse revoked A\'s other live sessions', (await http('GET', '/api/portal/auth/me', { cookie: ckA2 ?? '' })).status === 401 && (await http('GET', '/api/portal/auth/me', { cookie: sentinel.cookie })).status === 401);

  // suspended organisation, through the real admin service
  const sessB = await mkSession(uB.userId, uB.email, orgB, 3600);
  check('control: B has a live session before suspension', (await http('GET', '/api/portal/auth/me', { cookie: sessB.cookie })).status === 200);
  const sus = await setOrganizationStatus(actor, orgB, 'SUSPENDED', 'smoke test');
  check('admin service suspends the organisation', sus.ok);
  const bRow = await prisma.userSession.findFirst({ where: { organizationId: orgB, userId: uB.userId }, orderBy: { createdAt: 'desc' } });
  check('suspension revoked B\'s sessions server-side (reason organization_suspended)', !!bRow && String(bRow.status) === 'REVOKED' && bRow.revokedReason === 'organization_suspended', bRow ? `status=${bRow.status} reason=${bRow.revokedReason}` : 'no row');
  const susMe = await http('GET', '/api/portal/auth/me', { cookie: sessB.cookie });
  check('B\'s old cookie is rejected after suspension', susMe.status === 401, `status ${susMe.status}`);
  const susB = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand`, { cookie: ckB });
  check('B\'s session from before is rejected on data too', susB.status === 401 && !susB.text.includes(brandB.brandName), `status ${susB.status}`);
  const susLogin = await http('POST', '/api/portal/auth/login', { body: { email: uB.email, password: PASSWORD } });
  check('suspended organisation cannot sign in', susLogin.status === 401, `status ${susLogin.status}`);
  const aStill = await http('GET', `/api/portal/medicine/usage?${q}&groupBy=brand`, { cookie: (await mkSession(uA.userId, uA.email, orgA, 3600)).cookie });
  check('suspending B does not touch A', aStill.status === 200, `status ${aStill.status}`);

  // ---- cleanup ------------------------------------------------------------------------------------------
  if (!KEEP) await cleanup('end of run');
  else note('cleanup', '--keep: fixtures left in place');

  await disconnectPrisma();
  const failed = rows.filter((r) => !r.ok);
  console.log(`\n${rows.filter((r) => r.ok && !r.detail.startsWith('NOTE')).length} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log('FAILED:');
    for (const f of failed) console.log(` - ${f.name}${f.detail ? ` (${f.detail})` : ''}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('SMOKE ABORTED:', e);
  process.exit(2);
});
