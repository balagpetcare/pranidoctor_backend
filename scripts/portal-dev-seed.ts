import { loadEnvironment } from '../src/shared/config/load-env.js';
loadEnvironment();
import bcrypt from 'bcryptjs';
import { OrganizationStatus, OrganizationType, OrgMemberRole, UserRole, UserStatus, DataGrantLevel } from '../src/generated/prisma/index.js';
import { prisma, disconnectPrisma } from '../src/lib/prisma.js';

const password = process.env.PORTAL_DEV_SEED_PASSWORD?.trim();
if (!password || password.length < 10) throw new Error('PORTAL_DEV_SEED_PASSWORD must be set (10+ characters); value is never printed.');
if ((process.env.NODE_ENV ?? 'development').toLowerCase() !== 'development') throw new Error('portal:dev-seed is development-only.');
const email = 'portal-demo@pranidoctor.local';
const definitions = [
  { type: OrganizationType.MEDICINE_COMPANY, nameEn: 'Demo Medicine Portal', dataset: 'MEDICINE_USAGE' },
  { type: OrganizationType.SEMEN_COMPANY, nameEn: 'Demo Semen Portal', dataset: 'SEMEN_USAGE' },
  { type: OrganizationType.REGULATOR, nameEn: 'Demo Council Portal', dataset: 'COMPLIANCE' },
  { type: OrganizationType.GOVT_AUTHORITY, nameEn: 'Demo Authority Portal', dataset: 'DISEASE_SURVEILLANCE' },
] as const;

async function main() {
  const hash = await bcrypt.hash(password, 12);
  const user = await prisma.user.upsert({ where: { email }, create: { email, passwordHash: hash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE }, update: { passwordHash: hash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE } });
  for (const d of definitions) {
    let org = await prisma.organization.findFirst({ where: { nameEn: d.nameEn } });
    if (!org) org = await prisma.organization.create({ data: { type: d.type, status: OrganizationStatus.ACTIVE, nameBn: `ডেমো ${d.nameEn}`, nameEn: d.nameEn, shortName: 'DEMO', featureFlags: { demo: true }, maxMembers: 10, verifiedAt: new Date(), verifiedById: user.id } });
    else org = await prisma.organization.update({ where: { id: org.id }, data: { status: OrganizationStatus.ACTIVE, featureFlags: { demo: true } } });
    await prisma.organizationMember.upsert({ where: { organizationId_userId: { organizationId: org.id, userId: user.id } }, create: { organizationId: org.id, userId: user.id, orgRole: OrgMemberRole.ORG_ADMIN, acceptedAt: new Date() }, update: { orgRole: OrgMemberRole.ORG_ADMIN, isActive: true } });
    await prisma.dataAccessGrant.upsert({ where: { id: `${org.id}-demo-aggregate` }, create: { id: `${org.id}-demo-aggregate`, organizationId: org.id, dataset: d.dataset, level: DataGrantLevel.AGGREGATE, legalBasis: 'Local development demo grant', approvedById: user.id }, update: { revokedAt: null, level: DataGrantLevel.AGGREGATE } });
  }
  console.info('[portal:dev-seed] Demo organizations and member upserted. Password was not printed.');
}
main().catch((e) => { console.error('[portal:dev-seed] failed:', e instanceof Error ? e.message : 'unknown error'); process.exitCode = 1; }).finally(() => disconnectPrisma());
