/**
 * Rule library service: versioned rules, review workflow, rule-pack import, and the loader that
 * feeds ACTIVE rules to the engine. Admin HTTP wiring lives in the adapter file.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import type { EngineRule } from './engine.js';
import { keyFromDbDate, type DateKey } from './flock-age.rules.js';
import {
  checkTransition,
  isEditable,
  isEffectiveOn,
  parseDoses,
  parseRulePack,
  scopesOverlap,
  validateRuleContent,
  type CatchUpBand,
  type RuleContent,
  type RuleIssue,
  type RuleStatus,
} from './rule.rules.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

type VersionRow = {
  id: string;
  ruleId: string;
  versionNo: number;
  status: RuleStatus;
  groupCodes: string[];
  sex: 'ALL' | 'MALE' | 'FEMALE';
  minAgeDays: number | null;
  maxAgeDays: number | null;
  doses: unknown;
  recurringIntervalDays: number | null;
  recurringGraceDays: number | null;
  pregnancyPolicy: 'NO_RESTRICTION' | 'DEFER' | 'CONTRAINDICATED' | null;
  lactationPolicy: 'NO_RESTRICTION' | 'DEFER' | 'CONTRAINDICATED' | null;
  unknownHistoryPolicy: 'ALLOW_CATCH_UP' | 'VET_REVIEW' | 'DO_NOT_GIVE' | null;
  instructionsBn: string | null;
  sourceNote: string | null;
  reviewerUserId: string | null;
  effectiveFrom: Date | null;
  effectiveUntil: Date | null;
  catchUps: Array<{ minAgeDays: number; maxAgeDays: number | null; action: CatchUpBand['action']; doseNo: number | null; noteBn: string | null }>;
};

export function toRuleContent(v: VersionRow): RuleContent {
  return {
    groupCodes: v.groupCodes,
    sex: v.sex,
    minAgeDays: v.minAgeDays,
    maxAgeDays: v.maxAgeDays,
    doses: parseDoses(v.doses),
    recurringIntervalDays: v.recurringIntervalDays,
    recurringGraceDays: v.recurringGraceDays,
    pregnancyPolicy: v.pregnancyPolicy,
    lactationPolicy: v.lactationPolicy,
    unknownHistoryPolicy: v.unknownHistoryPolicy,
    instructionsBn: v.instructionsBn,
    sourceNote: v.sourceNote,
    catchUps: v.catchUps.map((c) => ({ minAgeDays: c.minAgeDays, maxAgeDays: c.maxAgeDays, action: c.action, doseNo: c.doseNo, noteBn: c.noteBn })),
  };
}

const withCatchUps = { catchUps: { orderBy: { minAgeDays: 'asc' as const } } };

// ── engine loader ────────────────────────────────────────────────────────────

/** ACTIVE + effective rule versions, shaped for the engine. */
export async function loadEngineRules(asOfKey: DateKey): Promise<EngineRule[]> {
  const rows = await getPrisma().vaccineRuleVersion.findMany({
    where: { status: 'ACTIVE' },
    include: { rule: { include: { disease: { select: { code: true } } } }, ...withCatchUps },
  });
  return rows
    .filter((r) =>
      isEffectiveOn(
        { status: r.status, effectiveFromKey: r.effectiveFrom ? keyFromDbDate(r.effectiveFrom) : null, effectiveUntilKey: r.effectiveUntil ? keyFromDbDate(r.effectiveUntil) : null },
        asOfKey,
      ),
    )
    .map((r) => ({ ruleVersionId: r.id, ruleCode: r.rule.code, diseaseCode: r.rule.disease.code, content: toRuleContent(r as unknown as VersionRow) }));
}

// ── admin ────────────────────────────────────────────────────────────────────

export async function adminListRules() {
  return getPrisma().vaccineRule.findMany({
    orderBy: { code: 'asc' },
    include: { disease: { select: { code: true, nameBn: true } }, versions: { orderBy: { versionNo: 'desc' }, include: withCatchUps } },
  });
}

export async function adminCreateRule(input: { code: string; diseaseCode: string }): Promise<FlowResult<{ id: string }>> {
  if (!/^[A-Z0-9_]{3,96}$/.test(input.code)) return fail(400, 'CODE_INVALID', 'কোড বড় হাতের ইংরেজি/সংখ্যা/_ হতে হবে।');
  const prisma = getPrisma();
  const disease = await prisma.vaccineDisease.findUnique({ where: { code: input.diseaseCode } });
  if (!disease) return fail(404, 'DISEASE_NOT_FOUND', 'রোগ পাওয়া যায়নি।');
  if (await prisma.vaccineRule.findUnique({ where: { code: input.code } })) return fail(409, 'RULE_EXISTS', 'এই কোডে রুল আছে।');
  const row = await prisma.vaccineRule.create({ data: { code: input.code, diseaseId: disease.id } });
  return ok({ id: row.id });
}

const contentToData = (c: RuleContent) => ({
  groupCodes: c.groupCodes,
  sex: c.sex,
  minAgeDays: c.minAgeDays,
  maxAgeDays: c.maxAgeDays,
  doses: c.doses as unknown as object,
  recurringIntervalDays: c.recurringIntervalDays,
  recurringGraceDays: c.recurringGraceDays,
  pregnancyPolicy: c.pregnancyPolicy,
  lactationPolicy: c.lactationPolicy,
  unknownHistoryPolicy: c.unknownHistoryPolicy,
  instructionsBn: c.instructionsBn,
  sourceNote: c.sourceNote,
});

const catchUpData = (c: RuleContent) =>
  c.catchUps.map((b) => ({ minAgeDays: b.minAgeDays, maxAgeDays: b.maxAgeDays, action: b.action, doseNo: b.doseNo ?? null, noteBn: b.noteBn ?? null }));

/**
 * One rule version = ONE species. A disease can exist in several species, but each species gets its own
 * version (its own doses/ages/policies), so mixed-species group lists are rejected here.
 */
export async function assertSingleSpecies(groupCodes: string[]): Promise<FlowResult<{ speciesCode: string | null }>> {
  if (groupCodes.length === 0) return ok({ speciesCode: null });
  const rows = await getPrisma().vaccinationGroup.findMany({ where: { code: { in: groupCodes } }, select: { code: true, speciesCode: true } });
  const known = new Set(rows.map((r) => r.code));
  const unknown = groupCodes.filter((c) => !known.has(c));
  if (unknown.length) return fail(400, 'GROUP_UNKNOWN', `অজানা গ্রুপ: ${unknown.join(', ')}`);
  const species = [...new Set(rows.map((r) => r.speciesCode))];
  if (species.length > 1) return fail(400, 'GROUPS_MIXED_SPECIES', 'একটি রুল ভার্সনে শুধু একটি প্রজাতির গ্রুপ বাছাই করা যাবে। প্রতিটি প্রজাতির জন্য আলাদা ভার্সন বানান।');
  return ok({ speciesCode: species[0] ?? null });
}

/** New DRAFT version. Incomplete content is allowed in a draft (it just cannot be reviewed yet). */
export async function adminCreateVersion(ruleId: string, content: RuleContent, actorUserId: string): Promise<FlowResult<{ id: string; versionNo: number; issues: RuleIssue[] }>> {
  const prisma = getPrisma();
  const rule = await prisma.vaccineRule.findUnique({ where: { id: ruleId } });
  if (!rule) return fail(404, 'RULE_NOT_FOUND', 'রুল পাওয়া যায়নি।');
  const species = await assertSingleSpecies(content.groupCodes);
  if (!species.ok) return species;
  const last = await prisma.vaccineRuleVersion.findFirst({ where: { ruleId }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } });
  const row = await prisma.vaccineRuleVersion.create({
    data: { ruleId, versionNo: (last?.versionNo ?? 0) + 1, status: 'DRAFT', authorUserId: actorUserId, ...contentToData(content), catchUps: { create: catchUpData(content) } },
  });
  return ok({ id: row.id, versionNo: row.versionNo, issues: validateRuleContent(content) });
}

export async function adminUpdateDraft(versionId: string, content: RuleContent): Promise<FlowResult<{ issues: RuleIssue[] }>> {
  const prisma = getPrisma();
  const v = await prisma.vaccineRuleVersion.findUnique({ where: { id: versionId } });
  if (!v) return fail(404, 'VERSION_NOT_FOUND', 'ভার্সন পাওয়া যায়নি।');
  if (!isEditable(v.status as RuleStatus)) return fail(409, 'NOT_EDITABLE', 'শুধু ড্রাফট ভার্সন সম্পাদনা করা যায়।');
  const species = await assertSingleSpecies(content.groupCodes);
  if (!species.ok) return species;
  await prisma.$transaction([
    prisma.vaccineRuleCatchUp.deleteMany({ where: { versionId } }),
    prisma.vaccineRuleVersion.update({ where: { id: versionId }, data: { ...contentToData(content), catchUps: { create: catchUpData(content) } } }),
  ]);
  return ok({ issues: validateRuleContent(content) });
}

export async function adminTransition(
  versionId: string,
  to: RuleStatus,
  actorUserId: string,
  opts: { effectiveFromKey?: DateKey | null; effectiveUntilKey?: DateKey | null } = {},
  now: Date = new Date(),
): Promise<FlowResult<{ status: RuleStatus }>> {
  const prisma = getPrisma();
  const v = await prisma.vaccineRuleVersion.findUnique({ where: { id: versionId }, include: { rule: true, ...withCatchUps } });
  if (!v) return fail(404, 'VERSION_NOT_FOUND', 'ভার্সন পাওয়া যায়নি।');

  const content = toRuleContent(v as unknown as VersionRow);
  const reviewerUserId = to === 'APPROVED' ? actorUserId : v.reviewerUserId;
  const check = checkTransition({ from: v.status as RuleStatus, to, content, reviewerUserId, actorUserId });
  if (!check.ok) return fail(409, check.code, check.messageBn + (check.issues ? ` (${check.issues.map((i) => i.messageBn).join('; ')})` : ''));

  if (to === 'ACTIVE') {
    const fromKey = opts.effectiveFromKey ?? (v.effectiveFrom ? keyFromDbDate(v.effectiveFrom) : null);
    const untilKey = opts.effectiveUntilKey ?? (v.effectiveUntil ? keyFromDbDate(v.effectiveUntil) : null);
    if (fromKey && untilKey && untilKey < fromKey) return fail(400, 'DATES_INVALID', 'কার্যকরের শেষ তারিখ শুরুর আগে হতে পারে না।');

    // Same rule's older ACTIVE version is replaced; OTHER rules for this disease must not overlap.
    const others = await prisma.vaccineRuleVersion.findMany({
      where: { status: 'ACTIVE', id: { not: v.id }, rule: { diseaseId: v.rule.diseaseId, id: { not: v.ruleId } } },
      include: { rule: { select: { code: true } } },
    });
    const mine = { groupCodes: content.groupCodes, sex: content.sex, effectiveFromKey: fromKey, effectiveUntilKey: untilKey };
    const clash = others.find((o) =>
      scopesOverlap(mine, {
        groupCodes: o.groupCodes,
        sex: o.sex,
        effectiveFromKey: o.effectiveFrom ? keyFromDbDate(o.effectiveFrom) : null,
        effectiveUntilKey: o.effectiveUntil ? keyFromDbDate(o.effectiveUntil) : null,
      }),
    );
    if (clash) return fail(409, 'RULE_CONFLICT', `একই রোগের জন্য অন্য সক্রিয় রুল (${clash.rule.code}) একই গ্রুপে প্রযোজ্য — আগে সেটি সীমাবদ্ধ বা বাতিল করুন।`);

    await prisma.$transaction([
      prisma.vaccineRuleVersion.updateMany({ where: { ruleId: v.ruleId, status: 'ACTIVE', id: { not: v.id } }, data: { status: 'SUPERSEDED' } }),
      prisma.vaccineRuleVersion.update({
        where: { id: v.id },
        data: { status: 'ACTIVE', activatedAt: now, effectiveFrom: fromKey ? toDbDate(fromKey) : null, effectiveUntil: untilKey ? toDbDate(untilKey) : null },
      }),
    ]);
    return ok({ status: 'ACTIVE' });
  }

  await prisma.vaccineRuleVersion.update({
    where: { id: v.id },
    data: { status: to, ...(to === 'APPROVED' ? { reviewerUserId: actorUserId, reviewedAt: now } : {}) },
  });
  return ok({ status: to });
}

export async function adminDeleteDraft(versionId: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const v = await prisma.vaccineRuleVersion.findUnique({ where: { id: versionId }, include: { _count: { select: { events: true, planItems: true } } } });
  if (!v) return fail(404, 'VERSION_NOT_FOUND', 'ভার্সন পাওয়া যায়নি।');
  if (v.status !== 'DRAFT') return fail(409, 'NOT_DRAFT', 'শুধু ড্রাফট মোছা যায়; অন্যগুলো বাতিল (withdraw) করুন।');
  await prisma.vaccineRuleVersion.delete({ where: { id: versionId } });
  return ok({ deleted: true });
}

export interface RulePackImportReport {
  dryRun: boolean;
  created: number;
  skippedUnknownDisease: Array<{ index: number; diseaseCode: string }>;
  structuralErrors: Array<{ index: number; messageBn: string }>;
  incompleteDrafts: Array<{ ruleCode: string; issues: RuleIssue[] }>;
}

/** Imports reviewed rule-pack data as DRAFT versions only. Nothing becomes ACTIVE here. */
export async function adminImportRulePack(raw: unknown, actorUserId: string, opts: { dryRun?: boolean } = {}): Promise<RulePackImportReport> {
  const prisma = getPrisma();
  const parsed = parseRulePack(raw);
  const report: RulePackImportReport = { dryRun: !!opts.dryRun, created: 0, skippedUnknownDisease: [], structuralErrors: parsed.errors, incompleteDrafts: [] };

  for (const e of parsed.entries) {
    const disease = await prisma.vaccineDisease.findUnique({ where: { code: e.diseaseCode } });
    if (!disease) {
      report.skippedUnknownDisease.push({ index: e.index, diseaseCode: e.diseaseCode });
      continue;
    }
    const species = await assertSingleSpecies(e.content.groupCodes);
    if (!species.ok) {
      report.structuralErrors.push({ index: e.index, messageBn: `${e.ruleCode}: ${species.message}` });
      continue;
    }
    if (e.contentIssues.length > 0) report.incompleteDrafts.push({ ruleCode: e.ruleCode, issues: e.contentIssues });
    if (opts.dryRun) {
      report.created++;
      continue;
    }
    const rule = (await prisma.vaccineRule.findUnique({ where: { code: e.ruleCode } })) ?? (await prisma.vaccineRule.create({ data: { code: e.ruleCode, diseaseId: disease.id } }));
    if (rule.diseaseId !== disease.id) {
      report.structuralErrors.push({ index: e.index, messageBn: `রুল ${e.ruleCode} অন্য রোগের সাথে যুক্ত` });
      continue;
    }
    const created = await adminCreateVersion(rule.id, e.content, actorUserId);
    if (created.ok) report.created++;
  }
  return report;
}
