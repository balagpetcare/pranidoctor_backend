import { getPrisma } from '../../shared/database/prisma.js';
import { getAnimalCarePlan } from '../care-plan/care-plan.service.js';
import { fail, ok } from '../service-flow/result.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';

/** Page the existing coordinator output. Only published task summaries leave this service. */
export async function farmCareSchedule(customerId: string, farmId: string, cursor?: string) {
  const access = await resolveAccess(customerId, farmId);
  if (!access || !can(access.role, 'VIEW_FARM')) return fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
  const rows = await getPrisma().animal.findMany({
    where: { farmId, status: 'ACTIVE', deletedAt: null, ...(cursor ? { id: { gt: cursor } } : {}) },
    orderBy: { id: 'asc' }, take: 21, select: { id: true, ownerId: true, name: true, tagNumber: true },
  });
  const page = rows.slice(0, 20);
  const tasks: { id: string; animalId: string; name: string | null; tagNumber: string | null; kind: string; titleBn: string; dueKey: string; state: string }[] = [];
  let unavailable = 0;
  // Bound concurrent coordinator calls and avoid computing the entire herd in one request.
  for (let i = 0; i < page.length; i += 4) {
    await Promise.all(page.slice(i, i + 4).map(async (animal) => {
      const result = await getAnimalCarePlan(animal.ownerId, animal.id);
      if (!result.ok) { unavailable++; return; }
      if (result.data.setup.some((s) => s.engine !== 'FEED' && s.status !== 'ACTIVE')) unavailable++;
      for (const bucket of result.data.buckets) for (const task of bucket.tasks) {
        if ((task.kind === 'VACCINE' || task.kind === 'DEWORM') && task.state !== 'DONE') {
          tasks.push({ id: task.id, animalId: animal.id, name: animal.name, tagNumber: animal.tagNumber,
            kind: task.kind, titleBn: task.titleBn, dueKey: task.dueKey, state: task.state });
        }
      }
    }));
  }
  tasks.sort((a, b) => a.dueKey.localeCompare(b.dueKey) || a.animalId.localeCompare(b.animalId));
  return ok({ tasks, inspected: page.length, unavailable, nextCursor: rows.length > 20 ? page[19]!.id : null });
}
