import { describe, expect, it } from 'vitest';

import {
  LOCK_MAX_HOURS,
  SLA_FIRST_RESPONSE_MINUTES,
  canSuspend,
  canWriteOnTicket,
  checkAccountTarget,
  checkLockHours,
  checkReason,
  checkStatusChange,
  checkUnlock,
  slaDueAt,
} from './support-policy.js';

const T0 = new Date('2026-12-15T10:00:00Z');

describe('support policy', () => {
  it('SLA: urgent 1h, high 4h, medium 1 day, low 3 days', () => {
    expect(SLA_FIRST_RESPONSE_MINUTES.URGENT).toBe(60);
    expect(slaDueAt('URGENT', T0).toISOString()).toBe('2026-12-15T11:00:00.000Z');
    expect(slaDueAt('HIGH', T0).toISOString()).toBe('2026-12-15T14:00:00.000Z');
    expect(slaDueAt('MEDIUM', T0).toISOString()).toBe('2026-12-16T10:00:00.000Z');
    expect(slaDueAt('LOW', T0).toISOString()).toBe('2026-12-18T10:00:00.000Z');
  });

  it('a reason is required, trimmed, 10..500 characters', () => {
    expect(checkReason('').ok).toBe(false);
    expect(checkReason('   short ').ok).toBe(false);
    expect(checkReason(undefined).ok).toBe(false);
    expect(checkReason('x'.repeat(501)).ok).toBe(false);
    const r = checkReason('  user reported a stolen phone  ');
    expect(r.ok).toBe(true);
    expect(r.ok ? r.value : null).toBe('user reported a stolen phone');
  });

  it('lock duration is a whole number of hours between 1 and 72', () => {
    expect(checkLockHours(1).ok).toBe(true);
    expect(checkLockHours(72).ok).toBe(true);
    const h = checkLockHours('24');
    expect(h.ok ? h.value : null).toBe(24);
    expect(checkLockHours(0).ok).toBe(false);
    expect(checkLockHours(LOCK_MAX_HOURS + 1).ok).toBe(false);
    expect(checkLockHours(1.5).ok).toBe(false);
    expect(checkLockHours('abc').ok).toBe(false);
    expect(checkLockHours(null).ok).toBe(false);
  });

  it('status workflow: allowed and refused moves', () => {
    expect(checkStatusChange('OPEN', 'IN_PROGRESS', 'SUPPORT', false, null).ok).toBe(true);
    expect(checkStatusChange('IN_PROGRESS', 'WAITING_CUSTOMER', 'SUPPORT', false, null).ok).toBe(true);
    expect(checkStatusChange('WAITING_CUSTOMER', 'IN_PROGRESS', 'SUPPORT', false, null).ok).toBe(true);
    expect(checkStatusChange('OPEN', 'OPEN', 'SUPPORT', false, null).ok).toBe(false);
    expect(checkStatusChange('RESOLVED', 'OPEN', 'SUPPORT', false, null).ok).toBe(false);
  });

  it('resolving or closing needs a written resolution', () => {
    expect(checkStatusChange('IN_PROGRESS', 'RESOLVED', 'SUPPORT', false, '').ok).toBe(false);
    expect(checkStatusChange('IN_PROGRESS', 'RESOLVED', 'SUPPORT', false, '  ok ').ok).toBe(false);
    expect(checkStatusChange('IN_PROGRESS', 'RESOLVED', 'SUPPORT', false, 'Password reset done').ok).toBe(true);
    expect(checkStatusChange('RESOLVED', 'CLOSED', 'SUPPORT', false, 'Confirmed by user').ok).toBe(true);
  });

  it('an escalated ticket can only be resolved or closed by an admin', () => {
    const noSupport = checkStatusChange('IN_PROGRESS', 'RESOLVED', 'SUPPORT', true, 'Fixed it for the user');
    expect(noSupport.ok).toBe(false);
    expect((noSupport as { code: string }).code).toBe('ESCALATED_TICKET');
    expect(checkStatusChange('IN_PROGRESS', 'RESOLVED', 'ADMIN', true, 'Fixed it for the user').ok).toBe(true);
    // support may still keep working it
    expect(checkStatusChange('OPEN', 'IN_PROGRESS', 'SUPPORT', true, null).ok).toBe(true);
  });

  it('a closed ticket is re-opened by an admin only, and only to OPEN or IN_PROGRESS', () => {
    expect(checkStatusChange('CLOSED', 'OPEN', 'SUPPORT', false, null).ok).toBe(false);
    expect(checkStatusChange('CLOSED', 'OPEN', 'ADMIN', false, null).ok).toBe(true);
    expect(checkStatusChange('CLOSED', 'RESOLVED', 'ADMIN', false, 'whatever text').ok).toBe(false);
    expect(canWriteOnTicket('CLOSED').ok).toBe(false);
    expect(canWriteOnTicket('RESOLVED').ok).toBe(true);
  });

  it('support can act only on app users, never on staff, itself or a super admin', () => {
    const support = { id: 's1', role: 'SUPPORT' as const };
    for (const role of ['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER', 'ORG_USER']) {
      expect(checkAccountTarget(support, { id: 'u', role }).ok).toBe(true);
    }
    for (const role of ['SUPPORT', 'ADMIN', 'SUPER_ADMIN']) {
      expect(checkAccountTarget(support, { id: 'u', role }).ok).toBe(false);
    }
    expect(checkAccountTarget(support, { id: 's1', role: 'CUSTOMER' }).ok).toBe(false);
  });

  it('admin cannot touch other staff; super admin can manage admin and support but never a super admin or itself', () => {
    const admin = { id: 'a1', role: 'ADMIN' as const };
    expect(checkAccountTarget(admin, { id: 'u', role: 'DOCTOR' }).ok).toBe(true);
    expect(checkAccountTarget(admin, { id: 'u', role: 'ADMIN' }).ok).toBe(false);
    expect(checkAccountTarget(admin, { id: 'u', role: 'SUPPORT' }).ok).toBe(false);
    expect(checkAccountTarget(admin, { id: 'u', role: 'SUPER_ADMIN' }).ok).toBe(false);
    const root = { id: 'r1', role: 'SUPER_ADMIN' as const };
    expect(checkAccountTarget(root, { id: 'u', role: 'ADMIN' }).ok).toBe(true);
    expect(checkAccountTarget(root, { id: 'u', role: 'SUPPORT' }).ok).toBe(true);
    expect(checkAccountTarget(root, { id: 'u2', role: 'SUPER_ADMIN' }).ok).toBe(false);
    expect(checkAccountTarget(root, { id: 'r1', role: 'SUPER_ADMIN' }).ok).toBe(false);
  });

  it('only an admin suspends permanently', () => {
    expect(canSuspend('SUPPORT').ok).toBe(false);
    expect(canSuspend('ADMIN').ok).toBe(true);
    expect(canSuspend('SUPER_ADMIN').ok).toBe(true);
  });

  it('support lifts only temporary locks; an admin suspension needs an admin', () => {
    const temp = { status: 'SUSPENDED', lockedUntil: new Date('2026-12-16T00:00:00Z') };
    const permanent = { status: 'SUSPENDED', lockedUntil: null };
    expect(checkUnlock('SUPPORT', temp).ok).toBe(true);
    expect(checkUnlock('SUPPORT', permanent).ok).toBe(false);
    expect(checkUnlock('ADMIN', permanent).ok).toBe(true);
    expect(checkUnlock('ADMIN', { status: 'ACTIVE', lockedUntil: null }).ok).toBe(false);
    expect(checkUnlock('ADMIN', { status: 'DELETED', lockedUntil: null }).ok).toBe(false);
  });
});
