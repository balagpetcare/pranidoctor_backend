import { writeFileSync } from 'node:fs';
import { loadEnvironment } from '../src/shared/config/load-env.js';
loadEnvironment();
if ((process.env.NODE_ENV ?? 'development').toLowerCase() !== 'development') throw new Error('Portal UI sessions require NODE_ENV=development');
const db = process.env.DATABASE_URL ?? '';
const host = db.replace(/^['"]|['"]$/g, '').match(/@([^/:?]+)/)?.[1];
if (!host || !['localhost', '127.0.0.1'].includes(host)) throw new Error('Portal UI sessions require a localhost database');
const out = process.argv[2];
if (!out) throw new Error('output path required');
const { prisma, disconnectPrisma } = await import('../src/lib/prisma.js');
const { createPortalSession } = await import('../src/modules/portal/portal-session.service.js');
const { signPortalToken } = await import('../src/modules/portal/portal-token.js');
const user = await prisma.user.findUnique({ where: { email: 'portal-demo@pranidoctor.local' }, select: { id: true, email: true } });
if (!user) throw new Error('demo portal user not found; run portal:dev-seed first');
// The seed writes these four as `DEMO …` (upper case) and links each one to a provider; older fixtures with a
// differently-cased name have no grants and no provider link, so matching the seed's spelling keeps the run honest.
const memberships = await prisma.organizationMember.findMany({ where: { userId: user.id, isActive: true, organization: { nameEn: { startsWith: 'DEMO ' } } }, include: { organization: { select: { id: true, type: true, nameEn: true } } } });
if (memberships.length !== 4) throw new Error(`expected four demo organizations, found ${memberships.length}`);
const sessions = [];
for (const membership of memberships) {
  const session = await createPortalSession({ userId: user.id, organizationId: membership.organization.id });
  const token = await signPortalToken({ sub: user.id, email: user.email, stage: 'active', sid: session.sid, stepUpAt: Math.floor(Date.now() / 1000) });
  sessions.push({ type: membership.organization.type, name: membership.organization.nameEn, orgId: membership.organization.id, token });
}
writeFileSync(out, JSON.stringify(sessions), { mode: 0o600 });
await disconnectPrisma();
