/** Request plumbing shared by the admin directory APIs (customers, animals): sign-in, capability, envelope and errors. */
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import type { SupportActor } from '../../support/support-admin.service.js';
import { assertAdminCan, type ServiceInstanceAdminCapability } from '../permissions.registry.js';

export type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };
type Svc<T> = { ok: true; value: T } | { ok: false; status: number; code: string; message: string };

export async function run<T>(request: Request, capability: ServiceInstanceAdminCapability, work: (actor: SupportActor) => Promise<Svc<T>>): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const role = a.actor.role as string;
  if (role !== 'SUPPORT' && role !== 'ADMIN' && role !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403);
  const denied = assertAdminCan(a.actor, capability, request);
  if (denied) return denied as unknown as Response;
  try {
    const r = await work({ id: a.actor.id, role });
    return r.ok ? jsonOk(r.value) : jsonError(r.code, r.message, r.status);
  } catch (e) {
    console.error('[admin-directory]', e);
    return jsonError('DATABASE_ERROR', 'তথ্য লোড করা যায়নি।', 500);
  }
}

export async function param(ctx: Ctx | undefined, key: string): Promise<string> {
  return (await ctx?.params)?.[key] ?? '';
}
export const body = (request: Request): Promise<unknown> => request.json().catch(() => null);
/** Empty filters in the address mean "not set". */
export const query = (request: Request): Record<string, string> =>
  Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([, v]) => v !== ''));
