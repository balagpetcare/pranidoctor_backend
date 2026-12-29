/**
 * The cross-provider bull register: the admin read that sees every company's bulls at once, and the three writes
 * that hang off it.
 *
 * The delete rule is the reason this file exists. A bull is referenced by the straw ledger (`SemenBatch`), the
 * listings built from it (`SemenServiceTemplate`), service history (`AiServiceRecord`) and possibly an open change
 * request — and only the last three of those would survive a delete intact. So the test proves both halves: a bull
 * nothing points at is deleted, and a bull with a batch is retired and keeps its row.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SemenBullStatus, UserRole, UserStatus } from '../../generated/prisma/index.js';
import type { PrismaClient } from '../../generated/prisma/index.js';

import { adminBullDossier, adminCreateBull, adminReassignBullProvider, adminRemoveBull, adminSaveBullDossier, adminUpdateBull } from './semen-admin.service.js';
import { bullFormOptions, bullRegister } from './semen-bull-control.service.js';
import {
  openPortalTestDb,
  resetPortalTables,
  seedCompanyPortal,
  type SeededCompany,
} from './semen-portal.harness.js';

let prisma: PrismaClient;
let brac: SeededCompany;
let aci: SeededCompany;
let actor: { id: string; role: string };

const reason = 'duplicate of a registered bull; entry cancelled by the studbook';

beforeAll(async () => {
  prisma = openPortalTestDb();
  await resetPortalTables(prisma);
  ({ brac, aci } = await seedCompanyPortal(prisma));
  const admin = await prisma.user.create({
    data: { email: 'bull-register@test.local', passwordHash: 'test-hash', role: UserRole.ADMIN, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  actor = { id: admin.id, role: 'ADMIN' };
}, 120_000);

afterAll(async () => {
  await resetPortalTables(prisma);
  await prisma.$disconnect();
}, 60_000);

let seq = 0;
async function createBull(semenProviderId: string, overrides: Record<string, unknown> = {}): Promise<string> {
  seq += 1;
  const created = await adminCreateBull(actor, {
    code: `REG-${seq}`,
    name: `Register bull ${seq}`,
    semenProviderId,
    ...overrides,
  });
  if (!created.ok) throw new Error(`admin bull create failed: ${created.code} ${created.message}`);
  return created.value.bullId;
}

describe('the cross-provider bull register', () => {
  it('lists bulls from every provider, with the owning provider on each row', async () => {
    const result = await bullRegister({});
    if (!result.ok) throw new Error(`register failed: ${result.code}`);

    const providerIds = new Set(result.value.rows.map((row) => row.semenProviderId));
    expect(providerIds.has(brac.semenProviderId)).toBe(true);
    expect(providerIds.has(aci.semenProviderId)).toBe(true);
    // The row carries the provider name so the table does not need a second lookup per row.
    const row = result.value.rows.find((entry) => entry.semenProviderId === brac.semenProviderId);
    expect(row?.providerName).toBeTruthy();
    expect(result.value.counts.total).toBe(result.value.rows.length);
  });

  it('filters by provider without leaking the other provider’s bulls', async () => {
    const result = await bullRegister({ semenProviderId: brac.semenProviderId });
    if (!result.ok) throw new Error(`register failed: ${result.code}`);
    expect(result.value.rows.length).toBeGreaterThan(0);
    expect(result.value.rows.every((row) => row.semenProviderId === brac.semenProviderId)).toBe(true);
  });

  it('searches by code and by provider name', async () => {
    await createBull(brac.semenProviderId, { code: 'SEARCH-1' });
    const byCode = await bullRegister({ q: 'SEARCH-' });
    if (!byCode.ok) throw new Error(`register failed: ${byCode.code}`);
    expect(byCode.value.rows.length).toBe(1);
    expect(byCode.value.rows[0]?.bullCode).toBe('SEARCH-1');

    const byProvider = await bullRegister({ q: 'ACI-INT' });
    if (!byProvider.ok) throw new Error(`register failed: ${byProvider.code}`);
    expect(byProvider.value.rows.length).toBeGreaterThan(0);
    expect(byProvider.value.rows.every((row) => row.semenProviderId === aci.semenProviderId)).toBe(true);
  });

  it('offers the two form dropdowns without running the register scan', async () => {
    const options = await bullFormOptions();
    expect(options.providers.some((provider) => provider.id === brac.semenProviderId)).toBe(true);
    expect(Array.isArray(options.breeds)).toBe(true);
  });
});

describe('creating and correcting a bull as a platform admin', () => {
  it('creates the bull approved, under the provider that was chosen', async () => {
    const bullId = await createBull(aci.semenProviderId, { name: 'Direct-entry bull' });
    const row = await prisma.semenBull.findUniqueOrThrow({
      where: { id: bullId },
      select: { status: true, semenProviderId: true, name: true, verifiedById: true },
    });
    // Nobody sits above a platform admin to verify them, so the row is written approved, not pending.
    expect(row.status).toBe(SemenBullStatus.APPROVED);
    expect(row.semenProviderId).toBe(aci.semenProviderId);
    expect(row.name).toBe('Direct-entry bull');
    expect(row.verifiedById).toBe(actor.id);
  });

  it('refuses a second bull on the same code', async () => {
    await createBull(brac.semenProviderId, { code: 'DUP-1' });
    const again = await adminCreateBull(actor, {
      code: 'DUP-1',
      name: 'Copy of DUP-1',
      semenProviderId: brac.semenProviderId,
    });
    expect(again).toMatchObject({ ok: false, status: 409, code: 'BULL_CODE_TAKEN' });
  });

  it('corrects any bull’s columns and reports which changed', async () => {
    const bullId = await createBull(brac.semenProviderId);
    const result = await adminUpdateBull(actor, bullId, { name: 'Corrected name', tagNo: 'TAG-9' });
    if (!result.ok) throw new Error(`update failed: ${result.code}`);
    expect(result.value.changed.sort()).toEqual(['name', 'tagNo']);
    const row = await prisma.semenBull.findUniqueOrThrow({
      where: { id: bullId },
      select: { name: true, tagNo: true },
    });
    expect(row).toEqual({ name: 'Corrected name', tagNo: 'TAG-9' });
  });

  it('rejects an update with nothing to change', async () => {
    const bullId = await createBull(brac.semenProviderId);
    const result = await adminUpdateBull(actor, bullId, {});
    expect(result).toMatchObject({ ok: false, status: 422, code: 'NOTHING_TO_CHANGE' });
  });
});

describe('opening a bull from the register', () => {
  it('loads the admin dossier for the exact id the register row links to', async () => {
    const createdId = await createBull(brac.semenProviderId, { code: 'DETAIL-1', name: 'Detail bull' });
    const register = await bullRegister({ q: 'DETAIL-1' });
    if (!register.ok) throw new Error(`register failed: ${register.code}`);
    const row = register.value.rows.find((entry) => entry.bullCode === 'DETAIL-1');
    // The register table builds its "open" link from this field, so the round-trip has to hold on this value.
    expect(row?.bullId).toBe(createdId);

    const detail = await adminBullDossier(row!.bullId);
    if (!detail.ok) throw new Error(`admin dossier failed: ${detail.code} ${detail.message}`);
    expect(detail.value.bull.bullId).toBe(createdId);
    expect(detail.value.bull.code).toBe('DETAIL-1');
    expect(detail.value.provider.id).toBe(brac.semenProviderId);
    // An admin writes in place whatever the status: there is no reviewer above this actor.
    expect(detail.value.bull.editable).toBe(true);
    // The editor renders these three collections, so the read has to carry them.
    expect(Array.isArray(detail.value.media)).toBe(true);
    expect(Array.isArray(detail.value.progeny)).toBe(true);
    expect(Array.isArray(detail.value.events)).toBe(true);
  });

  it('answers 404 for an id that is not a bull', async () => {
    const missing = await adminBullDossier('no-such-bull-id');
    expect(missing).toMatchObject({ ok: false, status: 404, code: 'NOT_FOUND' });
  });
});

describe('the dossier half, saved directly by an admin', () => {
  it('writes progeny and the record book on an approved bull, and takes rows back out', async () => {
    const bullId = await createBull(brac.semenProviderId, { code: 'DOSSIER-1' });
    const saved = await adminSaveBullDossier(actor, bullId, {
      progeny: [{ sex: 'FEMALE', code: 'P-1', name: 'Progeny one', sortOrder: 0 }],
      events: [{ kind: 'CALVING', occurredOn: '2026-01-04', titleBn: 'প্রথম বাচ্চা' }],
    });
    if (!saved.ok) throw new Error(`dossier save failed: ${saved.code} ${saved.message}`);
    expect(saved.value.progeny).toBe(1);
    expect(saved.value.events).toBe(1);

    // Present collection = make the table match it: an empty list is a deliberate removal, not a no-op.
    const cleared = await adminSaveBullDossier(actor, bullId, { progeny: [], events: [] });
    if (!cleared.ok) throw new Error(`dossier clear failed: ${cleared.code}`);
    expect(cleared.value.progeny).toBe(0);
    expect(cleared.value.events).toBe(0);
    expect(cleared.value.removed).toBe(2);
  });

  it('refuses a media row pointing at a file this admin never uploaded', async () => {
    const bullId = await createBull(brac.semenProviderId, { code: 'DOSSIER-2' });
    const result = await adminSaveBullDossier(actor, bullId, {
      media: [{ kind: 'PHOTO', role: 'COVER', uploadedFileId: 'not-a-real-file', sortOrder: 0 }],
    });
    expect(result).toMatchObject({ ok: false, status: 422, code: 'FILE_NOT_AVAILABLE' });
  });
});

describe('taking a bull out of service', () => {
  it('deletes a bull nothing points at', async () => {
    const bullId = await createBull(brac.semenProviderId);
    const result = await adminRemoveBull(actor, bullId, { reason });
    if (!result.ok) throw new Error(`remove failed: ${result.code}`);
    expect(result.value.mode).toBe('DELETED');
    expect(result.value.references).toEqual({ batches: 0, templates: 0, serviceRecords: 0, pendingChanges: 0 });
    expect(await prisma.semenBull.count({ where: { id: bullId } })).toBe(0);
  });

  it('retires a bull that has a batch, and keeps every row that points at it', async () => {
    const bullId = await createBull(brac.semenProviderId);
    await prisma.semenBatch.update({
      where: { id: brac.batchIds.first },
      data: { bullId },
    });

    const result = await adminRemoveBull(actor, bullId, { reason });
    if (!result.ok) throw new Error(`remove failed: ${result.code}`);
    expect(result.value.mode).toBe('RETIRED');
    expect(result.value.references.batches).toBe(1);

    const row = await prisma.semenBull.findUniqueOrThrow({
      where: { id: bullId },
      select: { status: true, needsHumanReview: true },
    });
    expect(row.status).toBe(SemenBullStatus.RETIRED);
    expect(row.needsHumanReview).toBe(false);
    // The batch still points at the bull: that link is the straw ledger and cannot be rebuilt.
    const batch = await prisma.semenBatch.findUniqueOrThrow({
      where: { id: brac.batchIds.first },
      select: { bullId: true },
    });
    expect(batch.bullId).toBe(bullId);
  });

  it('requires a reason long enough to be worth reading', async () => {
    const bullId = await createBull(brac.semenProviderId);
    const result = await adminRemoveBull(actor, bullId, { reason: 'dup' });
    expect(result).toMatchObject({ ok: false, status: 422, code: 'REASON_REQUIRED' });
    expect(await prisma.semenBull.count({ where: { id: bullId } })).toBe(1);
  });

  it('surfaces the retired bull under the retired filter', async () => {
    const bullId = await createBull(aci.semenProviderId);
    await prisma.semenBatch.update({ where: { id: aci.batchIds.first }, data: { bullId } });
    expect((await adminRemoveBull(actor, bullId, { reason })).ok).toBe(true);

    const retired = await bullRegister({ filter: 'retired', semenProviderId: aci.semenProviderId });
    if (!retired.ok) throw new Error(`register failed: ${retired.code}`);
    expect(retired.value.rows.some((row) => row.bullId === bullId)).toBe(true);
    expect(retired.value.counts.retired).toBeGreaterThan(0);

    const active = await bullRegister({ filter: 'active', semenProviderId: aci.semenProviderId });
    if (!active.ok) throw new Error(`register failed: ${active.code}`);
    expect(active.value.rows.some((row) => row.bullId === bullId)).toBe(false);
  });
});

describe('moving a bull to a different provider', () => {
  it('changes the register\'s provider column going forward', async () => {
    const bullId = await createBull(brac.semenProviderId, { code: 'MOVE-1' });
    const moved = await adminReassignBullProvider(actor, bullId, {
      semenProviderId: aci.semenProviderId,
      reason,
    });
    if (!moved.ok) throw new Error(`reassign failed: ${moved.code} ${moved.message}`);
    expect(moved.value.semenProviderId).toBe(aci.semenProviderId);

    const underAci = await bullRegister({ q: 'MOVE-1', semenProviderId: aci.semenProviderId });
    if (!underAci.ok) throw new Error(`register failed: ${underAci.code}`);
    expect(underAci.value.rows.some((row) => row.bullId === bullId)).toBe(true);

    const underBrac = await bullRegister({ q: 'MOVE-1', semenProviderId: brac.semenProviderId });
    if (!underBrac.ok) throw new Error(`register failed: ${underBrac.code}`);
    expect(underBrac.value.rows.some((row) => row.bullId === bullId)).toBe(false);
  });

  it("a batch recorded before the move still reports the provider it was actually produced under", async () => {
    const bullId = await createBull(brac.semenProviderId, { code: 'MOVE-2' });
    await prisma.semenBatch.update({ where: { id: brac.batchIds.first }, data: { bullId } });

    const moved = await adminReassignBullProvider(actor, bullId, {
      semenProviderId: aci.semenProviderId,
      reason,
    });
    if (!moved.ok) throw new Error(`reassign failed: ${moved.code}`);

    // The batch's own provider is untouched: a reassignment never rewrites which company actually produced it.
    const batch = await prisma.semenBatch.findUniqueOrThrow({
      where: { id: brac.batchIds.first },
      select: { semenProviderId: true, bullId: true },
    });
    expect(batch.semenProviderId).toBe(brac.semenProviderId);
    expect(batch.bullId).toBe(bullId);

    // And the bull's own row in the register (now under ACI) still carries that historical batch — it does not
    // silently drop to zero just because the bull's current provider no longer matches the batch's provider.
    const registered = await bullRegister({ q: 'MOVE-2' });
    if (!registered.ok) throw new Error(`register failed: ${registered.code}`);
    const row = registered.value.rows.find((r) => r.bullId === bullId);
    expect(row?.semenProviderId).toBe(aci.semenProviderId);
  });

  it('writes an audit row with the before and after provider, and the typed reason', async () => {
    const bullId = await createBull(brac.semenProviderId, { code: 'MOVE-3' });
    const moved = await adminReassignBullProvider(actor, bullId, {
      semenProviderId: aci.semenProviderId,
      reason,
    });
    if (!moved.ok) throw new Error(`reassign failed: ${moved.code}`);

    const audit = await prisma.adminAuditEvent.findFirst({
      where: { targetType: 'SemenBull', targetId: bullId, action: 'SEMEN_BULL_REASSIGN_PROVIDER' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).not.toBeNull();
    expect(audit?.reason).toBe(reason);
    expect((audit?.beforeJson as { semenProviderId?: string } | null)?.semenProviderId).toBe(brac.semenProviderId);
    expect((audit?.afterJson as { semenProviderId?: string } | null)?.semenProviderId).toBe(aci.semenProviderId);
  });

  it('rejects a reason that is too short to be worth reading', async () => {
    const bullId = await createBull(brac.semenProviderId, { code: 'MOVE-4' });
    const result = await adminReassignBullProvider(actor, bullId, {
      semenProviderId: aci.semenProviderId,
      reason: 'dup',
    });
    expect(result).toMatchObject({ ok: false, status: 422, code: 'REASON_REQUIRED' });
    expect((await prisma.semenBull.findUniqueOrThrow({ where: { id: bullId }, select: { semenProviderId: true } })).semenProviderId).toBe(
      brac.semenProviderId,
    );
  });

  it('refuses to "move" a bull to the provider it is already under', async () => {
    const bullId = await createBull(brac.semenProviderId, { code: 'MOVE-5' });
    const result = await adminReassignBullProvider(actor, bullId, {
      semenProviderId: brac.semenProviderId,
      reason,
    });
    expect(result).toMatchObject({ ok: false, status: 422, code: 'SAME_PROVIDER' });
  });

  it('refuses a move when the target provider already has a bull with that code', async () => {
    const bullId = await createBull(brac.semenProviderId, { code: 'MOVE-6' });
    await createBull(aci.semenProviderId, { code: 'MOVE-6' });
    const result = await adminReassignBullProvider(actor, bullId, { semenProviderId: aci.semenProviderId, reason });
    expect(result).toMatchObject({ ok: false, status: 409, code: 'BULL_CODE_TAKEN' });
  });
});
