/**
 * Fixture harness for the semen company portal tests.
 *
 * Two companies (`brac`, `aci`) are created in the disposable `*_test` database with one of every row the
 * portal touches: bulls, batches, central stock, ledger lines, an ACTIVE and an INVITED technician link, an
 * issue in transit, an open alert, a pending change request and a support ticket. The cross-tenant suite then
 * drives the real HTTP handlers with company A's session and company B's ids.
 *
 * Guard rails, deliberately the same as the semen-stock integration tests:
 *   - `TEST_DATABASE_URL` is required and must be local with a `_test` suffix; `DATABASE_URL` is never used;
 *   - the client is installed as the process-wide `getPrisma()` instance, so services under test talk to the
 *     test database and nothing else;
 *   - `resetPortalTables` truncates only inside that database, and only what the tests create.
 */
import { loadEnvironment } from '../../shared/config/load-env.js';
import { loadConfig } from '../../shared/config/config.loader.js';
import { createPrismaClient } from '../../shared/database/prisma.js';
import type { PrismaClient } from '../../generated/prisma/index.js';
import {
  AiTechnicianStatus,
  CompanyLinkStatus,
  OrganizationStatus,
  OrganizationType,
  OrgMemberRole,
  SemenBatchStatus,
  SemenBullStatus,
  SemenChangeRequestStatus,
  SemenChangeTargetType,
  SemenStockAlertKind,
  SemenStockAlertState,
  StockIssueStatus,
  UserRole,
  UserStatus,
} from '../../generated/prisma/index.js';

import type { PortalActor } from './portal-auth.service.js';
import { effectivePermissions } from './portal-permissions.js';
import { createPortalSession } from './portal-session.service.js';
import { PORTAL_SESSION_COOKIE, signPortalToken } from './portal-token.js';

export type CompanyKey = 'brac' | 'aci';

export type SeededCompany = {
  key: CompanyKey;
  organizationId: string;
  semenProviderId: string;
  ownerUserId: string;
  ownerMemberId: string;
  technicianUserId: string;
  technicianProfileId: string;
  bullIds: { first: string; second: string };
  batchIds: { first: string; second: string };
  linkIds: { active: string; invited: string };
  issueId: string;
  alertId: string;
  changeId: string;
  ticketId: string;
  /** A pending invitation owned by this company, for the resend/revoke cross-tenant cases. */
  inviteId: string;
};

const NAMES: Record<CompanyKey, { provider: string; providerBn: string; orgBn: string; orgEn: string; short: string }> = {
  brac: { provider: 'BRAC-INT', providerBn: 'ব্র্যাক-ইন্ট', orgBn: 'ব্র্যাক সিমেন (পরীক্ষা)', orgEn: 'BRAC Semen (test)', short: 'BRAC-T' },
  aci: { provider: 'ACI-INT', providerBn: 'এসিআই-ইন্ট', orgBn: 'এসিআই সিমেন (পরীক্ষা)', orgEn: 'ACI Semen (test)', short: 'ACI-T' },
};

/** The one place a test database URL is accepted. Throws rather than falling back to the dev database. */
export function requireTestDatabaseUrl(): string {
  loadEnvironment();
  const url = process.env['TEST_DATABASE_URL']?.trim();
  if (!url) throw new Error('Semen portal tests require TEST_DATABASE_URL; DATABASE_URL is never used.');
  const parsed = new URL(url);
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] ?? '');
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase()) || !name.endsWith('_test')) {
    throw new Error('Refusing to run: TEST_DATABASE_URL must point at a local host and a database ending in _test.');
  }
  process.env['PORTAL_JWT_SECRET'] ??= 'test-only-portal-secret-0123456789abcdef';
  return url;
}

/** Opens the test database and installs it as the global Prisma client the services under test use. */
export function openPortalTestDb(): PrismaClient {
  const url = requireTestDatabaseUrl();
  const config = loadConfig();
  return createPrismaClient({ config: { ...config, database: { ...config.database, url, poolMax: 10 } } });
}

export async function resetPortalTables(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE "User" CASCADE`,
  );
}

const days = (n: number): Date => new Date(Date.now() + n * 86_400_000);

async function seedOne(prisma: PrismaClient, key: CompanyKey): Promise<SeededCompany> {
  const name = NAMES[key];
  const tag = `${key}-${Date.now().toString(36)}`;

  const provider = await prisma.semenProvider.create({
    data: { slug: `${tag}`, name: name.provider, nameBn: name.providerBn, description: 'portal test fixture' },
    select: { id: true },
  });

  const owner = await prisma.user.create({
    data: { email: `${tag}-owner@test.local`, passwordHash: 'test-hash', role: UserRole.ORG_USER, status: UserStatus.ACTIVE },
    select: { id: true },
  });

  const organization = await prisma.organization.create({
    data: {
      type: OrganizationType.SEMEN_COMPANY,
      status: OrganizationStatus.ACTIVE,
      nameBn: name.orgBn,
      nameEn: `${name.orgEn} ${tag}`,
      shortName: name.short,
      semenProviderId: provider.id,
      verifiedAt: new Date(),
      maxMembers: 5,
    },
    select: { id: true },
  });

  const member = await prisma.organizationMember.create({
    data: {
      organizationId: organization.id,
      userId: owner.id,
      orgRole: OrgMemberRole.ORG_ADMIN,
      preset: 'OWNER',
      acceptedAt: new Date(),
    },
    select: { id: true },
  });

  const technicianUser = await prisma.user.create({
    data: { email: `${tag}-tech@test.local`, passwordHash: 'test-hash', role: UserRole.AI_TECHNICIAN, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  const technician = await prisma.aiTechnicianProfile.create({
    data: {
      userId: technicianUser.id,
      displayName: `${name.short} technician`,
      status: AiTechnicianStatus.APPROVED,
      upazila: 'Savar',
      district: 'Dhaka',
    },
    select: { id: true },
  });

  const bulls = await Promise.all(
    [1, 2].map((n) =>
      prisma.semenBull.create({
        data: {
          semenProviderId: provider.id,
          code: `${name.short}-BULL-${n}`,
          name: `${name.provider} bull ${n}`,
          breedId: n === 1 ? 'FRIESIAN' : 'SAHIWAL',
          healthCertFileIds: [],
          status: SemenBullStatus.APPROVED,
          verifiedAt: new Date(),
          verifiedById: owner.id,
        },
        select: { id: true },
      }),
    ),
  );

  const batches = await Promise.all(
    [1, 2].map((n) =>
      prisma.semenBatch.create({
        data: {
          semenProviderId: provider.id,
          bullId: bulls[n - 1]?.id ?? null,
          batchNo: `${name.short}-BATCH-${n}`,
          producedOn: days(-30),
          expiresOn: days(300),
          strawsTotal: 200,
          motilityPostThaw: 70,
          status: SemenBatchStatus.APPROVED,
          origin: 'COMPANY',
          verifiedAt: new Date(),
          verifiedById: owner.id,
        },
        select: { id: true },
      }),
    ),
  );

  const firstBull = bulls[0]!.id;
  const firstBatch = batches[0]!.id;

  const activeLink = await prisma.companyTechnicianLink.create({
    data: {
      organizationId: organization.id,
      aiTechnicianId: technician.id,
      status: CompanyLinkStatus.ACTIVE,
      invitedById: owner.id,
      acceptedAt: new Date(),
      internalCode: `${name.short}-T1`,
    },
    select: { id: true },
  });

  // One live link per (organisation, technician) is enforced by a partial unique index, so the invited link
  // needs its own technician row.
  const invitedTechnicianUser = await prisma.user.create({
    data: { email: `${tag}-tech2@test.local`, passwordHash: 'test-hash', role: UserRole.AI_TECHNICIAN, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  const invitedTechnician = await prisma.aiTechnicianProfile.create({
    data: { userId: invitedTechnicianUser.id, displayName: `${name.short} technician 2`, status: AiTechnicianStatus.APPROVED },
    select: { id: true },
  });
  const invitedLink = await prisma.companyTechnicianLink.create({
    data: {
      organizationId: organization.id,
      aiTechnicianId: invitedTechnician.id,
      status: CompanyLinkStatus.INVITED,
      invitedById: owner.id,
      internalCode: `${name.short}-T2`,
    },
    select: { id: true },
  });

  const stock = await prisma.companyBatchStock.create({
    data: { organizationId: organization.id, batchId: firstBatch, balance: 100 },
    select: { id: true },
  });

  await prisma.companyStockMovement.create({
    data: {
      organizationId: organization.id,
      batchId: firstBatch,
      stockId: stock.id,
      type: 'PRODUCED',
      quantityDelta: 100,
      balanceAfter: 100,
      reason: 'fixture opening production',
      actorUserId: owner.id,
      actorRole: 'ORG_ADMIN',
      idempotencyKey: `${tag}-produced-1`,
    },
    select: { id: true },
  });

  const issue = await prisma.stockIssue.create({
    data: {
      organizationId: organization.id,
      linkId: activeLink.id,
      batchId: firstBatch,
      quantityIssued: 10,
      status: StockIssueStatus.IN_TRANSIT,
      issuedBy: owner.id,
      idempotencyKey: `${tag}-issue-1`,
    },
    select: { id: true },
  });

  const alert = await prisma.semenStockAlert.create({
    data: {
      kind: SemenStockAlertKind.COMPANY_BATCH_LOW,
      organizationId: organization.id,
      subject: `${name.provider} batch low`,
      state: SemenStockAlertState.OPEN,
      dedupeKey: `${tag}-alert-1`,
    },
    select: { id: true },
  });

  const change = await prisma.semenChangeRequest.create({
    data: {
      organizationId: organization.id,
      targetType: SemenChangeTargetType.BULL,
      targetId: firstBull,
      proposedJson: { name: `${name.provider} bull 1 renamed` },
      beforeJson: { name: `${name.provider} bull 1` },
      reviewKind: 'UPDATE',
      requestedByUserId: owner.id,
      reason: 'fixture: pedigree corrected after re-reading the certificate',
      status: SemenChangeRequestStatus.PENDING,
    },
    select: { id: true },
  });

  const ticket = await prisma.supportTicket.create({
    data: {
      organizationId: organization.id,
      requesterUserId: owner.id,
      requesterType: 'ORGANIZATION',
      category: 'OTHER',
      subject: `${name.provider} support ticket`,
      description: 'fixture ticket',
      priority: 'MEDIUM',
      status: 'OPEN',
    },
    select: { id: true },
  });

  const serviceRequest = await prisma.aiServiceRequest.create({
    data: {
      customerUserId: owner.id,
      technicianProfileId: technician.id,
      animalType: 'CATTLE',
      district: 'Dhaka',
      upazila: 'Savar',
    },
    select: { id: true },
  });

  await prisma.aiServiceRecord.create({
    data: {
      aiServiceRequestId: serviceRequest.id,
      technicianProfileId: technician.id,
      customerUserId: owner.id,
      serviceDate: days(-1),
      animalType: 'CATTLE',
      semenProviderId: provider.id,
      semenBatchId: firstBatch,
      strawCount: 2,
    },
    select: { id: true },
  });

  const invite = await prisma.organizationInvite.create({
    data: {
      organizationId: organization.id,
      email: `${tag}-invitee@test.local`,
      orgRole: OrgMemberRole.ORG_VIEWER,
      preset: 'VIEWER',
      tokenHash: `${tag}-invite-token-hash`,
      expiresAt: days(3),
      invitedById: owner.id,
      sendCount: 1,
      lastSentAt: new Date(),
    },
    select: { id: true },
  });

  return {
    key,
    organizationId: organization.id,
    semenProviderId: provider.id,
    ownerUserId: owner.id,
    ownerMemberId: member.id,
    technicianUserId: technicianUser.id,
    technicianProfileId: technician.id,
    bullIds: { first: firstBull, second: bulls[1]!.id },
    batchIds: { first: firstBatch, second: batches[1]!.id },
    linkIds: { active: activeLink.id, invited: invitedLink.id },
    issueId: issue.id,
    alertId: alert.id,
    changeId: change.id,
    ticketId: ticket.id,
    inviteId: invite.id,
  };
}

export async function seedCompanyPortal(prisma: PrismaClient): Promise<{ brac: SeededCompany; aci: SeededCompany }> {
  return { brac: await seedOne(prisma, 'brac'), aci: await seedOne(prisma, 'aci') };
}

/**
 * Turns a seeded owner into the actor shape `PortalAuthService.resolveActor` produces — permissions included,
 * because every guard reads them.
 */
export function actorFor(company: SeededCompany): PortalActor {
  return {
    userId: company.ownerUserId,
    email: 'owner@test.local',
    displayName: null,
    organization: {
      id: company.organizationId,
      type: OrganizationType.SEMEN_COMPANY,
      nameBn: 'পরীক্ষা',
      nameEn: 'Test semen company',
      vetCompanyId: null,
      catalogCompanyId: null,
      semenProviderId: company.semenProviderId,
      featureFlags: {},
      permissionCeiling: [],
      disabledModules: [],
    },
    memberId: company.ownerMemberId,
    orgRole: OrgMemberRole.ORG_ADMIN,
    permissions: effectivePermissions({
      orgType: OrganizationType.SEMEN_COMPANY,
      orgRole: OrgMemberRole.ORG_ADMIN,
      extraPermissions: [],
      deniedPermissions: [],
    }),
  };
}

export type PortalSessionOptions = {
  /** Minutes since the last OTP. Values above the step-up window make sensitive actions ask for a code. */
  stepUpAgeMinutes?: number;
  organizationId?: string;
};

/** A real session row plus a signed token, exactly what the browser would send. */
export async function portalCookie(company: SeededCompany, options: PortalSessionOptions = {}): Promise<string> {
  const ageMinutes = options.stepUpAgeMinutes ?? 0;
  const session = await createPortalSession({
    userId: company.ownerUserId,
    organizationId: options.organizationId ?? company.organizationId,
  });
  const token = await signPortalToken({
    sub: company.ownerUserId,
    email: 'owner@test.local',
    stage: 'active',
    stepUpAt: Math.floor(Date.now() / 1000) - ageMinutes * 60,
    sid: session.sid,
  });
  return `${PORTAL_SESSION_COOKIE}=${token}`;
}

export function portalRequest(
  url: string,
  init: { method?: string; cookie: string; organizationId: string; body?: unknown } = {
    cookie: '',
    organizationId: '',
  },
): Request {
  const headers = new Headers({
    cookie: init.cookie,
    'x-portal-org': init.organizationId,
    'content-type': 'application/json',
  });
  const method = init.method ?? 'GET';
  return new Request(url, {
    method,
    headers,
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: JSON.stringify(init.body ?? {}) }),
  });
}

/** Every id that belongs to the other company, for the "must never appear" assertions. */
export function foreignIds(company: SeededCompany): string[] {
  return [
    company.organizationId,
    company.semenProviderId,
    company.ownerUserId,
    company.ownerMemberId,
    company.technicianUserId,
    company.technicianProfileId,
    company.bullIds.first,
    company.bullIds.second,
    company.batchIds.first,
    company.batchIds.second,
    company.linkIds.active,
    company.linkIds.invited,
    company.issueId,
    company.alertId,
    company.changeId,
    company.ticketId,
    company.inviteId,
  ];
}
