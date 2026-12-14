import type { ImportProduct } from './catalog-product.schemas.js';
import { requireAdminApiActor } from '../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../legacy/web/lib/api-response.js';
import { prisma } from '../../legacy/web/lib/prisma.js';
import {
  auditQuerySchema,
  bulkBodySchema,
  suggestQuerySchema,
  categoryInputSchema,
  categoryPatchSchema,
  imageInputSchema,
  imagePatchSchema,
  imageReorderSchema,
  importBodySchema,
  importCsvBodySchema,
  parseListQuery,
  productCreateSchema,
  productPatchSchema,
  sourceInputSchema,
  sourcePatchSchema,
  variantInputSchema,
  variantPatchSchema,
} from './catalog-product.schemas.js';
import {
  CatalogError,
  addImage,
  addSource,
  addVariant,
  createCategory,
  createProduct,
  deleteCategory,
  deleteImage,
  deleteProduct,
  deleteSource,
  deleteVariant,
  bulkProducts,
  getAnalytics,
  getCatalogStats,
  listAudit,
  suggest,
  getMeta,
  getProduct,
  importProducts,
  importRowsFromCsv,
  latestAudit,
  listProducts,
  reorderImages,
  updateCategory,
  updateImage,
  updateProduct,
  updateSource,
  updateVariant,
  type Actor,
} from './catalog-product.service.js';

type Ctx = { params: Promise<Record<string, string>> };

async function guard(): Promise<{ ok: true; actor: Actor } | { ok: false; response: Response }> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return { ok: false, response: auth.response };
  return { ok: true, actor: { id: auth.actor.id, email: auth.actor.email } };
}

async function paramId(ctx: Ctx): Promise<string | null> {
  return (await ctx.params)['id'] ?? null;
}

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
  if (code === 'P2002') return jsonError('DUPLICATE', `${what} already exists (code or URL is taken)`, 409);
  if (code === 'P2025') return jsonError('NOT_FOUND', `${what} not found`, 404);
  console.error(`[catalog-product] ${what}`, e);
  return jsonError('SERVER_ERROR', `Could not save ${what.toLowerCase()}`, 500);
}

function invalid(parsed: { error: { flatten: () => unknown } }): Response {
  return jsonError('VALIDATION_ERROR', 'Invalid fields', 422, parsed.error.flatten());
}

// ── Products ──
export async function handleProductsList(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const parsed = parseListQuery(new URL(request.url).searchParams);
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await listProducts(prisma, parsed.data));
  } catch (e) {
    return fail(e, 'Products');
  }
}

export async function handleProductCreate(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = productCreateSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await createProduct(prisma, parsed.data, g.actor), { status: 201 });
  } catch (e) {
    return fail(e, 'Product');
  }
}

export async function handleProductDetail(_request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  const p = await getProduct(prisma, id);
  if (!p) return jsonError('NOT_FOUND', 'Product not found', 404);
  return jsonOk({ ...p, audit: await latestAudit(prisma, id) });
}

export async function handleProductPatch(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = productPatchSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await updateProduct(prisma, id, parsed.data, g.actor));
  } catch (e) {
    return fail(e, 'Product');
  }
}

export async function handleProductDelete(_request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    await deleteProduct(prisma, id, g.actor);
    return jsonOk({ deleted: true });
  } catch (e) {
    return fail(e, 'Product');
  }
}

// ── Variants ──
export async function handleVariantCreate(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = variantInputSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    return jsonOk(await addVariant(prisma, id, parsed.data, g.actor), { status: 201 });
  } catch (e) {
    return fail(e, 'Variant');
  }
}

export async function handleVariantPatch(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = variantPatchSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    return jsonOk(await updateVariant(prisma, id, parsed.data, g.actor));
  } catch (e) {
    return fail(e, 'Variant');
  }
}

export async function handleVariantDelete(_request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    await deleteVariant(prisma, id, g.actor);
    return jsonOk({ deleted: true });
  } catch (e) {
    return fail(e, 'Variant');
  }
}

// ── Sources (site links and prices) ──
export async function handleSourceCreate(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = sourceInputSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    return jsonOk(await addSource(prisma, id, parsed.data, g.actor), { status: 201 });
  } catch (e) {
    return fail(e, 'Source link');
  }
}

export async function handleSourcePatch(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = sourcePatchSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    return jsonOk(await updateSource(prisma, id, parsed.data, g.actor));
  } catch (e) {
    return fail(e, 'Source link');
  }
}

export async function handleSourceDelete(_request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    await deleteSource(prisma, id, g.actor);
    return jsonOk({ deleted: true });
  } catch (e) {
    return fail(e, 'Source link');
  }
}

// ── Images ──
export async function handleImageCreate(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = imageInputSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    return jsonOk(await addImage(prisma, id, parsed.data, g.actor), { status: 201 });
  } catch (e) {
    return fail(e, 'Image');
  }
}

export async function handleImageReorder(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = imageReorderSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    await reorderImages(prisma, id, parsed.data.ids, g.actor);
    return jsonOk({ ok: true });
  } catch (e) {
    return fail(e, 'Image order');
  }
}

export async function handleImagePatch(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = imagePatchSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    return jsonOk(await updateImage(prisma, id, parsed.data, g.actor));
  } catch (e) {
    return fail(e, 'Image');
  }
}

export async function handleImageDelete(_request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    await deleteImage(prisma, id, g.actor);
    return jsonOk({ deleted: true });
  } catch (e) {
    return fail(e, 'Image');
  }
}

// ── Categories ──
export async function handleCategoriesList(): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  try {
    return jsonOk(await getMeta(prisma));
  } catch (e) {
    return fail(e, 'Categories');
  }
}

export async function handleCategoryCreate(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = categoryInputSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await createCategory(prisma, parsed.data, g.actor), { status: 201 });
  } catch (e) {
    return fail(e, 'Category');
  }
}

export async function handleCategoryPatch(request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = categoryPatchSchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    return jsonOk(await updateCategory(prisma, id, parsed.data, g.actor));
  } catch (e) {
    return fail(e, 'Category');
  }
}

export async function handleCategoryDelete(_request: Request, ctx: Ctx): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const id = await paramId(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    await deleteCategory(prisma, id, g.actor);
    return jsonOk({ deleted: true });
  } catch (e) {
    return fail(e, 'Category');
  }
}

// ── Import (JSON rows, or CSV text). dryRun defaults to true: preview first, then apply. ──
export async function handleImport(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = importBodySchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  try {
    const res = await importProducts(prisma, parsed.data.products as ImportProduct[], { dryRun: parsed.data.dryRun, actor: g.actor });
    return jsonOk(res);
  } catch (e) {
    return fail(e, 'Import');
  }
}

export async function handleImportCsv(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = importCsvBodySchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  const { rows, errors } = importRowsFromCsv(parsed.data.csv);
  if (errors.length && rows.length === 0) return jsonError('CSV_INVALID', errors[0]?.message ?? 'Invalid CSV', 422, { errors });
  if (rows.length > 500) return jsonError('TOO_MANY_ROWS', 'Upload at most 500 products at a time', 422);
  try {
    const res = await importProducts(prisma, rows, { dryRun: parsed.data.dryRun, actor: g.actor });
    return jsonOk({ ...res, errors: [...errors, ...res.errors], productsInFile: rows.length });
  } catch (e) {
    return fail(e, 'Import');
  }
}

export async function handleProductStats(_request: Request, _ctx: Ctx) {
  const g = await guard();
  if (!g.ok) return g.response;
  try {
    return jsonOk(await getCatalogStats(prisma));
  } catch (e) {
    return fail(e, 'Stats');
  }
}

export async function handleProductSuggest(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const parsed = suggestQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!parsed.success) return jsonOk({ products: [], productTotal: 0, brands: [], categories: [] });
  try {
    return jsonOk(await suggest(prisma, parsed.data.q));
  } catch (e) {
    return fail(e, 'Search');
  }
}

export async function handleProductBulk(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = bulkBodySchema.safeParse(body.json);
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await bulkProducts(prisma, parsed.data, g.actor));
  } catch (e) {
    return fail(e, 'Products');
  }
}

export async function handleProductAnalytics(_request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  try {
    return jsonOk(await getAnalytics(prisma));
  } catch (e) {
    return fail(e, 'Analytics');
  }
}

export async function handleProductAudit(request: Request): Promise<Response> {
  const g = await guard();
  if (!g.ok) return g.response;
  const parsed = auditQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!parsed.success) return invalid(parsed);
  try {
    return jsonOk(await listAudit(prisma, parsed.data));
  } catch (e) {
    return fail(e, 'Activity');
  }
}
