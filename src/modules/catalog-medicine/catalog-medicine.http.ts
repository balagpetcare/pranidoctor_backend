import { requireAdminApiActor } from '../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../legacy/web/lib/api-response.js';
import {
  companyBulkSchema,
  companyCreateSchema,
  companyListQuerySchema,
  companyPatchSchema,
  genericCreateSchema,
  genericListQuerySchema,
  genericUpdateSchema,
  medicineCreateSchema,
  medicineDetailsPatchSchema,
  medicinePatchSchema,
  parseListQuery,
  statusSchema,
} from './catalog-medicine.schemas.js';
import {
  bulkCompanies,
  createCompany,
  createGeneric,
  DuplicateGenericError,
  createMedicine,
  getCompany,
  getCompanyStats,
  getFacets,
  getGeneric,
  getGenericStats,
  getMedicine,
  listCompanies,
  listGenerics,
  listMedicines,
  setMedicineStatus,
  updateCompany,
  updateGeneric,
  updateMedicine,
  updateMedicineDetails,
} from './catalog-medicine.service.js';

type Ctx = { params: Promise<Record<string, string>> };

async function idOf(ctx: Ctx): Promise<string | null> {
  const id = (await ctx.params)['id'];
  return id ? id : null;
}

/** Parses a JSON body and validates it. Returns either the data or a ready error response. */
async function readBody<T>(request: Request, schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { flatten: () => unknown } } }): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return { ok: false, response: jsonError('INVALID_JSON', 'Request body must be JSON', 400) };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) return { ok: false, response: jsonError('VALIDATION_ERROR', 'Invalid fields', 422, parsed.error.flatten()) };
  return { ok: true, data: parsed.data };
}

const MISSING_TEXT = {
  generic: 'Generic not found',
  company: 'Company not found',
  medicine: 'Medicine not found',
} as const;

export async function handleList(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const parsed = parseListQuery(new URL(request.url).searchParams);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid query parameters', 422, parsed.error.flatten());
  try {
    return jsonOk(await listMedicines(parsed.data));
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load medicines', 500);
  }
}

export async function handleCreate(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const body = await readBody(request, medicineCreateSchema);
  if (!body.ok) return body.response;
  try {
    const result = await createMedicine(body.data);
    if (!result.ok) return jsonError('NOT_FOUND', MISSING_TEXT[result.missing], 404);
    return jsonOk(result.data, { status: 201 });
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to create medicine', 500);
  }
}

export async function handleDetail(_request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const id = await idOf(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  try {
    const data = await getMedicine(id);
    return data ? jsonOk(data) : jsonError('NOT_FOUND', 'Medicine not found', 404);
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load medicine', 500);
  }
}

export async function handleFacets(): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  try {
    return jsonOk(await getFacets());
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load filters', 500);
  }
}

export async function handleGenericPatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const id = await idOf(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  const body = await readBody(request, genericUpdateSchema);
  if (!body.ok) return body.response;
  try {
    const data = await updateGeneric(id, body.data);
    return data ? jsonOk(data) : jsonError('NOT_FOUND', 'Generic not found', 404);
  } catch (err) {
    if (err instanceof DuplicateGenericError) return jsonError('CONFLICT', 'A generic with this name already exists', 409);
    return jsonError('DATABASE_ERROR', 'Failed to save', 500);
  }
}

export async function handleMedicinePatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const id = await idOf(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  const body = await readBody(request, medicinePatchSchema);
  if (!body.ok) return body.response;
  try {
    const data = await updateMedicine(id, body.data);
    return data ? jsonOk(data) : jsonError('NOT_FOUND', 'Medicine not found', 404);
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to save', 500);
  }
}

/** Identity fields of a medicine (name, generic, company, form, category, origin, species, notes). */
export async function handleDetailsPatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const id = await idOf(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  const body = await readBody(request, medicineDetailsPatchSchema);
  if (!body.ok) return body.response;
  try {
    const result = await updateMedicineDetails(id, body.data);
    if (!result.ok) return jsonError('NOT_FOUND', MISSING_TEXT[result.missing], 404);
    return jsonOk(result.data);
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to save', 500);
  }
}

/** Workflow: activate, move to draft, or postpone (with an optional date and reason). */
export async function handleStatusPatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const id = await idOf(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  const body = await readBody(request, statusSchema);
  if (!body.ok) return body.response;
  try {
    const data = await setMedicineStatus(id, body.data);
    return data ? jsonOk(data) : jsonError('NOT_FOUND', 'Medicine not found', 404);
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to save', 500);
  }
}

export async function handleGenericList(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const parsed = genericListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid query parameters', 422, parsed.error.flatten());
  try {
    return jsonOk(await listGenerics(parsed.data));
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load generics', 500);
  }
}

export async function handleGenericCreate(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const body = await readBody(request, genericCreateSchema);
  if (!body.ok) return body.response;
  try {
    return jsonOk(await createGeneric(body.data), { status: 201 });
  } catch (err) {
    if (err instanceof DuplicateGenericError) return jsonError('CONFLICT', 'A generic with this name already exists', 409);
    return jsonError('DATABASE_ERROR', 'Failed to create generic', 500);
  }
}

export async function handleCompanyList(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const parsed = companyListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid query parameters', 422, parsed.error.flatten());
  try {
    return jsonOk(await listCompanies(parsed.data));
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load companies', 500);
  }
}

export async function handleCompanyCreate(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const body = await readBody(request, companyCreateSchema);
  if (!body.ok) return body.response;
  try {
    return jsonOk(await createCompany(body.data), { status: 201 });
  } catch (err) {
    // The name is unique: a clash is a user error, not a server fault.
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002') {
      return jsonError('CONFLICT', 'A company with this name already exists', 409);
    }
    return jsonError('DATABASE_ERROR', 'Failed to create company', 500);
  }
}

export async function handleCompanyPatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const id = await idOf(ctx);
  if (!id) return jsonError('NOT_FOUND', 'Not found', 404);
  const body = await readBody(request, companyPatchSchema);
  if (!body.ok) return body.response;
  try {
    const data = await updateCompany(id, body.data);
    return data ? jsonOk(data) : jsonError('NOT_FOUND', 'Company not found', 404);
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002') {
      return jsonError('CONFLICT', 'A company with this name already exists', 409);
    }
    return jsonError('DATABASE_ERROR', 'Failed to save', 500);
  }
}

export async function handleGenericStats(): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  try {
    return jsonOk(await getGenericStats());
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load generic stats', 500);
  }
}

export async function handleGenericDetail(_request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const id = await idOf(ctx);
  if (!id) return jsonError('NOT_FOUND', MISSING_TEXT.generic, 404);
  try {
    const data = await getGeneric(id);
    return data ? jsonOk(data) : jsonError('NOT_FOUND', MISSING_TEXT.generic, 404);
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load generic', 500);
  }
}

export async function handleCompanyStats(): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  try {
    return jsonOk(await getCompanyStats());
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load company stats', 500);
  }
}

export async function handleCompanyDetail(_request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const id = await idOf(ctx);
  if (!id) return jsonError('NOT_FOUND', MISSING_TEXT.company, 404);
  try {
    const data = await getCompany(id);
    return data ? jsonOk(data) : jsonError('NOT_FOUND', MISSING_TEXT.company, 404);
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load company', 500);
  }
}

export async function handleCompanyBulk(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor();
  if (!auth.ok) return auth.response;
  const body = await readBody(request, companyBulkSchema);
  if (!body.ok) return body.response;
  try {
    return jsonOk(await bulkCompanies(body.data));
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to update companies', 500);
  }
}
