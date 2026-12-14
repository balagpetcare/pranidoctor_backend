/**
 * Farm operations — pure rules: who may do what on a farm.
 *
 * A farm belongs to one owner (Farm.customerId). Other people join as members:
 *   MANAGER — runs the farm day to day (everything except changing the owner's own settings / adding managers)
 *   WORKER  — sees the farm and does the tasks given to him; sees no costs
 *   VET     — an outside doctor: view only
 * Fail-closed: an unknown role or action is never allowed.
 */
export const FARM_ROLES = ['OWNER', 'MANAGER', 'WORKER', 'VET'] as const;
export type FarmRole = (typeof FARM_ROLES)[number];
export type MemberRole = Exclude<FarmRole, 'OWNER'>;

export const FARM_ACTIONS = ['VIEW_FARM', 'VIEW_COSTS', 'EDIT_PROFILE', 'MANAGE_SHEDS', 'MANAGE_MEMBERS', 'CREATE_TASK', 'COMPLETE_TASK', 'SET_STAGE', 'LOG_DAILY', 'REQUEST_CHANGE', 'DECIDE_REQUEST', 'WRITE_LEDGER'] as const;
export type FarmAction = (typeof FARM_ACTIONS)[number];

const MATRIX: Record<FarmRole, readonly FarmAction[]> = {
  OWNER: FARM_ACTIONS,
  // Manager: runs the farm and the books; stage / animal changes go through the owner's approval queue.
  MANAGER: ['VIEW_FARM', 'VIEW_COSTS', 'EDIT_PROFILE', 'MANAGE_SHEDS', 'MANAGE_MEMBERS', 'CREATE_TASK', 'COMPLETE_TASK', 'LOG_DAILY', 'REQUEST_CHANGE', 'WRITE_LEDGER'],
  WORKER: ['VIEW_FARM', 'COMPLETE_TASK', 'LOG_DAILY', 'REQUEST_CHANGE'],
  VET: ['VIEW_FARM'],
};

export function can(role: FarmRole | null, action: FarmAction): boolean {
  if (!role) return false;
  return MATRIX[role]?.includes(action) ?? false;
}

/** A manager may add or remove workers and vets only; only the owner manages managers. */
export function canManageRole(actor: FarmRole | null, target: MemberRole): boolean {
  if (actor === 'OWNER') return true;
  if (actor === 'MANAGER') return target === 'WORKER' || target === 'VET';
  return false;
}

/** A worker completes tasks given to him or to nobody; an owner/manager completes any. */
export function canCompleteTask(role: FarmRole | null, assignedToMe: boolean, unassigned: boolean): boolean {
  if (!can(role, 'COMPLETE_TASK')) return false;
  if (role === 'WORKER') return assignedToMe || unassigned;
  return true;
}

/** Canonical BD mobile key used for invites: 8801XXXXXXXXX. */
export function memberPhoneKey(raw: string): string | null {
  const s = raw.trim().replace(/^\+/, '').replace(/[\s-]/g, '');
  if (!/^\d+$/.test(s)) return null;
  if (s.length === 11 && s.startsWith('01')) return `88${s}`;
  if (s.length === 13 && s.startsWith('8801')) return s;
  if (s.length === 10 && s.startsWith('1')) return `880${s}`;
  return null;
}

/** Both spellings a stored User.phone may have. */
export function phoneVariants(key: string): string[] {
  return [key, `+${key}`, `0${key.slice(3)}`];
}

export const OWNERSHIP_VALUES = ['OWN', 'LEASE', 'PARTNER'] as const;
export const WATER_SOURCES = ['TUBEWELL', 'DEEP_TUBEWELL', 'POND', 'RIVER', 'SUPPLY', 'OTHER'] as const;
export const FEED_SOURCES = ['OWN_GROWN', 'MARKET', 'MILL', 'MIXED'] as const;
