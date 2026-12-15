import { loadEnvironment } from '../src/shared/config/load-env.js';
loadEnvironment();
import bcrypt from 'bcryptjs';
import { OrgMemberRole, OrganizationStatus, OrganizationType, UserRole, UserStatus } from '../src/generated/prisma/index.js';

const [providerSlug, emailArg, password] = process.argv.slice(2);
const dbUrl = process.env.DATABASE_URL?.trim();
if (!dbUrl) throw new Error('DATABASE_URL is required');
const parsed = new URL(dbUrl);
if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase())) throw new Error('Refusing non-local DATABASE_URL');
if ((process.env.NODE_ENV ?? 'development') !== 'development') throw new Error('This script only runs with NODE_ENV=development');
if (!providerSlug || !emailArg || !password || password.length < 10) throw new Error('Usage: pnpm tsx scripts/create-dev-portal-user.ts <providerSlug> <email> <password-10+>');
const email = emailArg.trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('A valid email is required');

async function main() {
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  const provider = await prisma.semenProvider.findUnique({ where: { slug: providerSlug } });
  if (!provider) throw new Error(`SemenProvider not found: ${providerSlug}`);
  const hash = await bcrypt.hash(password, 12);
  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.upsert({ where: { email }, create: { email, passwordHash: hash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE }, update: { passwordHash: hash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE } });
    const org = await tx.organization.create({ data: { type: OrganizationType.SEMEN_COMPANY, status: OrganizationStatus.ACTIVE, nameBn: provider.nameBn || provider.name, nameEn: provider.name, contactEmail: email, semenProviderId: provider.id, verifiedAt: new Date(), verifiedById: user.id, maxMembers: 10 } });
    await tx.organizationMember.create({ data: { organizationId: org.id, userId: user.id, orgRole: OrgMemberRole.ORG_ADMIN, acceptedAt: new Date() } });
    return { orgId: org.id };
  });
  console.info(`Created local SEMEN_COMPANY organization ${result.orgId}; login email: ${email}`);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : 'Creation failed'); process.exitCode = 1; }).finally(async () => { const { disconnectPrisma } = await import('../src/shared/database/prisma.js'); await disconnectPrisma(); });
