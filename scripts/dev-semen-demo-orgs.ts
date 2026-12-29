/**
 * Dev-only seed for the two cross-tenant demonstration organisations used by the semen company portal.
 *
 *   BRAC  — semen company A
 *   ACI   — semen company B
 *
 * Every row is upserted by natural key, so re-running is safe and never duplicates. The script refuses to run
 * outside NODE_ENV=development or against a non-local database.
 *
 *   pnpm exec tsx scripts/dev-semen-demo-orgs.ts
 *
 * The portal owner password comes from PORTAL_DEV_SEED_PASSWORD (same variable the existing
 * `portal:dev-seed` script uses) and is never printed.
 */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

import bcrypt from 'bcryptjs';

import {
  OrganizationStatus,
  OrganizationType,
  OrgMemberRole,
  SemenBatchStatus,
  SemenBullStatus,
  UserRole,
  UserStatus,
} from '../src/generated/prisma/index.js';
import { prisma, disconnectPrisma } from '../src/lib/prisma.js';

const SEED_TAG = 'DEV semen-portal fixture; removable with dev:semen-demo-orgs --reset-safe';

type OrgSpec = {
  key: 'brac' | 'aci';
  providerSlug: string;
  providerName: string;
  providerNameBn: string;
  organizationNameBn: string;
  organizationNameEn: string;
  shortName: string;
  ownerEmail: string;
  bulls: { code: string; name: string; breedId: string; sireId: string }[];
  batches: { batchNo: string; bullCode: string; strawsTotal: number; producedDaysAgo: number; expiresInDays: number; motility: number }[];
  technicians: { email: string; displayCode: string }[];
};

const SPECS: OrgSpec[] = [
  {
    key: 'brac',
    providerSlug: 'brac',
    providerName: 'BRAC',
    providerNameBn: 'ব্র্যাক',
    organizationNameBn: 'ব্র্যাক সিমেন কোম্পানি (ডেভ)',
    organizationNameEn: 'BRAC Semen Company (dev)',
    shortName: 'BRAC-DEV',
    ownerEmail: 'brac.owner@pranidoctor.local',
    bulls: [
      { code: 'BRAC-BULL-101', name: 'BRAC Bull 101', breedId: 'FRIESIAN', sireId: 'SIRE-101' },
      { code: 'BRAC-BULL-102', name: 'BRAC Bull 102', breedId: 'SAHIWAL', sireId: 'SIRE-102' },
      { code: 'BRAC-BULL-103', name: 'BRAC Bull 103', breedId: 'FRIESIAN', sireId: 'SIRE-103' },
    ],
    batches: [
      { batchNo: 'BRAC-B-2026-01', bullCode: 'BRAC-BULL-101', strawsTotal: 500, producedDaysAgo: 40, expiresInDays: 300, motility: 72 },
      { batchNo: 'BRAC-B-2026-02', bullCode: 'BRAC-BULL-102', strawsTotal: 320, producedDaysAgo: 12, expiresInDays: 330, motility: 68 },
    ],
    technicians: [
      { email: 'brac.tech1@pranidoctor.local', displayCode: 'BRAC-TECH-1' },
      { email: 'brac.tech2@pranidoctor.local', displayCode: 'BRAC-TECH-2' },
    ],
  },
  {
    key: 'aci',
    providerSlug: 'aci',
    providerName: 'ACI',
    providerNameBn: 'এসিআই',
    organizationNameBn: 'এসিআই সিমেন কোম্পানি (ডেভ)',
    organizationNameEn: 'ACI Semen Company (dev)',
    shortName: 'ACI-DEV',
    ownerEmail: 'aci.owner@pranidoctor.local',
    bulls: [
      { code: 'ACI-BULL-201', name: 'ACI Bull 201', breedId: 'SAHIWAL', sireId: 'SIRE-201' },
      { code: 'ACI-BULL-202', name: 'ACI Bull 202', breedId: 'FRIESIAN', sireId: 'SIRE-202' },
    ],
    batches: [
      { batchNo: 'ACI-B-2026-01', bullCode: 'ACI-BULL-201', strawsTotal: 400, producedDaysAgo: 25, expiresInDays: 320, motility: 70 },
      { batchNo: 'ACI-B-2026-02', bullCode: 'ACI-BULL-202', strawsTotal: 260, producedDaysAgo: 5, expiresInDays: 340, motility: 66 },
    ],
    technicians: [
      { email: 'aci.tech1@pranidoctor.local', displayCode: 'ACI-TECH-1' },
      { email: 'aci.tech2@pranidoctor.local', displayCode: 'ACI-TECH-2' },
    ],
  },
];

function assertEnvironment(): { password: string } {
  if ((process.env.NODE_ENV ?? 'development').toLowerCase() !== 'development') {
    throw new Error('dev-semen-demo-orgs is development-only (NODE_ENV must be "development").');
  }
  const url = process.env.DATABASE_URL ?? '';
  if (!url) throw new Error('DATABASE_URL is required.');
  const host = new URL(url.replace(/^['"]|['"]$/g, '')).hostname;
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('dev-semen-demo-orgs refuses a non-local database host.');
  }
  const password = process.env.PORTAL_DEV_SEED_PASSWORD?.trim();
  if (!password || password.length < 10) {
    throw new Error('PORTAL_DEV_SEED_PASSWORD must be set (10+ characters) to seed the demo portal owners; it is never printed.');
  }
  return { password };
}

const daysFromNow = (days: number): Date => new Date(Date.now() + days * 86_400_000);

async function upsertProvider(spec: OrgSpec): Promise<string> {
  const row = await prisma.semenProvider.upsert({
    where: { slug: spec.providerSlug },
    create: {
      slug: spec.providerSlug,
      name: spec.providerName,
      nameBn: spec.providerNameBn,
      description: SEED_TAG,
      isActive: true,
    },
    update: { name: spec.providerName, nameBn: spec.providerNameBn, isActive: true },
    select: { id: true },
  });
  return row.id;
}

async function upsertOwner(email: string, passwordHash: string): Promise<string> {
  const row = await prisma.user.upsert({
    where: { email },
    create: { email, passwordHash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE },
    update: { passwordHash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  return row.id;
}

async function upsertOrganization(spec: OrgSpec, providerId: string, ownerId: string): Promise<string> {
  const existing = await prisma.organization.findFirst({
    where: { OR: [{ semenProviderId: providerId }, { nameEn: spec.organizationNameEn }] },
    select: { id: true },
  });
  const common = {
    type: OrganizationType.SEMEN_COMPANY,
    status: OrganizationStatus.ACTIVE,
    semenProviderId: providerId,
    verifiedAt: new Date(),
    verifiedById: ownerId,
    suspendedAt: null,
    suspendReason: null,
  } as const;
  // An organisation that already exists keeps its own names: the demo seed must never rename a real dev org.
  const org = existing
    ? await prisma.organization.update({
        where: { id: existing.id },
        data: { ...common, maxMembers: Math.max(5, (await prisma.organization.findUnique({ where: { id: existing.id }, select: { maxMembers: true } }))?.maxMembers ?? 5) },
        select: { id: true },
      })
    : await prisma.organization.create({
        data: {
          ...common,
          nameBn: spec.organizationNameBn,
          nameEn: spec.organizationNameEn,
          shortName: spec.shortName,
          maxMembers: 5,
        },
        select: { id: true },
      });
  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: org.id, userId: ownerId } },
    create: { organizationId: org.id, userId: ownerId, orgRole: OrgMemberRole.ORG_ADMIN, acceptedAt: new Date() },
    update: { orgRole: OrgMemberRole.ORG_ADMIN, isActive: true, acceptedAt: new Date() },
  });
  return org.id;
}

async function upsertBulls(spec: OrgSpec, providerId: string, ownerId: string): Promise<Map<string, string>> {
  const byCode = new Map<string, string>();
  for (const bull of spec.bulls) {
    const row = await prisma.semenBull.upsert({
      where: { semenProviderId_code: { semenProviderId: providerId, code: bull.code } },
      create: {
        semenProviderId: providerId,
        code: bull.code,
        name: bull.name,
        breedId: bull.breedId,
        sireId: bull.sireId,
        healthCertFileIds: [],
        status: SemenBullStatus.APPROVED,
        verifiedAt: new Date(),
        verifiedById: ownerId,
      },
      update: { name: bull.name, breedId: bull.breedId, sireId: bull.sireId, status: SemenBullStatus.APPROVED },
      select: { id: true },
    });
    byCode.set(bull.code, row.id);
  }
  return byCode;
}

async function upsertBatches(spec: OrgSpec, providerId: string, ownerId: string, bulls: Map<string, string>): Promise<void> {
  for (const batch of spec.batches) {
    const bullId = bulls.get(batch.bullCode) ?? null;
    await prisma.semenBatch.upsert({
      where: { semenProviderId_batchNo: { semenProviderId: providerId, batchNo: batch.batchNo } },
      create: {
        semenProviderId: providerId,
        bullId,
        batchNo: batch.batchNo,
        producedOn: daysFromNow(-batch.producedDaysAgo),
        expiresOn: daysFromNow(batch.expiresInDays),
        strawsTotal: batch.strawsTotal,
        motilityPostThaw: batch.motility,
        status: SemenBatchStatus.APPROVED,
        origin: 'COMPANY',
        verifiedAt: new Date(),
        verifiedById: ownerId,
        storageNote: SEED_TAG,
      },
      update: {
        bullId,
        strawsTotal: batch.strawsTotal,
        motilityPostThaw: batch.motility,
        status: SemenBatchStatus.APPROVED,
      },
    });
  }
}

async function upsertTechnicians(spec: OrgSpec, passwordHash: string): Promise<void> {
  for (const tech of spec.technicians) {
    const user = await prisma.user.upsert({
      where: { email: tech.email },
      create: { email: tech.email, passwordHash, role: UserRole.AI_TECHNICIAN, status: UserStatus.ACTIVE },
      update: { passwordHash, role: UserRole.AI_TECHNICIAN, status: UserStatus.ACTIVE },
      select: { id: true },
    });
    await prisma.aiTechnicianProfile.upsert({
      where: { userId: user.id },
      create: { userId: user.id, displayName: tech.displayCode, bio: SEED_TAG },
      update: { displayName: tech.displayCode },
    });
  }
}

async function main(): Promise<void> {
  const { password } = assertEnvironment();
  const passwordHash = await bcrypt.hash(password, 12);
  const restored = await prisma.organization.updateMany({
    where: { semenProvider: { slug: 'brac' }, nameEn: 'BRAC Semen Company (dev)' },
    data: { nameEn: 'BRAC' },
  });
  if (restored.count > 0) console.warn(`[dev-semen-demo-orgs] restored ${restored.count} renamed BRAC organisation name.`);
  const summary: string[] = [];

  for (const spec of SPECS) {
    const providerId = await upsertProvider(spec);
    const ownerId = await upsertOwner(spec.ownerEmail, passwordHash);
    const organizationId = await upsertOrganization(spec, providerId, ownerId);
    const bulls = await upsertBulls(spec, providerId, ownerId);
    await upsertBatches(spec, providerId, ownerId, bulls);
    await upsertTechnicians(spec, passwordHash);
    summary.push(`${spec.organizationNameEn}: org=${organizationId} provider=${providerId} owner=${spec.ownerEmail} bulls=${bulls.size} batches=${spec.batches.length} technicians=${spec.technicians.length}`);
  }

  for (const line of summary) console.warn(`[dev-semen-demo-orgs] ${line}`);
  console.warn('[dev-semen-demo-orgs] done. Password was not printed.');
}

main()
  .catch((error: unknown) => {
    console.error('[dev-semen-demo-orgs] failed:', error instanceof Error ? error.message : 'unknown error');
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
