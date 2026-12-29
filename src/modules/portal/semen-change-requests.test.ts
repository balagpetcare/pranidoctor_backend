/**
 * Bull and batch edits: the company proposes, the admin decides, and nothing lands in between.
 *
 * The interesting case is the stored proposal. A `SemenChangeRequest` row can sit for weeks, so at approval time
 * its JSON is treated as untrusted input and re-validated — test 7 proves a tampered row is refused rather than
 * written. Test 9 proves two admins clicking at once cannot both apply it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SemenBullStatus, UserRole, UserStatus } from '../../generated/prisma/index.js';
import type { PrismaClient } from '../../generated/prisma/index.js';

import { correctPendingBull, proposeBullUpdate } from './semen-bulls.service.js';
import { createCompanyBull, listChangeQueue, listMyChanges, reviewChange } from './semen-changes.service.js';
import { scopedSemen, type SemenScope } from './semen-scope.js';
import {
  actorFor,
  openPortalTestDb,
  resetPortalTables,
  seedCompanyPortal,
  type SeededCompany,
} from './semen-portal.harness.js';

let prisma: PrismaClient;
let company: SeededCompany;
let other: SeededCompany;
let scope: SemenScope;
let admin: { id: string; role: string };

const reason = 'certificate re-read; the registered name was mistyped';

beforeAll(async () => {
  prisma = openPortalTestDb();
  await resetPortalTables(prisma);
  ({ brac: company, aci: other } = await seedCompanyPortal(prisma));
  const resolved = scopedSemen(actorFor(company));
  if (!resolved.ok) throw new Error(`could not scope the fixture company: ${resolved.code}`);
  scope = resolved.scope;
  const reviewer = await prisma.user.create({
    data: { email: 'reviewer@test.local', passwordHash: 'test-hash', role: UserRole.ADMIN, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  admin = { id: reviewer.id, role: 'ADMIN' };
}, 120_000);

afterAll(async () => {
  await resetPortalTables(prisma);
  await prisma.$disconnect();
}, 60_000);

let seq = 0;
async function pendingBull(): Promise<string> {
  seq += 1;
  const created = await createCompanyBull(scope, { code: `CR-${seq}`, name: `Change request bull ${seq}` });
  if (!created.ok) throw new Error(`bull create failed: ${created.code}`);
  return created.value.bullId;
}

async function approvedBull(): Promise<string> {
  const bullId = await pendingBull();
  await prisma.semenBull.update({ where: { id: bullId }, data: { status: SemenBullStatus.APPROVED } });
  return bullId;
}

const bullRow = (bullId: string) =>
  prisma.semenBull.findUniqueOrThrow({ where: { id: bullId }, select: { name: true, status: true, sireId: true } });

describe('semen change requests', () => {
  it('creates a company bull as pending verification, scoped to its own provider', async () => {
    const bullId = await pendingBull();
    const row = await prisma.semenBull.findUniqueOrThrow({
      where: { id: bullId },
      select: { status: true, semenProviderId: true, needsHumanReview: true },
    });
    expect(row.status).toBe(SemenBullStatus.PENDING_VERIFICATION);
    expect(row.semenProviderId).toBe(company.semenProviderId);
  });

  it('corrects a pending bull in place, with no change request', async () => {
    const bullId = await pendingBull();
    const before = await prisma.semenChangeRequest.count({ where: { targetId: bullId } });
    const result = await correctPendingBull(scope, bullId, { name: 'Corrected while pending' });
    expect(result.ok).toBe(true);
    expect((await bullRow(bullId)).name).toBe('Corrected while pending');
    expect(await prisma.semenChangeRequest.count({ where: { targetId: bullId } })).toBe(before);
  });

  it('refuses an in-place correction once the bull is approved', async () => {
    const bullId = await approvedBull();
    const result = await correctPendingBull(scope, bullId, { name: 'Sneaky rename' });
    expect(result).toMatchObject({ ok: false, status: 409, code: 'REVIEW_REQUIRED' });
    expect((await bullRow(bullId)).name).not.toBe('Sneaky rename');
  });

  it('stores an approved-bull edit as a pending change with a before snapshot', async () => {
    const bullId = await approvedBull();
    const nameBefore = (await bullRow(bullId)).name;
    const result = await proposeBullUpdate(scope, bullId, { name: 'Proposed rename', reason });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const change = await prisma.semenChangeRequest.findUniqueOrThrow({ where: { id: result.value.changeId } });
    expect(change.status).toBe('PENDING');
    expect(change.reviewKind).toBe('UPDATE');
    expect(change.reason).toBe(reason);
    expect(change.requestedByUserId).toBe(company.ownerUserId);
    expect(change.organizationId).toBe(company.organizationId);
    // The reviewer sees a real old/new pair, not an empty diff.
    expect(change.beforeJson).toMatchObject({ name: nameBefore });
    expect(change.proposedJson).toMatchObject({ name: 'Proposed rename' });
    // Nothing has changed on the real row yet.
    expect((await bullRow(bullId)).name).toBe(nameBefore);
  });

  it('refuses a second proposal while one is already waiting', async () => {
    const bullId = await approvedBull();
    expect((await proposeBullUpdate(scope, bullId, { name: 'First proposal', reason })).ok).toBe(true);
    const second = await proposeBullUpdate(scope, bullId, { name: 'Second proposal', reason: `${reason} again` });
    expect(second).toMatchObject({ ok: false, status: 409, code: 'REQUEST_PENDING' });
  });

  it('applies the proposal when the admin approves it', async () => {
    const bullId = await approvedBull();
    const proposed = await proposeBullUpdate(scope, bullId, { name: 'Admin approved name', sireId: 'SIRE-NEW', reason });
    if (!proposed.ok) throw new Error('proposal failed');

    const reviewed = await reviewChange(admin, proposed.value.changeId, { decision: 'APPROVE', note: 'looks right' });
    expect(reviewed).toMatchObject({ ok: true, value: { status: 'APPROVED' } });

    const row = await bullRow(bullId);
    expect(row.name).toBe('Admin approved name');
    expect(row.sireId).toBe('SIRE-NEW');

    const change = await prisma.semenChangeRequest.findUniqueOrThrow({ where: { id: proposed.value.changeId } });
    expect(change.status).toBe('APPROVED');
    expect(change.reviewedById).toBe(admin.id);
    expect(change.reviewNote).toBe('looks right');
    expect(change.reviewedAt).not.toBeNull();
  });

  it('refuses to apply a stored proposal that no longer validates', async () => {
    const bullId = await approvedBull();
    const tampered = await prisma.semenChangeRequest.create({
      data: {
        organizationId: company.organizationId,
        targetType: 'BULL',
        targetId: bullId,
        // `name` must be a string; a row written by a bad client, or edited in the database, must never land.
        proposedJson: { name: 42 },
        beforeJson: { name: 'before' },
        reviewKind: 'UPDATE',
        requestedByUserId: company.ownerUserId,
        reason,
      },
      select: { id: true },
    });

    const reviewed = await reviewChange(admin, tampered.id, { decision: 'APPROVE' });
    expect(reviewed).toMatchObject({ ok: false, status: 422, code: 'INVALID_PROPOSAL' });
    expect((await bullRow(bullId)).name).not.toBe('42');
    const row = await prisma.semenChangeRequest.findUniqueOrThrow({ where: { id: tampered.id } });
    expect(row.status).toBe('PENDING');
  });

  it('requires a reason to reject and leaves the record untouched', async () => {
    const bullId = await approvedBull();
    const proposed = await proposeBullUpdate(scope, bullId, { name: 'Should not land', reason });
    if (!proposed.ok) throw new Error('proposal failed');

    expect(await reviewChange(admin, proposed.value.changeId, { decision: 'REJECT' })).toMatchObject({
      ok: false,
      status: 422,
      code: 'REASON_REQUIRED',
    });
    const rejected = await reviewChange(admin, proposed.value.changeId, {
      decision: 'REJECT',
      note: 'certificate does not match',
    });
    expect(rejected).toMatchObject({ ok: true, value: { status: 'REJECTED' } });
    expect((await bullRow(bullId)).name).not.toBe('Should not land');
  });

  it('refuses a review kind the code does not understand', async () => {
    // `CERTIFICATE` is only for certificate-only edits; the queue branches on it, so the database refuses
    // anything outside the two kinds the code understands.
    const bullId = await approvedBull();
    await expect(
      prisma.semenChangeRequest.create({
        data: {
          organizationId: company.organizationId,
          targetType: 'BULL',
          targetId: bullId,
          proposedJson: { name: 'x' },
          reviewKind: 'CREATE',
          reason,
        },
        select: { id: true },
      }),
    ).rejects.toThrow(/reviewKind_chk/);
  });

  it('lets exactly one of two simultaneous approvals win', async () => {    const bullId = await approvedBull();
    const proposed = await proposeBullUpdate(scope, bullId, { name: 'Race winner check', reason });
    if (!proposed.ok) throw new Error('proposal failed');

    const results = await Promise.all([
      reviewChange(admin, proposed.value.changeId, { decision: 'APPROVE', note: 'first' }),
      reviewChange(admin, proposed.value.changeId, { decision: 'APPROVE', note: 'second' }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const loser = results.find((r) => !r.ok);
    expect(loser).toMatchObject({ status: 409, code: 'ALREADY_REVIEWED' });
    expect((await bullRow(bullId)).name).toBe('Race winner check');
  });

  it('treats another company bull as a typo, not as a permission error', async () => {
    const result = await proposeBullUpdate(scope, other.bullIds.first, { name: 'Cross tenant rename', reason });
    expect(result).toMatchObject({ ok: false, status: 404, code: 'NOT_FOUND' });
  });

  it('lists the company own requests and the admin queue separately', async () => {
    const mine = await listMyChanges(scope);
    expect(mine.ok).toBe(true);
    if (!mine.ok) return;
    expect(mine.value.items.length).toBeGreaterThan(0);
    expect(mine.value.items.every((i) => i.targetType === 'BULL' || i.targetType === 'BATCH')).toBe(true);

    const queue = await listChangeQueue({ organizationId: company.organizationId });
    expect(queue.ok).toBe(true);
    if (!queue.ok) return;
    expect(queue.value.items.every((i) => i.organizationId === company.organizationId)).toBe(true);
  });
});
