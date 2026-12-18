/**
 * HTTP adapter for farm operations (user app). Base: /api/mobile/farm-ops
 *   GET  my-farms                              farms where I am a member (not owner)
 *   GET  farms/:id/summary                     numbers for the quick-action buttons
 *   GET/PUT farms/:id/profile                  enterprise details
 *   GET/POST farms/:id/sheds, PUT farms/:id/sheds/:shedId, POST farms/:id/sheds/assign
 *   GET/POST farms/:id/members, DELETE farms/:id/members/:memberId
 *   GET farms/:id/animals                      animals with stage + suggested stage + counts
 *   POST farms/:id/animals/:animalId/stage     set stage; GET .../stage-history; DELETE .../stage-history/:eventId ("ভুল ছিল")
 *   POST farms/:id/stages/confirm              confirm suggested stages for animalIds
 *   GET/POST farms/:id/tasks, POST farms/:id/tasks/:taskId/done, DELETE farms/:id/tasks/:taskId
 */
import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import {
  assignAnimalsToShed,
  cancelTask,
  completeTask,
  createShed,
  createTask,
  farmSummary,
  getFarmProfile,
  inviteMember,
  listMemberFarms,
  listMembers,
  listSheds,
  listTasks,
  removeMember,
  saveFarmProfile,
  updateShed,
} from '../../farm-ops/farm-ops.service.js';
import { applyStageEvent, confirmSuggestions, hideStageEvent, listFarmAnimals, setAnimalStage, setAnimalSex, setStageMany, stageHistory } from '../../farm-ops/stage.service.js';
import { STAGE_EVENTS } from '../../farm-ops/stage.rules.js';
import { recordReproduction } from '../../farm-ops/reproduction.service.js';
import { todayKey } from '../../vaccination/flock-age.rules.js';
import { FEED_SOURCES, OWNERSHIP_VALUES, WATER_SOURCES } from '../../farm-ops/farm-ops.rules.js';

type Ctx = { params: Promise<Record<string, string>> };
type Flow = { ok: true; data: object } | { ok: false; httpStatus: number; code: string; message: string };

const bad = () => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
const out = (r: Flow, status = 200): Response => (r.ok ? jsonOk(r.data, { status }) : jsonError(r.code, r.message, r.httpStatus));

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

const profileSchema = z
  .object({
    capacityHead: z.number().int().min(0).max(100000).nullish(),
    ownership: z.enum(OWNERSHIP_VALUES).nullish(),
    licenseNo: z.string().trim().max(60).nullish(),
    waterSource: z.enum(WATER_SOURCES).nullish(),
    feedSource: z.enum(FEED_SOURCES).nullish(),
    note: z.string().trim().max(300).nullish(),
  })
  .strict();
const shedSchema = z.object({ name: z.string().trim().min(1).max(60), capacityHead: z.number().int().min(0).max(100000).nullish() }).strict();
const shedUpdateSchema = z.object({ name: z.string().trim().min(1).max(60).optional(), capacityHead: z.number().int().min(0).max(100000).nullish(), isActive: z.boolean().optional() }).strict();
const assignSchema = z.object({ shedId: z.string().min(1).max(64).nullable(), animalIds: z.array(z.string().min(1).max(64)).min(1).max(200) }).strict();
const inviteSchema = z.object({ phone: z.string().trim().min(6).max(20), displayName: z.string().trim().max(80).nullish(), role: z.enum(['MANAGER', 'WORKER', 'VET']) }).strict();
const taskSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    detail: z.string().trim().max(400).nullish(),
    dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    assignedToMemberId: z.string().min(1).max(64).nullish(),
    animalId: z.string().min(1).max(64).nullish(),
    shedId: z.string().min(1).max(64).nullish(),
  })
  .strict();

/** Auth + path ids in one step. */
async function start(request: Request, ctx: Ctx): Promise<{ customerId: string; p: Record<string, string> } | Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = await ctx.params;
  if (!p.id) return bad();
  return { customerId: auth.ctx.customerProfileId, p };
}
const isResp = (x: unknown): x is Response => x instanceof Response;

export async function handleMyFarms(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk({ farms: await listMemberFarms(auth.ctx.customerProfileId) });
}

export async function handleSummary(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await farmSummary(s.customerId, s.p.id!));
}

export async function handleProfileGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await getFarmProfile(s.customerId, s.p.id!));
}

export async function handleProfilePut(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = profileSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await saveFarmProfile(s.customerId, s.p.id!, parsed.data));
}

export async function handleShedsGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await listSheds(s.customerId, s.p.id!));
}

export async function handleShedsPost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = shedSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await createShed(s.customerId, s.p.id!, parsed.data), 201);
}

export async function handleShedPut(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = shedUpdateSchema.safeParse(await readJson(request));
  if (!parsed.success || !s.p.shedId) return bad();
  return out(await updateShed(s.customerId, s.p.id!, s.p.shedId, parsed.data));
}

export async function handleShedAssign(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = assignSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await assignAnimalsToShed(s.customerId, s.p.id!, parsed.data.shedId, parsed.data.animalIds));
}

export async function handleMembersGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await listMembers(s.customerId, s.p.id!));
}

export async function handleMembersPost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = inviteSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await inviteMember(s.customerId, s.p.id!, parsed.data), 201);
}

export async function handleMemberDelete(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.memberId) return bad();
  return out(await removeMember(s.customerId, s.p.id!, s.p.memberId));
}

export async function handleTasksGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await listTasks(s.customerId, s.p.id!));
}

export async function handleTasksPost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = taskSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await createTask(s.customerId, s.p.id!, parsed.data), 201);
}

export async function handleTaskDone(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.taskId) return bad();
  return out(await completeTask(s.customerId, s.p.id!, s.p.taskId));
}

export async function handleTaskDelete(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.taskId) return bad();
  return out(await cancelTask(s.customerId, s.p.id!, s.p.taskId));
}

const stageDetails = { date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), note: z.string().trim().max(200).nullish() };
const stageSchema = z.union([
  z.object({ stage: z.string().min(1).max(16), ...stageDetails }).strict(),
  z.object({ event: z.enum(STAGE_EVENTS), ...stageDetails }).strict(),
]);
const confirmSchema = z.object({ animalIds: z.array(z.string().min(1).max(64)).min(1).max(500) }).strict();

export async function handleFarmAnimals(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await listFarmAnimals(s.customerId, s.p.id!));
}

export async function handleStagePost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = stageSchema.safeParse(await readJson(request));
  if (!parsed.success || !s.p.animalId) return bad();
  if ('event' in parsed.data) {
    if (parsed.data.event === 'CALVED' || parsed.data.event === 'DRIED_OFF') {
      const date = parsed.data.date ?? todayKey();
      return out(await recordReproduction(s.customerId, s.p.id!, s.p.animalId, {
        event: parsed.data.event === 'CALVED' ? 'CALVED' : 'DRY_OFF', date,
        requestId: `stage:${parsed.data.event}:${date}`, note: parsed.data.note ?? undefined,
      }));
    }
    return out(await applyStageEvent(s.customerId, s.p.id!, s.p.animalId, parsed.data));
  }
  return out(await setAnimalStage(s.customerId, s.p.id!, s.p.animalId, parsed.data));
}

export async function handleStageConfirm(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = confirmSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await confirmSuggestions(s.customerId, s.p.id!, parsed.data.animalIds));
}

const bulkStageSchema = z.object({ animalIds: z.array(z.string().min(1)).min(1).max(300), stage: z.string().min(1).max(16) }).strict();

export async function handleStageBulk(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = bulkStageSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await setStageMany(s.customerId, s.p.id!, parsed.data.animalIds, parsed.data.stage));
}

export async function handleStageHistory(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.animalId) return bad();
  return out(await stageHistory(s.customerId, s.p.id!, s.p.animalId));
}

export async function handleStageEventDelete(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.animalId || !s.p.eventId) return bad();
  return out(await hideStageEvent(s.customerId, s.p.id!, s.p.animalId, s.p.eventId));
}

const sexSchema = z.object({ sex: z.enum(['MALE', 'FEMALE']) }).strict();

export async function handleAnimalSex(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.animalId) return bad();
  const parsed = sexSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await setAnimalSex(s.customerId, s.p.id!, s.p.animalId, parsed.data.sex));
}
