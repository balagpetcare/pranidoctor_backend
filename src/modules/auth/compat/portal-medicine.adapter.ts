import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../portal/portal-guard.js';
import { createMedicineReport, medicineProducts, medicineProfile, medicineReports, respondMedicineReport, submitMedicineProduct } from '../../portal/medicine.service.js';

async function body(request: Request): Promise<unknown> { try { return await request.json(); } catch { return null; } }
const params = (request: Request) => new URL(request.url).pathname.split('/').filter(Boolean);
const result = (r: { ok: boolean; value?: unknown; status?: number; code?: string; message?: string }) => r.ok ? jsonOk(r.value) : jsonError(r.code ?? 'ERROR', r.message ?? 'Error', r.status ?? 400);
export async function handlePortalMedicineProfile(request: Request) { const g = await requirePortalActor(request, 'dashboard.view'); return g.ok ? result(await medicineProfile(g.actor)) : g.response; }
export async function handlePortalMedicineProducts(request: Request) { const g = await requirePortalActor(request, request.method === 'POST' ? 'portal.write' : 'dashboard.view'); return g.ok ? result(request.method === 'POST' ? await submitMedicineProduct(g.actor, await body(request), request) : await medicineProducts(g.actor)) : g.response; }
export async function handlePortalMedicineReports(request: Request) { const g = await requirePortalActor(request, 'dashboard.view'); return g.ok ? result(await medicineReports(g.actor)) : g.response; }
export async function handlePortalMedicineReportCreate(request: Request) { const g = await requirePortalActor(request, 'portal.write'); return g.ok ? result(await createMedicineReport(g.actor, await body(request), request)) : g.response; }
export async function handlePortalMedicineReportRespond(request: Request) { const g = await requirePortalActor(request, 'portal.write'); const id = params(request).at(-2) ?? ''; const input = await body(request) as { response?: string } | null; return g.ok ? result(await respondMedicineReport(g.actor, id, input?.response ?? '', request)) : g.response; }
