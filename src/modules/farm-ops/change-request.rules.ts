/** Change requests: what a manager/worker may propose and the owner approves. Pure rules. */
import { isStage } from './stage.rules.js';

export const REQUEST_KINDS = ['ANIMAL_CREATE', 'STAGE_CHANGE'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

export const REQUEST_KIND_BN: Record<RequestKind, string> = { ANIMAL_CREATE: 'নতুন পশু যোগ', STAGE_CHANGE: 'শ্রেণি পরিবর্তন' };

/** A request can only be decided once, and only while pending. */
export function canDecide(status: string): boolean {
  return status === 'PENDING';
}

export function validateStageChangePayload(p: unknown): { stage: string; note: string | null } | null {
  if (typeof p !== 'object' || p === null) return null;
  const o = p as Record<string, unknown>;
  if (!isStage(o['stage'])) return null;
  const note = typeof o['note'] === 'string' && o['note'].trim() ? o['note'].trim().slice(0, 200) : null;
  return { stage: o['stage'], note };
}

/** One-line Bengali summary shown in the owner's inbox. */
export function summarizeRequest(kind: string, payload: unknown, animalName: string | null): string {
  const o = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>;
  if (kind === 'STAGE_CHANGE') return `${animalName ?? 'পশু'}: শ্রেণি → ${typeof o['stage'] === 'string' ? o['stage'] : '?'}`;
  if (kind === 'ANIMAL_CREATE') return `নতুন পশু: ${typeof o['name'] === 'string' && o['name'] ? o['name'] : 'নামহীন'}`;
  return kind;
}
