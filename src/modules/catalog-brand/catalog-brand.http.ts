import { requireAdminApiActor } from '../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../legacy/web/lib/api-response.js';
import { prisma } from '../../legacy/web/lib/prisma.js';
import { CatalogError } from '../catalog-product/catalog-product.service.js';
import { brandCreateSchema, brandListQuerySchema, brandMergeSchema, brandPatchSchema } from './catalog-brand.schemas.js';
import { brandOptions, createBrand, deleteBrand, getBrand, listBrands, mergeBrands, updateBrand } from './catalog-brand.service.js';

type Ctx = { params: Promise<Record<string, string>> };
type Actor = { id: string; email: string };

async function guard(): Promise<{ ok: true; actor: Actor } | { ok: false; response: Response }> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return { ok: false, response: auth.response };
  return { ok: true, actor: { id: auth.actor.id, email: auth.actor.email } };
}
const paramId = async (ctx: Ctx) => (await ctx.params)['id'] ?? null;
async function readJson(request: Request): Promise<{ ok: true; json: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, json: await request.json() };
  } catch {
    return { ok: false, response: jsonError('INVALID_JSON', 'Request body must be JSON', 400) };
  }
}
function fail(e: unknown, what: string): Response {
  if (e instanceof CatalogError) return jsonError(e.code, e.message, e.status);
  const code = (e as { code?: string })?.code;
  if (code === 'P2002') return jsonError('DUPLICATE', `${what} already exists`, 409);
  if (code === 'P2025') return jsonError('NOT_FOUND', `${what} not found`, 404);
  console.error(`[catalog-brand] ${what}`, e);
  return jsonError('SERVER_ERROR', `Could not save ${what.toLowerCase()}`, 500);
}
const invalid = (parsed: { error: { flatten: () => unknown } }) => jsonError('VALIDATION_ERROR', 'Invalid fields', 422, parsed.error.flatten());

export async function handleBrandsList(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const sp = new URL(request.url).searchParams;
  try {
    if (sp.get('options') === '1') return jsonOk(await brandOptions(prisma));
    const parsed = brandListQuerySchema.safeParse(Object.fromEntries(sp.entries()));
    if (!parsed.success) return invalid(parsed);
    return jsonOk(await listBrands(prisma, parsed.data));
  } catch (e) {
    return fail(e, 'Brands');
  }
}

export async function handleBrandCreate(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = brandCreateSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await createBrand(prisma, parsed.data, g.actor), { status: 201 });
  } catch (e) {
    return fail(e, 'Brand');
  }
}

export async function handleBrandDetail(_request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  const b = await getBrand(prisma, id);
  return b ? jsonOk(b) : jsonError('NOT_FOUND', 'Brand not found', 404);
}

export async function handleBrandPatch(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  if (!body.ok) return body.response;
  const parsed = brandPatchSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await updateBrand(prisma, id, parsed.data, g.actor));
  } catch (e) {
    return fail(e, 'Brand');
  }
}

export async function handleBrandDelete(_request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    await deleteBrand(prisma, id, g.actor);
    return jsonOk({ deleted: true });
  } catch (e) {
    return fail(e, 'Brand');
  }
}

export async function handleBrandMerge(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = brandMergeSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await mergeBrands(prisma, parsed.data.sourceId, parsed.data.targetId, g.actor));
  } catch (e) {
    return fail(e, 'Brand');
  }
}
