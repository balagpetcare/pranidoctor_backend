import { jsonError } from '../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../portal/portal-guard.js';
import { medicineUsage, semenUsage } from '../../portal/portal-data.service.js';
import { countRecentAccess, recordPortalAccess } from '../../portal/portal-audit.js';
import { EXPORT_LIMIT_PER_DAY } from '../../portal/aggregate-privacy.js';

const esc = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""')}"`;
const params = (request: Request) => { const u = new URL(request.url); return { from: u.searchParams.get('from') ?? undefined, to: u.searchParams.get('to') ?? undefined, groupBy: u.searchParams.get('groupBy') ?? undefined }; };
export async function handlePortalUsageExport(request: Request, dataset: 'MEDICINE_USAGE' | 'SEMEN_USAGE') {
  const g = await requirePortalActor(request, 'usage.export'); if (!g.ok) return g.response;
  if ((await countRecentAccess(g.actor.userId, 'EXPORT', 86_400_000)) >= EXPORT_LIMIT_PER_DAY) return jsonError('RATE_LIMITED', 'আজকের export সীমা পূর্ণ হয়েছে।', 429);
  const r = dataset === 'MEDICINE_USAGE' ? await medicineUsage(g.actor, request, params(request)) : await semenUsage(g.actor, request, params(request));
  if (!r.ok) return jsonError(r.code, r.message, r.status);
  const lines = [['dimension', 'value', 'count'], ...r.value.rows.flatMap((row) => Object.entries(row.key).map(([k, v]) => [k, v, row.suppressed || row.count === null ? '' : row.count]))];
  const csv = '\ufeff' + lines.map((x) => x.map(esc).join(',')).join('\r\n') + '\r\n';
  await recordPortalAccess({ userId: g.actor.userId, organizationId: g.actor.organization.id, kind: 'EXPORT', dataset, filters: params(request), rowCount: r.value.rows.length, request });
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${dataset.toLowerCase()}.csv"`, 'cache-control': 'no-store' } });
}
