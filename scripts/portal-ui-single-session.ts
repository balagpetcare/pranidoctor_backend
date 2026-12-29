/**
 * One-portal-user-per-organisation, for browser evidence.
 *
 * `portal-ui-sessions.ts` signs four tokens for one demo user who is ORG_ADMIN of four demo organisations. The portal
 * resolves the acting organisation from the session, falling back to the user's first live membership, so all four
 * tokens land on the same organisation — and every persona but that one renders "No access to this section".
 *
 * This script sidesteps that without touching the shared seed: it creates a user who is a member of exactly one demo
 * organisation, so the fallback is unambiguous, and signs one session for it.
 *
 * Usage: npx tsx scripts/portal-ui-single-session.ts <ORG_TYPE> <output.json>
 */
import { writeFileSync } from 'node:fs';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();
if ((process.env.NODE_ENV ?? 'development').toLowerCase() !== 'development') {
  throw new Error('Portal UI sessions require NODE_ENV=development');
}
const db = process.env.DATABASE_URL ?? '';
const host = db.replace(/^['"]|['"]$/g, '').match(/@([^/:?]+)/)?.[1];
if (!host || !['localhost', '127.0.0.1'].includes(host)) {
  throw new Error('Portal UI sessions require a localhost database');
}
const orgType = process.argv[2];
const out = process.argv[3];
if (!orgType || !out) throw new Error('usage: <ORG_TYPE> <output.json>');

const { prisma, disconnectPrisma } = await import('../src/lib/prisma.js');
const { createPortalSession } = await import('../src/modules/portal/portal-session.service.js');
const { signPortalToken } = await import('../src/modules/portal/portal-token.js');
const { OrgMemberRole, OrganizationStatus, UserRole, UserStatus } = await import('../src/generated/prisma/index.js');

const prefix = orgType === 'MEDICINE_COMPANY' ? 'DEMO Medicine' : orgType === 'SEMEN_COMPANY' ? 'DEMO Semen' : orgType === 'REGULATOR' ? 'DEMO Council' : 'DEMO Authority';
const organization = await prisma.organization.findFirst({
  where: { type: orgType, nameEn: { startsWith: prefix }, status: OrganizationStatus.ACTIVE },
  select: { id: true, nameEn: true },
});
if (!organization) throw new Error(`no demo ${orgType} organisation; run portal:dev-seed first`);

const email = `portal-qa-${orgType.toLowerCase().replaceAll('_', '-')}@pranidoctor.local`;
// A loginless fixture: the token is signed here, never a password. `passwordHash` cannot be null, so it holds a value
// `bcrypt.compare` can never match.
const user = await prisma.user.upsert({
  where: { email },
  create: { email, passwordHash: '!loginless-fixture!', role: UserRole.ORG_USER, status: UserStatus.ACTIVE },
  update: { role: UserRole.ORG_USER, status: UserStatus.ACTIVE },
});
await prisma.organizationMember.upsert({
  where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
  create: { organizationId: organization.id, userId: user.id, orgRole: OrgMemberRole.ORG_ADMIN, acceptedAt: new Date() },
  update: { orgRole: OrgMemberRole.ORG_ADMIN, isActive: true, acceptedAt: new Date() },
});
const other = await prisma.organizationMember.findMany({ where: { userId: user.id, NOT: { organizationId: organization.id } }, select: { id: true } });
if (other.length) {
  await prisma.organizationMember.updateMany({ where: { id: { in: other.map((m) => m.id) } }, data: { isActive: false } });
}

const session = await createPortalSession({ userId: user.id, organizationId: organization.id });
const token = await signPortalToken({
  sub: user.id,
  email: user.email,
  stage: 'active',
  sid: session.sid,
  stepUpAt: Math.floor(Date.now() / 1000),
});
writeFileSync(out, JSON.stringify({ type: orgType, name: organization.nameEn, token }), { mode: 0o600 });
console.info(`[portal-ui-single-session] signed one ${orgType} session for ${organization.nameEn}`);
await disconnectPrisma();
