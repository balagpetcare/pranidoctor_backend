import { loadEnvironment } from '../src/shared/config/load-env.js';
import { prisma, disconnectPrisma } from '../src/compat/legacy-prisma.js';
import { healthSnapshotSchema, aiSnapshotSchema } from '../src/modules/partner-auth/legacy-service-review.rules.js';
import { aiServiceSnapshot, stageAiService, stageHealthServices } from '../src/modules/partner-auth/legacy-service-review.service.js';
import { readHwServices } from '../src/modules/partner-auth/partner-hw-services.service.js';

async function main() {
  loadEnvironment();
  const url = new URL(process.env['DATABASE_URL'] ?? 'postgresql://missing');
  const apply = process.argv.includes('--apply');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || process.env['NODE_ENV'] === 'production') {
    throw new Error('This staging utility is restricted to a local development database.');
  }
  const counts = { healthEligible: 0, aiEligible: 0, alreadyStaged: 0, invalid: 0, enterpriseLinked: 0, staged: 0 };
  for (const source of ['HEALTH_WORKER', 'AI_TECHNICIAN'] as const) {
    let cursor: string | undefined;
    for (;;) {
      const rows = source === 'HEALTH_WORKER'
        ? await prisma.healthWorkerProfile.findMany({ take: 200, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), orderBy: { id: 'asc' }, select: { id: true, servicesJson: true } })
        : await prisma.aiTechnicianService.findMany({ where: { status: { in: ['ACTIVE', 'PENDING_REVIEW'] } }, take: 200,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), orderBy: { id: 'asc' } });
      if (!rows.length) break;
      for (const row of rows) {
        cursor = row.id;
        const existing = await prisma.legacyProviderServiceReview.findUnique({ where: { source_sourceId: { source, sourceId: row.id } }, select: { id: true } });
        if (existing) { counts.alreadyStaged++; continue; }
        if ('servicesJson' in row) {
          const services = readHwServices(row.servicesJson);
          if (!services.length) continue;
          if (!healthSnapshotSchema.safeParse({ services }).success) { counts.invalid++; continue; }
          counts.healthEligible++;
          if (apply) { await prisma.$transaction(tx => stageHealthServices(tx, row.id, services, 'LEGACY_INVENTORY')); counts.staged++; }
        } else {
          const linked = await prisma.serviceInstance.findUnique({ where: { publishedAiTechnicianServiceId: row.id }, select: { id: true } });
          if (linked) { counts.enterpriseLinked++; continue; }
          if (!aiSnapshotSchema.safeParse(aiServiceSnapshot(row)).success) { counts.invalid++; continue; }
          counts.aiEligible++;
          if (apply) { await prisma.$transaction(tx => stageAiService(tx, row.id, {}, 'LEGACY_INVENTORY')); counts.staged++; }
        }
      }
    }
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...counts }, null, 2));
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Staging failed'); process.exitCode = 1; })
  .finally(() => disconnectPrisma());
