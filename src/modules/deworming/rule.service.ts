/**
 * Deworming rule library service: targets, versioned rules, review workflow, rule-pack import, and the
 * loader that feeds ACTIVE rules to the deworming engine. Admin HTTP wiring lives in deworming.adapter.ts.
 * Mirrors the vaccination rule service; the status workflow is shared, the content validation is not.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { keyFromDbDate, type DateKey } from '../vaccination/flock-age.rules.js';
import { assertSingleSpecies } from '../vaccination/rule.service.js';
import { isEditable, isEffectiveOn, scopesOverlap, type RuleStatus } from '../vaccination/rule.rules.js';

import type { DewormEngineRule } from './deworming.engine.js';
import {
  checkDewormTransition,
  parseBands,
  parseDewormPackTargets,
  parseDewormRulePack,
  validateDewormRule,
  type DewormRuleContent,
  type DewormRuleIssue,
} from './deworming.rules.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

type VersionRow = {
  groupCodes: string[];
  scheduleMode: DewormRuleContent['scheduleMode'];
  sex: DewormRuleContent['sex'];
  minAgeDays: number | null;
  maxAgeDays: number | null;
  bands: unknown;
  weightRequired: boolean;
  weightMaxAgeDays: number | null;
  pregnancyPolicy: DewormRuleContent['pregnancyPolicy'];
  lactationPolicy: DewormRuleContent['lactationPolicy'];
  unknownHistoryPolicy: DewormRuleContent['unknownHistoryPolicy'];
  instructionsBn: string | null;
  sourceNote: string | null;
};

export function toDewormContent(v: VersionRow): DewormRuleContent {
  return {
    groupCodes: v.groupCodes,
    scheduleMode: v.scheduleMode,
    sex: v.sex,
    minAgeDays: v.minAgeDays,
    maxAgeDays: v.maxAgeDays,
    bands: parseBands(v.bands),
    weightRequired: v.weightRequired,
    weightMaxAgeDays: v.weightMaxAgeDays,
    pregnancyPolicy: v.pregnancyPolicy,
    lactationPolicy: v.lactationPolicy,
    unknownHistoryPolicy: v.unknownHistoryPolicy,
    instructionsBn: v.instructionsBn,
    sourceNote: v.sourceNote,
  };
}

const contentToData = (c: DewormRuleContent) => ({
  groupCodes: c.groupCodes,
  scheduleMode: c.scheduleMode,
  sex: c.sex,
  minAgeDays: c.minAgeDays,
  maxAgeDays: c.maxAgeDays,
  bands: c.bands as unknown as object,
  weightRequired: c.weightRequired,
  weightMaxAgeDays: c.weightMaxAgeDays,
  pregnancyPolicy: c.pregnancyPolicy,
  lactationPolicy: c.lactationPolicy,
  unknownHistoryPolicy: c.unknownHistoryPolicy,
  instructionsBn: c.instructionsBn,
  sourceNote: c.sourceNote,
});

// ── engine loader ────────────────────────────────────────────────────────────

/** ACTIVE + effective rule versions, shaped for the deworming engine. */
export async function loadDewormEngineRules(asOfKey: DateKey): Promise<DewormEngineRule[]> {
  const rows = await getPrisma().dewormRuleVersion.findMany({
    where: { status: 'ACTIVE' },
    include: { rule: { include: { target: { select: { code: true } } } } },
  });
  return rows
    .filter((r) =>
      isEffectiveOn(
        { status: r.status, effectiveFromKey: r.effectiveFrom ? keyFromDbDate(r.effectiveFrom) : null, effectiveUntilKey: r.effectiveUntil ? keyFromDbDate(r.effectiveUntil) : null },
        asOfKey,
      ),
    )
    .map((r) => ({ ruleVersionId: r.id, ruleCode: r.rule.code, targetCode: r.rule.target.code, content: toDewormContent(r as unknown as VersionRow) }));
}

// ── admin: catalog / targets ─────────────────────────────────────────────────

/** Targets + the shared vaccination groups (deworm rules attach to the same groups) + rule counts. */
export async function adminCatalog() {
  const prisma = getPrisma();
  const [targets, groups, versions] = await Promise.all([
    prisma.dewormTarget.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], include: { _count: { select: { rules: true } } } }),
    prisma.vaccinationGroup.findMany({ orderBy: [{ speciesCode: 'asc' }, { sortOrder: 'asc' }], select: { code: true, speciesCode: true, unit: true, nameBn: true, nameEn: true, status: true } }),
    prisma.dewormRuleVersion.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  const byStatus: Record<string, number> = {};
  for (const v of versions) byStatus[v.status] = v._count._all;
  return { targets, groups, versionCountsByStatus: byStatus };
}

export async function adminCreateTarget(input: { code: string; nameBn: string; nameEn: string; notesBn?: string | null; sortOrder?: number }): Promise<FlowResult<{ id: string }>> {
  if (!/^[A-Z0-9_]{2,48}$/.test(input.code)) return fail(400, 'CODE_INVALID', 'কোড বড় হাতের ইংরেজি/সংখ্যা/_ হতে হবে।');
  const prisma = getPrisma();
  if (await prisma.dewormTarget.findUnique({ where: { code: input.code } })) return fail(409, 'TARGET_EXISTS', 'এই কোডে টার্গেট আছে।');
  const row = await prisma.dewormTarget.create({
    data: { code: input.code, nameBn: input.nameBn, nameEn: input.nameEn, notesBn: input.notesBn ?? null, sortOrder: input.sortOrder ?? 0 },
  });
  return ok({ id: row.id });
}

export async function adminPatchTarget(code: string, patch: { nameBn?: string; nameEn?: string; notesBn?: string | null; sortOrder?: number }): Promise<FlowResult<{ updated: true }>> {
  const prisma = getPrisma();
  const t = await prisma.dewormTarget.findUnique({ where: { code } });
  if (!t) return fail(404, 'TARGET_NOT_FOUND', 'টার্গেট পাওয়া যায়নি।');
  await prisma.dewormTarget.update({
    where: { id: t.id },
    data: {
      ...(patch.nameBn !== undefined ? { nameBn: patch.nameBn } : {}),
      ...(patch.nameEn !== undefined ? { nameEn: patch.nameEn } : {}),
      ...(patch.notesBn !== undefined ? { notesBn: patch.notesBn } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
    },
  });
  return ok({ updated: true });
}

export async function adminSetTargetStatus(code: string, status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED'): Promise<FlowResult<{ status: string }>> {
  const prisma = getPrisma();
  const t = await prisma.dewormTarget.findUnique({ where: { code } });
  if (!t) return fail(404, 'TARGET_NOT_FOUND', 'টার্গেট পাওয়া যায়নি।');
  await prisma.dewormTarget.update({ where: { id: t.id }, data: { status } });
  return ok({ status });
}

export async function adminDeleteTarget(code: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const t = await prisma.dewormTarget.findUnique({ where: { code }, include: { _count: { select: { rules: true } } } });
  if (!t) return fail(404, 'TARGET_NOT_FOUND', 'টার্গেট পাওয়া যায়নি।');
  if (t._count.rules > 0) return fail(409, 'TARGET_IN_USE', 'এই টার্গেটে রুল আছে — আগে রুল সরান বা আর্কাইভ করুন।');
  await prisma.dewormTarget.delete({ where: { id: t.id } });
  return ok({ deleted: true });
}

// ── admin: rules + versions ──────────────────────────────────────────────────

export async function adminListRules() {
  return getPrisma().dewormRule.findMany({
    orderBy: { code: 'asc' },
    include: { target: { select: { code: true, nameBn: true } }, versions: { orderBy: { versionNo: 'desc' } } },
  });
}

export async function adminCreateRule(input: { code: string; targetCode: string }): Promise<FlowResult<{ id: string }>> {
  if (!/^[A-Z0-9_]{3,96}$/.test(input.code)) return fail(400, 'CODE_INVALID', 'কোড বড় হাতের ইংরেজি/সংখ্যা/_ হতে হবে।');
  const prisma = getPrisma();
  const target = await prisma.dewormTarget.findUnique({ where: { code: input.targetCode } });
  if (!target) return fail(404, 'TARGET_NOT_FOUND', 'টার্গেট পাওয়া যায়নি।');
  if (await prisma.dewormRule.findUnique({ where: { code: input.code } })) return fail(409, 'RULE_EXISTS', 'এই কোডে রুল আছে।');
  const row = await prisma.dewormRule.create({ data: { code: input.code, targetId: target.id } });
  return ok({ id: row.id });
}

/** New DRAFT version. Incomplete content is allowed in a draft (it just cannot be reviewed yet). */
export async function adminCreateVersion(ruleId: string, content: DewormRuleContent, actorUserId: string): Promise<FlowResult<{ id: string; versionNo: number; issues: DewormRuleIssue[] }>> {
  const prisma = getPrisma();
  const rule = await prisma.dewormRule.findUnique({ where: { id: ruleId } });
  if (!rule) return fail(404, 'RULE_NOT_FOUND', 'রুল পাওয়া যায়নি।');
  const species = await assertSingleSpecies(content.groupCodes);
  if (!species.ok) return species;
  const last = await prisma.dewormRuleVersion.findFirst({ where: { ruleId }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } });
  const row = await prisma.dewormRuleVersion.create({
    data: { ruleId, versionNo: (last?.versionNo ?? 0) + 1, status: 'DRAFT', authorUserId: actorUserId, ...contentToData(content) },
  });
  return ok({ id: row.id, versionNo: row.versionNo, issues: validateDewormRule(content) });
}

export async function adminUpdateDraft(versionId: string, content: DewormRuleContent): Promise<FlowResult<{ issues: DewormRuleIssue[] }>> {
  const prisma = getPrisma();
  const v = await prisma.dewormRuleVersion.findUnique({ where: { id: versionId } });
  if (!v) return fail(404, 'VERSION_NOT_FOUND', 'ভার্সন পাওয়া যায়নি।');
  if (!isEditable(v.status as RuleStatus)) return fail(409, 'NOT_EDITABLE', 'শুধু ড্রাফট ভার্সন সম্পাদনা করা যায়।');
  const species = await assertSingleSpecies(content.groupCodes);
  if (!species.ok) return species;
  await prisma.dewormRuleVersion.update({ where: { id: versionId }, data: contentToData(content) });
  return ok({ issues: validateDewormRule(content) });
}

export async function adminTransition(
  versionId: string,
  to: RuleStatus,
  actorUserId: string,
  opts: { effectiveFromKey?: DateKey | null; effectiveUntilKey?: DateKey | null } = {},
  now: Date = new Date(),
): Promise<FlowResult<{ status: RuleStatus }>> {
  const prisma = getPrisma();
  const v = await prisma.dewormRuleVersion.findUnique({ where: { id: versionId }, include: { rule: true } });
  if (!v) return fail(404, 'VERSION_NOT_FOUND', 'ভার্সন পাওয়া যায়নি।');

  const content = toDewormContent(v as unknown as VersionRow);
  const reviewerUserId = to === 'APPROVED' ? actorUserId : v.reviewerUserId;
  const check = checkDewormTransition({ from: v.status as RuleStatus, to, content, reviewerUserId, actorUserId });
  if (!check.ok) return fail(409, check.code, check.messageBn + (check.issues ? ` (${check.issues.map((i) => i.messageBn).join('; ')})` : ''));

  if (to === 'ACTIVE') {
    const fromKey = opts.effectiveFromKey ?? (v.effectiveFrom ? keyFromDbDate(v.effectiveFrom) : null);
    const untilKey = opts.effectiveUntilKey ?? (v.effectiveUntil ? keyFromDbDate(v.effectiveUntil) : null);
    if (fromKey && untilKey && untilKey < fromKey) return fail(400, 'DATES_INVALID', 'কার্যকরের শেষ তারিখ শুরুর আগে হতে পারে না।');

    // The same rule's older ACTIVE version is replaced; OTHER rules for this target must not overlap.
    const others = await prisma.dewormRuleVersion.findMany({
      where: { status: 'ACTIVE', id: { not: v.id }, rule: { targetId: v.rule.targetId, id: { not: v.ruleId } } },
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
    if (clash) return fail(409, 'RULE_CONFLICT', `একই টার্গেটের জন্য অন্য সক্রিয় রুল (${clash.rule.code}) একই গ্রুপে প্রযোজ্য — আগে সেটি সীমাবদ্ধ বা বাতিল করুন।`);

    await prisma.$transaction([
      prisma.dewormRuleVersion.updateMany({ where: { ruleId: v.ruleId, status: 'ACTIVE', id: { not: v.id } }, data: { status: 'SUPERSEDED' } }),
      prisma.dewormRuleVersion.update({
        where: { id: v.id },
        data: { status: 'ACTIVE', activatedAt: now, effectiveFrom: fromKey ? toDbDate(fromKey) : null, effectiveUntil: untilKey ? toDbDate(untilKey) : null },
      }),
    ]);
    return ok({ status: 'ACTIVE' });
  }

  await prisma.dewormRuleVersion.update({
    where: { id: v.id },
    data: { status: to, ...(to === 'APPROVED' ? { reviewerUserId: actorUserId, reviewedAt: now } : {}) },
  });
  return ok({ status: to });
}

export async function adminDeleteDraft(versionId: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const v = await prisma.dewormRuleVersion.findUnique({ where: { id: versionId } });
  if (!v) return fail(404, 'VERSION_NOT_FOUND', 'ভার্সন পাওয়া যায়নি।');
  if (v.status !== 'DRAFT') return fail(409, 'NOT_DRAFT', 'শুধু ড্রাফট মোছা যায়; অন্যগুলো বাতিল (withdraw) করুন।');
  await prisma.dewormRuleVersion.delete({ where: { id: versionId } });
  return ok({ deleted: true });
}

// ── rule-pack import ─────────────────────────────────────────────────────────

export interface DewormPackImportReport {
  dryRun: boolean;
  targetsCreated: number;
  created: number;
  skippedUnknownTarget: Array<{ index: number; targetCode: string }>;
  structuralErrors: Array<{ index: number; messageBn: string }>;
  incompleteDrafts: Array<{ ruleCode: string; issues: DewormRuleIssue[] }>;
}

/** Imports a rule pack as DRAFT versions only (plus any missing catalog targets as DRAFT). Nothing becomes ACTIVE here. */
export async function adminImportRulePack(raw: unknown, actorUserId: string, opts: { dryRun?: boolean } = {}): Promise<DewormPackImportReport> {
  const prisma = getPrisma();
  const parsed = parseDewormRulePack(raw);
  const report: DewormPackImportReport = { dryRun: !!opts.dryRun, targetsCreated: 0, created: 0, skippedUnknownTarget: [], structuralErrors: parsed.errors, incompleteDrafts: [] };

  const packTargets = parseDewormPackTargets(raw);
  const knownTargetCodes = new Set((await prisma.dewormTarget.findMany({ select: { code: true } })).map((t) => t.code));
  for (const t of packTargets) {
    if (knownTargetCodes.has(t.code)) continue;
    report.targetsCreated++;
    knownTargetCodes.add(t.code);
    if (!opts.dryRun) await prisma.dewormTarget.create({ data: { code: t.code, nameBn: t.nameBn, nameEn: t.nameEn } });
  }

  for (const e of parsed.entries) {
    if (!knownTargetCodes.has(e.targetCode)) {
      report.skippedUnknownTarget.push({ index: e.index, targetCode: e.targetCode });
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
    const target = await prisma.dewormTarget.findUnique({ where: { code: e.targetCode } });
    if (!target) continue;
    const rule = (await prisma.dewormRule.findUnique({ where: { code: e.ruleCode } })) ?? (await prisma.dewormRule.create({ data: { code: e.ruleCode, targetId: target.id } }));
    if (rule.targetId !== target.id) {
      report.structuralErrors.push({ index: e.index, messageBn: `রুল ${e.ruleCode} অন্য টার্গেটের সাথে যুক্ত` });
      continue;
    }
    const created = await adminCreateVersion(rule.id, e.content, actorUserId);
    if (created.ok) report.created++;
  }
  return report;
}
