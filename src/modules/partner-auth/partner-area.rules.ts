import type { PartnerRole } from './partner-roles.js';

/**
 * Coverage rules per role.
 *
 * Doctors cover whole districts. Field roles (AI technicians, health workers) work close to home: a number of unions,
 * all inside one upazila. That number is an admin setting (see partner-coverage-settings.service.ts).
 *
 * `upazilas` is what app versions released before this rule read as "how many small areas may be picked", so for field
 * roles it repeats the union limit. The server check below is what enforces the rule.
 */
export type AreaLimits = { districts: number; upazilas: number; unions: number };

export type FieldRole = Exclude<PartnerRole, 'DOCTOR'>;
export type UnionLimits = Record<FieldRole, number>;

export const DEFAULT_UNION_LIMITS: UnionLimits = { AI_TECHNICIAN: 4, HEALTH_WORKER: 3 };
export const MAX_UNION_LIMIT = 50;

export function areaLimitsFor(role: PartnerRole, unions: UnionLimits = DEFAULT_UNION_LIMITS): AreaLimits {
  if (role === 'DOCTOR') return { districts: 5, upazilas: 0, unions: 0 };
  return { districts: 0, upazilas: unions[role], unions: unions[role] };
}

export type AreaPick = { id: string; type: string; parentId: string | null; isActive: boolean };

export type AreaCheck = { ok: true; ids: string[] } | { ok: false; message: string };

const bn = (value: number): string => value.toLocaleString('bn-BD');

/** Validates a full replacement selection. `found` holds the picked areas; an id missing from it is unknown. */
export function checkAreaSelection(
  requestedIds: string[],
  found: AreaPick[],
  limits: AreaLimits,
  role: PartnerRole,
): AreaCheck {
  const ids = [...new Set(requestedIds)];
  const byId = new Map(found.map((a) => [a.id, a]));
  const type = role === 'DOCTOR' ? 'DISTRICT' : 'UNION';
  const picks: AreaPick[] = [];
  for (const id of ids) {
    const area = byId.get(id);
    if (!area || !area.isActive) return { ok: false, message: 'নির্বাচিত এলাকাটি পাওয়া যায়নি।' };
    if (area.type !== type) {
      return {
        ok: false,
        message:
          role === 'DOCTOR'
            ? 'ডাক্তারের জন্য শুধু জেলা বাছাই করুন।'
            : 'শুধু ইউনিয়ন বাছাই করুন। পুরো জেলা বা উপজেলা দেওয়া যাবে না।',
      };
    }
    picks.push(area);
  }
  if (role === 'DOCTOR') {
    return picks.length > limits.districts
      ? { ok: false, message: `সর্বোচ্চ ${bn(limits.districts)}টি জেলা বাছাই করা যায়।` }
      : { ok: true, ids };
  }
  if (new Set(picks.map((area) => area.parentId)).size > 1) {
    return { ok: false, message: 'সব ইউনিয়ন একই উপজেলার হতে হবে।' };
  }
  if (picks.length > limits.unions) {
    return { ok: false, message: `সর্বোচ্চ ${bn(limits.unions)}টি ইউনিয়ন বাছাই করা যায়।` };
  }
  return { ok: true, ids };
}

export type ProfileInput = {
  displayName?: string | null | undefined;
  bio?: string | null | undefined;
  experienceYears?: number | null | undefined;
};

export const PROFILE_LIMITS = { displayName: 80, bio: 1000, maxExperienceYears: 70 } as const;

export function checkProfile(input: ProfileInput): { ok: true } | { ok: false; message: string } {
  if (input.displayName != null && input.displayName.trim().length < 2) {
    return { ok: false, message: 'প্রদর্শিত নাম কমপক্ষে ২ অক্ষরের হতে হবে।' };
  }
  if (input.displayName != null && input.displayName.length > PROFILE_LIMITS.displayName) {
    return { ok: false, message: 'প্রদর্শিত নাম অনেক বড়।' };
  }
  if (input.bio != null && input.bio.length > PROFILE_LIMITS.bio) {
    return { ok: false, message: 'পরিচিতি অনেক বড়।' };
  }
  const y = input.experienceYears;
  if (y != null && (!Number.isInteger(y) || y < 0 || y > PROFILE_LIMITS.maxExperienceYears)) {
    return { ok: false, message: 'অভিজ্ঞতার বছর সঠিক নয়।' };
  }
  return { ok: true };
}
