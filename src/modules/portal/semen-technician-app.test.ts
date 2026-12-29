/**
 * The technician's side of a company delivery, driven through the service layer the partner app calls.
 *
 * Three things are proven here, all of them about the hand-off between two ledgers:
 *   - the technician ledger is credited with the **confirmed** count, not the issued count;
 *   - the shortfall of a dispute is posted back to the company shelf in the same transaction;
 *   - another technician's link or issue is a 404 — the profile is derived from `userId`, never from the request.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';
import { CompanyLinkStatus, StockIssueStatus } from '../../generated/prisma/index.js';

import {
  confirmIssue,
  respondToLink,
  technicianCompanyStock,
  technicianEndLink,
  technicianIssues,
  technicianLinks,
} from './semen-technicians.service.js';
import {
  openPortalTestDb,
  resetPortalTables,
  seedCompanyPortal,
  type SeededCompany,
} from './semen-portal.harness.js';

let prisma: PrismaClient;
let brac: SeededCompany;
let aci: SeededCompany;

const reason = 'counted two fewer straws against the delivery note';

beforeAll(async () => {
  prisma = openPortalTestDb();
  await resetPortalTables(prisma);
  ({ brac, aci } = await seedCompanyPortal(prisma));
}, 120_000);

afterAll(async () => {
  await resetPortalTables(prisma);
  await prisma.$disconnect();
}, 60_000);

const balanceOf = async (batchId: string): Promise<number> =>
  (
    await prisma.companyBatchStock.findFirst({
      where: { organizationId: brac.organizationId, batchId },
      select: { balance: true },
    })
  )?.balance ?? 0;

describe('company invitations', () => {
  it('lists the companies that have a link to this technician, with what they can see', async () => {
    const r = await technicianLinks(brac.technicianUserId);
    if (!r.ok) throw new Error(`technicianLinks failed: ${r.code}`);
    expect(r.value.pending).toBe(0);
    expect(r.value.items).toHaveLength(1);
    const link = r.value.items[0]!;
    expect(link.linkId).toBe(brac.linkIds.active);
    expect(link.status).toBe(CompanyLinkStatus.ACTIVE);
    expect(link.internalCode).toBe('BRAC-T-T1');
    expect(link.organizationNameEn).toContain('BRAC');
    expect(link.visibility.length).toBeGreaterThan(0);
    expect(link.visibility.join(' ')).toContain('semen.usage.view');
  });

  it('shows another technician nothing — the profile comes from the session, not the request', async () => {
    // ACI's own technician sees ACI's invited link, never BRAC's.
    const aisTech = await technicianLinks(aci.technicianUserId);
    if (!aisTech.ok) throw new Error(`technicianLinks failed: ${aisTech.code}`);
    expect(aisTech.value.items.map((l) => l.linkId)).toEqual([aci.linkIds.active]);
    expect(JSON.stringify(aisTech.value)).not.toContain(brac.linkIds.active);
  });

  it('refuses a link that belongs to another technician with a 404', async () => {
    const r = await respondToLink(brac.technicianUserId, aci.linkIds.invited, true);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(404);
    // The other company's invitation is still exactly where it was.
    const untouched = await prisma.companyTechnicianLink.findUnique({
      where: { id: aci.linkIds.invited },
      select: { status: true, acceptedAt: true },
    });
    expect(untouched).toMatchObject({ status: CompanyLinkStatus.INVITED, acceptedAt: null });
  });

  it('accepts an invitation, and the company appears in the list from then on', async () => {
    const invited = await prisma.companyTechnicianLink.create({
      data: {
        organizationId: aci.organizationId,
        aiTechnicianId: brac.technicianProfileId,
        status: CompanyLinkStatus.INVITED,
        invitedById: aci.ownerUserId,
        internalCode: 'ACI-T-X',
      },
      select: { id: true },
    });
    const accepted = await respondToLink(brac.technicianUserId, invited.id, true);
    if (!accepted.ok) throw new Error(`respondToLink failed: ${accepted.code}`);
    expect(accepted.value.status).toBe(CompanyLinkStatus.ACTIVE);

    const list = await technicianLinks(brac.technicianUserId);
    if (!list.ok) throw new Error(`technicianLinks failed: ${list.code}`);
    expect(list.value.items.map((l) => l.linkId)).toContain(invited.id);
    expect(list.value.pending).toBe(0);

    const again = await respondToLink(brac.technicianUserId, invited.id, true);
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.status).toBe(409);
    expect(again.code).toBe('NOT_INVITED');
  });
});

describe('delivery confirmation', () => {
  it('lists the delivery in transit and counts it as pending', async () => {
    const r = await technicianIssues(brac.technicianUserId);
    if (!r.ok) throw new Error(`technicianIssues failed: ${r.code}`);
    expect(r.value.pending).toBe(1);
    const issue = r.value.items.find((i) => i.issueId === brac.issueId);
    expect(issue).toMatchObject({ quantityIssued: 10, status: StockIssueStatus.IN_TRANSIT });
  });

  it('will not settle a delivery before the technician has a semen service to put it in', async () => {
    const r = await confirmIssue(brac.technicianUserId, brac.issueId, { quantityConfirmed: 10 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(409);
    expect(r.code).toBe('NO_SEMEN_SERVICE');
  });

  it('will not end the link while a delivery is still in transit', async () => {
    const r = await technicianEndLink(brac.technicianUserId, brac.linkIds.active, { reason });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(409);
    expect(r.code).toBe('OPEN_ISSUES');
    const link = await prisma.companyTechnicianLink.findUnique({
      where: { id: brac.linkIds.active },
      select: { status: true },
    });
    expect(link?.status).toBe(CompanyLinkStatus.ACTIVE);
  });

  it('stores the service the straws will land in', async () => {
    await prisma.aiTechnicianService.create({
      data: {
        aiTechnicianId: brac.technicianProfileId,
        title: 'Semen AI service',
        animalType: 'CATTLE',
        basePrice: 500,
        semenServiceTemplateId: (
          await prisma.semenServiceTemplate.create({
            data: {
              internalName: 'BRAC-T template',
              animalType: 'CATTLE',
              semenProviderId: brac.semenProviderId,
              semenProductKind: 'NORMAL',
              defaultBasePrice: 500,
            },
            select: { id: true },
          })
        ).id,
      },
    });
    const count = await prisma.aiTechnicianService.count({ where: { aiTechnicianId: brac.technicianProfileId } });
    expect(count).toBe(1);
  });

  it('demands a reason for a disputed count', async () => {
    const r = await confirmIssue(brac.technicianUserId, brac.issueId, { quantityConfirmed: 8 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(422);
    expect(r.code).toBe('REASON_REQUIRED');
  });

  it('refuses a count larger than the delivery', async () => {
    const r = await confirmIssue(brac.technicianUserId, brac.issueId, { quantityConfirmed: 11 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(422);
    expect(r.code).toBe('OVER_CONFIRM');
  });

  it('treats another company’s delivery as missing', async () => {
    const r = await confirmIssue(brac.technicianUserId, aci.issueId, { quantityConfirmed: 10 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(404);
  });

  it('credits the confirmed count, returns the shortfall to the company, and settles once', async () => {
    const before = await balanceOf(brac.batchIds.first);
    const r = await confirmIssue(brac.technicianUserId, brac.issueId, {
      quantityConfirmed: 8,
      disputeReason: reason,
    });
    if (!r.ok) throw new Error(`confirmIssue failed: ${r.code}: ${r.message}`);
    expect(r.value).toMatchObject({ status: StockIssueStatus.DISPUTED, quantityConfirmed: 8 });

    const inventory = await prisma.technicianSemenInventory.findFirst({
      where: { semenBatchId: brac.batchIds.first },
      select: { currentQuantity: true, usedQuantity: true },
    });
    expect(inventory).toMatchObject({ currentQuantity: 8, usedQuantity: 0 });

    // Two straws never arrived, so two straws go back on the company shelf.
    expect(await balanceOf(brac.batchIds.first)).toBe(before + 2);

    const technicianLedger = await prisma.semenStockMovement.findMany({
      where: { referenceType: 'STOCK_ISSUE', referenceId: brac.issueId },
      select: { type: true, quantityDelta: true },
    });
    expect(technicianLedger).toEqual([{ type: 'RECEIVED', quantityDelta: 8 }]);

    const companyLedger = await prisma.companyStockMovement.findMany({
      where: { referenceType: 'STOCK_ISSUE', referenceId: brac.issueId },
      select: { type: true, quantityDelta: true },
    });
    expect(companyLedger).toEqual([{ type: 'RECEIVED_BACK', quantityDelta: 2 }]);

    const again = await confirmIssue(brac.technicianUserId, brac.issueId, { quantityConfirmed: 8, disputeReason: reason });
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.status).toBe(409);
    expect(again.code).toBe('ALREADY_SETTLED');
    // Nothing double-posted.
    expect(await balanceOf(brac.batchIds.first)).toBe(before + 2);
  });

  it('no longer counts the settled delivery as pending', async () => {
    const r = await technicianIssues(brac.technicianUserId);
    if (!r.ok) throw new Error(`technicianIssues failed: ${r.code}`);
    expect(r.value.pending).toBe(0);
    expect(r.value.items.find((i) => i.issueId === brac.issueId)?.status).toBe(StockIssueStatus.DISPUTED);
  });
});

describe('the technician’s own shelf', () => {
  it('shows each lot with the company that issued it', async () => {
    const r = await technicianCompanyStock(brac.technicianUserId);
    if (!r.ok) throw new Error(`technicianCompanyStock failed: ${r.code}`);
    expect(r.value.totalOnHand).toBe(8);
    const lot = r.value.items.find((i) => i.batchNo === 'BRAC-T-BATCH-1');
    expect(lot).toMatchObject({
      onHand: 8,
      reserved: 0,
      used: 0,
      bullCode: 'BRAC-T-BULL-1',
    });
    expect(lot?.companyNameEn).toContain('BRAC');
  });

  it('shows another technician nothing of this shelf', async () => {
    const r = await technicianCompanyStock(aci.technicianUserId);
    if (!r.ok) throw new Error(`technicianCompanyStock failed: ${r.code}`);
    expect(r.value.items).toHaveLength(0);
    expect(r.value.totalOnHand).toBe(0);
  });
});

describe('ending a link from the technician side', () => {
  it('ends an active link with a reason once the deliveries are settled', async () => {
    const r = await technicianEndLink(brac.technicianUserId, brac.linkIds.active, { reason });
    if (!r.ok) throw new Error(`technicianEndLink failed: ${r.code}: ${r.message}`);
    expect(r.value.linkId).toBe(brac.linkIds.active);

    const link = await prisma.companyTechnicianLink.findUnique({
      where: { id: brac.linkIds.active },
      select: { status: true, endedAt: true, endReason: true, endedBy: true },
    });
    expect(link).toMatchObject({ status: CompanyLinkStatus.ENDED, endReason: reason, endedBy: brac.technicianUserId });
    expect(link?.endedAt).not.toBeNull();
  });

  it('is idempotent — ending an ended link is not an error', async () => {
    const r = await technicianEndLink(brac.technicianUserId, brac.linkIds.active, { reason });
    if (!r.ok) throw new Error(`technicianEndLink failed: ${r.code}`);
    expect(r.value.linkId).toBe(brac.linkIds.active);
  });

  it('requires a real reason', async () => {
    const r = await technicianEndLink(brac.technicianUserId, brac.linkIds.active, { reason: 'short' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(422);
  });

  it('will not end another technician’s link', async () => {
    const r = await technicianEndLink(brac.technicianUserId, aci.linkIds.active, { reason });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(404);
    const link = await prisma.companyTechnicianLink.findUnique({
      where: { id: aci.linkIds.active },
      select: { status: true },
    });
    expect(link?.status).toBe(CompanyLinkStatus.ACTIVE);
  });
});
