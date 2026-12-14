/** Read-only: shows why a rule version fails ACTIVATE with CONTENT_CHANGED. Usage: npm run rule:check -- <ruleVersionId> */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const id = process.argv[2];
  if (!id) { console.log('Usage: npm run rule:check -- <ruleVersionId>'); return; }
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  const { toDewormContent } = await import('../src/modules/deworming/rule.service.js');
  const { hashRuleContent } = await import('../src/modules/deworming/deworm.verification.rules.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  const v = await prisma.dewormRuleVersion.findUnique({ where: { id }, include: { rule: { select: { code: true } } } });
  if (!v) { console.log('not found'); await disconnectPrisma(); return; }
  const now = hashRuleContent(toDewormContent(v as never));
  console.log(`rule ${v.rule.code} v${v.versionNo}  status=${v.status}`);
  console.log(`vetReviewedAt=${v.vetReviewedAt?.toISOString() ?? 'null'}  updatedAt=${v.updatedAt.toISOString()}`);
  console.log(`storedHash=${v.vetReviewHash ?? 'null'}`);
  console.log(`currentHash=${now}`);
  console.log(now === v.vetReviewHash ? 'MATCH' : v.vetReviewHash ? 'MISMATCH (content changed after vet review)' : 'NO STORED HASH (approved without vet review)');
  const ev = await prisma.clinicalVerificationEvent.findMany({
    where: { entityType: 'RULE_VERSION', entityId: id }, orderBy: { createdAt: 'asc' },
    select: { action: true, actorRole: true, createdAt: true },
  });
  for (const e of ev) console.log(`${e.createdAt.toISOString()}  ${e.action.padEnd(14)} ${e.actorRole ?? ""}`);
  await disconnectPrisma();
}

main().catch((e) => { console.error(e); process.exit(1); });
