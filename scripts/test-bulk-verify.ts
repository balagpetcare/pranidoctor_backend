/**
 * TEST ENVIRONMENT ONLY. Bulk-marks the catalog as verified/active so the app can be exercised end to end.
 *   npm run test:bulk-verify            -> dry run (counts + skipped reasons, changes nothing)
 *   npm run test:bulk-verify -- --apply -> writes
 * Touches: DewormProduct + VaccineProduct (UNVERIFIED -> VERIFIED), DewormRuleVersion + VaccineRuleVersion (latest draft/review/approved
 * version of each rule -> ACTIVE, only when the normal completeness check passes and no same-scope clash), VetCompany (PENDING_VERIFICATION -> ACTIVE).
 * Every row gets a ClinicalVerificationEvent with action TEST_BULK_VERIFY so the shortcut is visible in the audit trail.
 * It does NOT invent registration numbers, label photos or doses. Do not run against production.
 */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const apply = process.argv.includes('--apply');
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  const { toDewormContent } = await import('../src/modules/deworming/rule.service.js');
  const { toRuleContent } = await import('../src/modules/vaccination/rule.service.js');
  const { checkDewormTransition } = await import('../src/modules/deworming/deworming.rules.js');
  const { checkTransition, scopesOverlap } = await import('../src/modules/vaccination/rule.rules.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  const now = new Date();

  const fa = await prisma.clinicalReviewer.findFirst({ where: { role: 'FINAL_APPROVER', isActive: true }, orderBy: { createdAt: 'asc' } });
  if (!fa) { console.log('No FINAL_APPROVER found. Run db:grant:reviewer first.'); await disconnectPrisma(); return; }
  const actor = fa.userId;
  console.log(`${apply ? 'APPLY' : 'DRY RUN'} — actor (FINAL_APPROVER) = ${actor}\n`);

  const audit: Array<{ domain: string; entityType: string; entityId: string; entityLabel: string; action: string; actorUserId: string; actorRole: string; note: string }> = [];
  const log = (domain: string, entityType: string, id: string, label: string) =>
    audit.push({ domain, entityType, entityId: id, entityLabel: label, action: 'TEST_BULK_VERIFY', actorUserId: actor, actorRole: 'FINAL_APPROVER', note: 'Test-environment bulk verification (shortcut, not a clinical sign-off).' });

  // ── products ──
  const dp = await prisma.dewormProduct.findMany({ where: { verification: 'UNVERIFIED' }, select: { id: true, brandNameEn: true, registrationNumber: true, registrationExpiry: true } });
  const vp = await prisma.vaccineProduct.findMany({ where: { verification: 'UNVERIFIED' }, select: { id: true, brandNameEn: true, registrationNumber: true, registrationExpiry: true } });
  const noReg = (r: { registrationNumber: string | null; registrationExpiry: Date | null }) => !r.registrationNumber || !r.registrationExpiry;
  const expired = (r: { registrationExpiry: Date | null }) => !!r.registrationExpiry && r.registrationExpiry < now;
  console.log(`Deworm products to verify: ${dp.length}  (no registration data: ${dp.filter(noReg).length}, expired: ${dp.filter(expired).length})`);
  console.log(`Vaccine products to verify: ${vp.length}  (no registration data: ${vp.filter(noReg).length}, expired: ${vp.filter(expired).length})`);
  dp.forEach((p) => log('DEWORMING', 'PRODUCT', p.id, p.brandNameEn));
  vp.forEach((p) => log('VACCINE', 'PRODUCT', p.id, p.brandNameEn));

  // ── companies ──
  const companies = await prisma.vetCompany.findMany({ where: { status: 'PENDING_VERIFICATION' }, select: { id: true } });
  console.log(`Companies PENDING_VERIFICATION -> ACTIVE: ${companies.length}`);

  // ── deworm rules ──
  const skipped: string[] = [];
  const dRules = await prisma.dewormRule.findMany({ include: { versions: { orderBy: { versionNo: 'desc' } } } });
  const dActivate: Array<{ id: string; ruleId: string; code: string; targetId: string; groups: string[]; sex: string }> = [];
  const activeD = await prisma.dewormRuleVersion.findMany({ where: { status: 'ACTIVE' }, include: { rule: { select: { targetId: true, code: true } } } });
  const placedD = activeD.map((a) => ({ targetId: a.rule.targetId, ruleId: a.ruleId, groupCodes: a.groupCodes, sex: a.sex }));
  for (const r of dRules) {
    if (r.versions.some((v) => v.status === 'ACTIVE')) continue;
    const v = r.versions.find((x) => x.status === 'DRAFT' || x.status === 'IN_REVIEW' || x.status === 'APPROVED');
    if (!v) continue;
    const chk = checkDewormTransition({ from: 'APPROVED', to: 'ACTIVE', content: toDewormContent(v as never), reviewerUserId: actor, actorUserId: actor });
    if (!chk.ok) { skipped.push(`deworm ${r.code} v${v.versionNo}: ${chk.code}${'issues' in chk && chk.issues ? ' — ' + chk.issues.map((i: { messageBn: string }) => i.messageBn).join('; ') : ''}`); continue; }
    const clash = placedD.find((o) => o.targetId === r.targetId && o.ruleId !== r.id && scopesOverlap({ groupCodes: v.groupCodes, sex: v.sex, effectiveFromKey: null, effectiveUntilKey: null } as never, { groupCodes: o.groupCodes, sex: o.sex, effectiveFromKey: null, effectiveUntilKey: null } as never));
    if (clash) { skipped.push(`deworm ${r.code} v${v.versionNo}: RULE_CONFLICT (same target and group as another active rule)`); continue; }
    placedD.push({ targetId: r.targetId, ruleId: r.id, groupCodes: v.groupCodes, sex: v.sex });
    dActivate.push({ id: v.id, ruleId: r.id, code: r.code, targetId: r.targetId, groups: v.groupCodes, sex: v.sex });
  }
  console.log(`Deworm rules to activate: ${dActivate.length}`);
  dActivate.forEach((x) => log('DEWORMING', 'RULE_VERSION', x.id, x.code));

  // ── vaccine rules ──
  const vRules = await prisma.vaccineRule.findMany({ include: { versions: { orderBy: { versionNo: 'desc' }, include: { catchUps: true } } } });
  const vActivate: Array<{ id: string; ruleId: string; code: string }> = [];
  const activeV = await prisma.vaccineRuleVersion.findMany({ where: { status: 'ACTIVE' }, include: { rule: { select: { diseaseId: true } } } });
  const placedV = activeV.map((a) => ({ diseaseId: a.rule.diseaseId, ruleId: a.ruleId, groupCodes: a.groupCodes, sex: a.sex }));
  for (const r of vRules) {
    if (r.versions.some((v) => v.status === 'ACTIVE')) continue;
    const v = r.versions.find((x) => x.status === 'DRAFT' || x.status === 'IN_REVIEW' || x.status === 'APPROVED');
    if (!v) continue;
    const chk = checkTransition({ from: 'APPROVED', to: 'ACTIVE', content: toRuleContent(v as never), reviewerUserId: actor, actorUserId: actor });
    if (!chk.ok) { skipped.push(`vaccine ${r.code} v${v.versionNo}: ${chk.code}${'issues' in chk && chk.issues ? ' — ' + chk.issues.map((i: { messageBn: string }) => i.messageBn).join('; ') : ''}`); continue; }
    const clash = placedV.find((o) => o.diseaseId === r.diseaseId && o.ruleId !== r.id && scopesOverlap({ groupCodes: v.groupCodes, sex: v.sex, effectiveFromKey: null, effectiveUntilKey: null } as never, { groupCodes: o.groupCodes, sex: o.sex, effectiveFromKey: null, effectiveUntilKey: null } as never));
    if (clash) { skipped.push(`vaccine ${r.code} v${v.versionNo}: RULE_CONFLICT (same disease and group as another active rule)`); continue; }
    placedV.push({ diseaseId: r.diseaseId, ruleId: r.id, groupCodes: v.groupCodes, sex: v.sex });
    vActivate.push({ id: v.id, ruleId: r.id, code: r.code });
  }
  console.log(`Vaccine rules to activate: ${vActivate.length}`);
  vActivate.forEach((x) => log('VACCINE', 'RULE_VERSION', x.id, x.code));

  if (skipped.length) { console.log(`\nSkipped rules (${skipped.length}) — need content fixes first:`); skipped.slice(0, 60).forEach((s) => console.log('  - ' + s)); if (skipped.length > 60) console.log(`  … and ${skipped.length - 60} more`); }

  if (!apply) { console.log('\nDry run only. Re-run with:  npm run test:bulk-verify -- --apply'); await disconnectPrisma(); return; }

  await prisma.$transaction(async (tx) => {
    await tx.dewormProduct.updateMany({ where: { id: { in: dp.map((p) => p.id) } }, data: { verification: 'VERIFIED', verifiedAt: now, verifiedByUserId: actor } });
    await tx.vaccineProduct.updateMany({ where: { id: { in: vp.map((p) => p.id) } }, data: { verification: 'VERIFIED', verifiedAt: now, verifiedByUserId: actor } });
    await tx.vetCompany.updateMany({ where: { id: { in: companies.map((c) => c.id) } }, data: { status: 'ACTIVE' } });
    for (const x of dActivate) {
      await tx.dewormRuleVersion.updateMany({ where: { ruleId: x.ruleId, status: 'ACTIVE' }, data: { status: 'SUPERSEDED' } });
      await tx.dewormRuleVersion.update({ where: { id: x.id }, data: { status: 'ACTIVE', activatedAt: now, reviewerUserId: actor, reviewedAt: now } });
    }
    for (const x of vActivate) {
      await tx.vaccineRuleVersion.updateMany({ where: { ruleId: x.ruleId, status: 'ACTIVE' }, data: { status: 'SUPERSEDED' } });
      await tx.vaccineRuleVersion.update({ where: { id: x.id }, data: { status: 'ACTIVE', activatedAt: now, reviewerUserId: actor, reviewedAt: now } });
    }
    await tx.clinicalVerificationEvent.createMany({ data: audit });
  }, { timeout: 120000 });
  console.log('\nDone. Restart the backend.');
  await disconnectPrisma();
}

main().catch((e) => { console.error(e); process.exit(1); });
