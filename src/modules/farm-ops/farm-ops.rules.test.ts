import { describe, expect, it } from 'vitest';
import { can, canCompleteTask, canManageRole, memberPhoneKey, phoneVariants } from './farm-ops.rules.js';

describe('farm roles', () => {
  it('workers see the farm and complete tasks but see no costs and manage nothing', () => {
    expect(can('WORKER', 'VIEW_FARM')).toBe(true);
    expect(can('WORKER', 'COMPLETE_TASK')).toBe(true);
    for (const a of ['VIEW_COSTS', 'EDIT_PROFILE', 'MANAGE_SHEDS', 'MANAGE_MEMBERS', 'CREATE_TASK', 'WRITE_LEDGER', 'DECIDE_REQUEST', 'SET_STAGE'] as const) expect(can('WORKER', a)).toBe(false);
  });
  it('workers log daily updates and may request changes', () => {
    expect(can('WORKER', 'LOG_DAILY')).toBe(true);
    expect(can('WORKER', 'REQUEST_CHANGE')).toBe(true);
  });
  it('a manager keeps the books but cannot decide requests or set stages directly', () => {
    expect(can('MANAGER', 'VIEW_COSTS')).toBe(true);
    expect(can('MANAGER', 'WRITE_LEDGER')).toBe(true);
    expect(can('MANAGER', 'DECIDE_REQUEST')).toBe(false);
    expect(can('MANAGER', 'SET_STAGE')).toBe(false);
  });
  it('only the owner decides requests', () => {
    expect(can('OWNER', 'DECIDE_REQUEST')).toBe(true);
    expect(can('VET', 'LOG_DAILY')).toBe(false);
  });
  it('a vet only views', () => {
    expect(can('VET', 'VIEW_FARM')).toBe(true);
    expect(can('VET', 'COMPLETE_TASK')).toBe(false);
  });
  it('no role means no access', () => {
    expect(can(null, 'VIEW_FARM')).toBe(false);
  });
  it('a manager cannot add managers; the owner can', () => {
    expect(canManageRole('MANAGER', 'MANAGER')).toBe(false);
    expect(canManageRole('MANAGER', 'WORKER')).toBe(true);
    expect(canManageRole('OWNER', 'MANAGER')).toBe(true);
    expect(canManageRole('WORKER', 'WORKER')).toBe(false);
  });
  it('a worker completes only his own or unassigned tasks', () => {
    expect(canCompleteTask('WORKER', true, false)).toBe(true);
    expect(canCompleteTask('WORKER', false, true)).toBe(true);
    expect(canCompleteTask('WORKER', false, false)).toBe(false);
    expect(canCompleteTask('MANAGER', false, false)).toBe(true);
    expect(canCompleteTask('VET', true, false)).toBe(false);
  });
});

describe('phone key', () => {
  it('normalizes the usual spellings', () => {
    expect(memberPhoneKey('01712345678')).toBe('8801712345678');
    expect(memberPhoneKey('+880 1712-345678')).toBe('8801712345678');
    expect(memberPhoneKey('1712345678')).toBe('8801712345678');
  });
  it('rejects junk', () => {
    expect(memberPhoneKey('abc')).toBeNull();
    expect(memberPhoneKey('12345')).toBeNull();
  });
  it('lists stored spellings', () => {
    expect(phoneVariants('8801712345678')).toEqual(['8801712345678', '+8801712345678', '01712345678']);
  });
});
