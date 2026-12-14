/** Approval queue: managers/workers propose, the owner decides, the server applies. */
import { createAnimalBodySchema } from '../../legacy/web/lib/animal-registry/schemas.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { keyFromInstant } from '../vaccination/flock-age.rules.js';
import { canDecide, summarizeRequest, validateStageChangePayload, REQUEST_KINDS, type RequestKind } from './change-request.rules.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import { setAnimalStage } from './stage.service.js';

type AnimalCreator = (customerId: string, body: ReturnType<typeof createAnimalBodySchema.parse>) => Promise<unknown>;
let animalCreator: AnimalCreator | null = null;
/** The legacy animal service is only resolvable inside the route build, so the route file hands it in. */
export function setAnimalCreator(fn: AnimalCreator): void {
  animalCreator = fn;
}

const NOT_FOUND = () => fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
const FORBIDDEN = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');

export async function createChangeRequest(customerId: string, farmId: string, input: { kind: string; animalId?: string | null | undefined; payload: unknown }) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'REQUEST_CHANGE')) return FORBIDDEN();
  if (!(REQUEST_KINDS as readonly string[]).includes(input.kind)) return fail(422, 'VALIDATION_ERROR', 'তথ্য সঠিক নয়');
  const kind = input.kind as RequestKind;
  const prisma = getPrisma();
  let payload: Record<string, unknown>;
  let animalId: string | null = null;
  if (kind === 'STAGE_CHANGE') {
    const p = validateStageChangePayload(input.payload);
    if (!p || !input.animalId) return fail(422, 'VALIDATION_ERROR', 'তথ্য সঠিক নয়');
    const an = await prisma.animal.findFirst({ where: { id: input.animalId, farmId, deletedAt: null }, select: { id: true } });
    if (!an) return fail(422, 'ANIMAL_NOT_FOUND', 'এই খামারে পশুটি নেই।');
    animalId = an.id;
    payload = { ...p };
  } else {
    const parsed = createAnimalBodySchema.safeParse({ ...(typeof input.payload === 'object' && input.payload ? input.payload : {}), farmId });
    if (!parsed.success) return fail(422, 'VALIDATION_ERROR', 'পশুর তথ্য সঠিক নয় (অন্তত একটি ছবি লাগবে)');
    payload = parsed.data as unknown as Record<string, unknown>;
  }
  const row = await prisma.farmChangeRequest.create({ data: { farmId, kind, animalId, payload: payload as object, requestedByCustomerId: customerId } });
  return ok({ id: row.id });
}

export async function listChangeRequests(customerId: string, farmId: string, status: string | undefined) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'VIEW_FARM')) return FORBIDDEN();
  const prisma = getPrisma();
  const rows = await prisma.farmChangeRequest.findMany({
    where: { farmId, ...(status ? { status } : {}), ...(a.role === 'OWNER' ? {} : { requestedByCustomerId: customerId }) },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  const animalIds = [...new Set(rows.map((r) => r.animalId).filter((x): x is string => !!x))];
  const animals = animalIds.length ? await prisma.animal.findMany({ where: { id: { in: animalIds } }, select: { id: true, name: true } }) : [];
  const names = new Map(animals.map((x) => [x.id, x.name ?? null]));
  return ok({
    role: a.role,
    requests: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      summary: summarizeRequest(r.kind, r.payload, r.animalId ? (names.get(r.animalId) ?? null) : null),
      decisionNote: r.decisionNote,
      createdOn: keyFromInstant(r.createdAt),
      mine: r.requestedByCustomerId === customerId,
    })),
  });
}

export async function decideChangeRequest(customerId: string, farmId: string, requestId: string, input: { approve: boolean; note?: string | null | undefined }) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'DECIDE_REQUEST')) return FORBIDDEN();
  const prisma = getPrisma();
  const req = await prisma.farmChangeRequest.findFirst({ where: { id: requestId, farmId } });
  if (!req) return fail(404, 'REQUEST_NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  if (!canDecide(req.status)) return fail(409, 'ALREADY_DECIDED', 'এই অনুরোধে সিদ্ধান্ত হয়ে গেছে।');
  if (input.approve) {
    // Apply first; if applying fails the request stays pending and the owner sees why.
    try {
      if (req.kind === 'STAGE_CHANGE') {
        const p = validateStageChangePayload(req.payload);
        if (!p || !req.animalId) return fail(422, 'VALIDATION_ERROR', 'অনুরোধের তথ্য সঠিক নয়');
        const r = await setAnimalStage(customerId, farmId, req.animalId, { stage: p.stage, note: p.note, source: 'OWNER' });
        if (!r.ok) return r;
      } else if (req.kind === 'ANIMAL_CREATE') {
        const parsed = createAnimalBodySchema.safeParse({ ...(req.payload as object), farmId });
        if (!parsed.success) return fail(422, 'VALIDATION_ERROR', 'পশুর তথ্য সঠিক নয়');
        if (!animalCreator) return fail(501, 'NOT_AVAILABLE', 'পশু যোগ এখন করা যাচ্ছে না।');
        await animalCreator(customerId, parsed.data);
      }
    } catch (e) {
      return fail(500, 'APPLY_FAILED', e instanceof Error ? e.message : 'প্রয়োগ করা যায়নি');
    }
  }
  await prisma.farmChangeRequest.update({
    where: { id: requestId },
    data: { status: input.approve ? 'APPROVED' : 'REJECTED', decidedByCustomerId: customerId, decidedAt: new Date(), decisionNote: input.note?.trim().slice(0, 200) || null },
  });
  return ok({ status: input.approve ? 'APPROVED' : 'REJECTED' });
}

export async function cancelChangeRequest(customerId: string, farmId: string, requestId: string) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  const r = await getPrisma().farmChangeRequest.updateMany({ where: { id: requestId, farmId, status: 'PENDING', requestedByCustomerId: customerId }, data: { status: 'CANCELLED' } });
  return r.count ? ok({ cancelled: true }) : fail(404, 'REQUEST_NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
}

export async function countPendingRequests(farmId: string): Promise<number> {
  return getPrisma().farmChangeRequest.count({ where: { farmId, status: 'PENDING' } });
}
