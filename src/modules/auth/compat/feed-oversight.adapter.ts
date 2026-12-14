/**
 * Ration oversight API (admin panel today; the same handlers will serve the partner app's nutritionists):
 *   GET  /api/admin/feed-engine/oversight/summary
 *   GET  /api/admin/feed-engine/oversight/rations?q=&state=&purpose=&source=&page=&pageSize=
 *   GET  /api/admin/feed-engine/oversight/animals/:animalId
 *   GET  /api/admin/feed-engine/oversight/customers/:customerId
 *   GET  /api/admin/feed-engine/oversight/events?action=&animalId=&customerId=&actorKind=&from=&to=&q=&page=
 *   GET  /api/admin/feed-engine/oversight/events/export        (CSV)
 *   POST /api/admin/feed-engine/oversight/release              { animalId, reasonCode, noteBn, hours? }
 *   POST /api/admin/feed-engine/oversight/reinstate            { animalId, noteBn }
 *   POST /api/admin/feed-engine/oversight/note                 { animalId, noteBn }
 *
 * Every handler checks a PERMISSION (VIEW / ACT), never a role name, so a nutritionist role can be added in one place
 * (`oversightCan`) without touching the endpoints.
 */
import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { oversightCan, RELEASE_REASON_CODES, MAX_RELEASE_HOURS, EVENT_ACTION_CODES, type OversightPermission } from '../../feed-formulation/core/oversight.js';
import {
  addOversightNote,
  exportOversightEventsCsv,
  getAnimalOversight,
  getCustomerOversight,
  listOversightEvents,
  listOversightRations,
  oversightSummary,
  reinstateLock,
  releaseLockWithReason,
  type Actor,
  type EventFilters,
  type ListFilters,
  type OversightResult,
} from '../../feed-formulation/service/oversight.prisma.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };

async function guard(request: Request, permission: OversightPermission): Promise<{ ok: true; actor: Actor } | { ok: false; response: Response }> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a;
  if (!oversightCan(a.actor.role, permission)) {
    return { ok: false, response: jsonError('FORBIDDEN', permission === 'ACT' ? 'এই কাজের অনুমতি নেই (শুধু দেখার অনুমতি আছে)।' : 'এই পাতা দেখার অনুমতি নেই।', 403) };
  }
  return { ok: true, actor: { id: a.actor.id, label: a.actor.displayName?.trim() || a.actor.email } };
}

async function param(ctx: Ctx | undefined, key: string): Promise<string> {
  const p = await ctx?.params;
  return typeof p?.[key] === 'string' ? (p[key] as string) : '';
}

function respond<T>(r: OversightResult<T>): Response {
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

const bad = (detail?: unknown) => jsonError('VALIDATION_ERROR', 'ইনপুট ঠিক নেই', 422, detail === undefined ? undefined : { issues: detail });

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

const intOr = (v: string | null, d: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
};
const dateOf = (v: string | null): Date | undefined => {
  if (!v) return undefined;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t) : undefined;
};

function eventFilters(url: URL): EventFilters {
  const g = (k: string): string | undefined => url.searchParams.get(k)?.trim() || undefined;
  const action = g('action');
  return {
    action: action && (EVENT_ACTION_CODES as string[]).includes(action) ? action : undefined,
    animalId: g('animalId'),
    customerId: g('customerId'),
    actorUserId: g('actorUserId'),
    actorKind: g('actorKind'),
    from: dateOf(url.searchParams.get('from')),
    to: dateOf(url.searchParams.get('to')),
    q: g('q'),
    page: intOr(url.searchParams.get('page'), 1),
    pageSize: intOr(url.searchParams.get('pageSize'), 50),
  };
}

export async function handleOversightSummary(request: Request): Promise<Response> {
  const a = await guard(request, 'VIEW');
  if (!a.ok) return a.response;
  return jsonOk(await oversightSummary());
}

export async function handleOversightRations(request: Request): Promise<Response> {
  const a = await guard(request, 'VIEW');
  if (!a.ok) return a.response;
  const sp = new URL(request.url, 'http://localhost').searchParams;
  const state = sp.get('state');
  const source = sp.get('source');
  const filters: ListFilters = {
    q: sp.get('q')?.trim() || undefined,
    state: state === 'LOCKED' || state === 'RELEASED' || state === 'OPEN' || state === 'EMERGENCY' ? state : undefined,
    purpose: sp.get('purpose')?.trim() || undefined,
    source: source === 'FARMER' || source === 'SPECIALIST' ? source : undefined,
    page: intOr(sp.get('page'), 1),
    pageSize: intOr(sp.get('pageSize'), 25),
  };
  return jsonOk(await listOversightRations(filters));
}

export async function handleOversightAnimal(request: Request, ctx?: Ctx): Promise<Response> {
  const a = await guard(request, 'VIEW');
  if (!a.ok) return a.response;
  const id = await param(ctx, 'animalId');
  if (!id) return bad('animalId');
  return respond(await getAnimalOversight(id) as OversightResult<unknown>);
}

export async function handleOversightCustomer(request: Request, ctx?: Ctx): Promise<Response> {
  const a = await guard(request, 'VIEW');
  if (!a.ok) return a.response;
  const id = await param(ctx, 'customerId');
  if (!id) return bad('customerId');
  return respond(await getCustomerOversight(id) as OversightResult<unknown>);
}

export async function handleOversightEvents(request: Request): Promise<Response> {
  const a = await guard(request, 'VIEW');
  if (!a.ok) return a.response;
  return jsonOk(await listOversightEvents(eventFilters(new URL(request.url, 'http://localhost'))));
}

export async function handleOversightEventsExport(request: Request): Promise<Response> {
  const a = await guard(request, 'VIEW');
  if (!a.ok) return a.response;
  const csv = await exportOversightEventsCsv(eventFilters(new URL(request.url, 'http://localhost')));
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="ration-oversight-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}

const releaseSchema = z
  .object({
    animalId: z.string().min(1).max(64),
    reasonCode: z.enum(RELEASE_REASON_CODES),
    noteBn: z.string().trim().min(5).max(300),
    hours: z.number().int().min(1).max(MAX_RELEASE_HOURS).optional(),
  })
  .strict();

export async function handleOversightRelease(request: Request): Promise<Response> {
  const a = await guard(request, 'ACT');
  if (!a.ok) return a.response;
  const p = releaseSchema.safeParse(await body(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return respond(await releaseLockWithReason({ animalId: p.data.animalId, by: a.actor, reasonCode: p.data.reasonCode, noteBn: p.data.noteBn, hours: p.data.hours }));
}

const noteSchema = z.object({ animalId: z.string().min(1).max(64), noteBn: z.string().trim().min(3).max(500) }).strict();

export async function handleOversightReinstate(request: Request): Promise<Response> {
  const a = await guard(request, 'ACT');
  if (!a.ok) return a.response;
  const p = noteSchema.safeParse(await body(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return respond(await reinstateLock({ animalId: p.data.animalId, by: a.actor, noteBn: p.data.noteBn }));
}

export async function handleOversightNote(request: Request): Promise<Response> {
  const a = await guard(request, 'ACT');
  if (!a.ok) return a.response;
  const p = noteSchema.safeParse(await body(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return respond(await addOversightNote({ animalId: p.data.animalId, by: a.actor, noteBn: p.data.noteBn }));
}
