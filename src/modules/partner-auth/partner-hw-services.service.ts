import { healthSnapshotSchema } from './legacy-service-review.rules.js';
import { stageHealthServices } from './legacy-service-review.service.js';
import type { AreaResult } from './partner-area.service.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { guardFields, type GuardOutcome } from '../contact-guard/service.js';

export interface HwService { code: string; name: string; feeBdt: number | null; active: boolean; description?: string }
/** Input shape tolerant of explicit `undefined` (exactOptionalPropertyTypes). */
export type HwServiceInput = { [K in keyof HwService]?: HwService[K] | undefined };
export const MAX_HW_SERVICES = 20;

/** Starter suggestions the app offers as one-tap chips. */
export const HW_SERVICE_SUGGESTIONS = ['ইনজেকশন', 'স্যালাইন', 'কৃমিনাশক', 'টিকা প্রদান', 'ক্ষত ড্রেসিং', 'প্রাথমিক চিকিৎসা', 'গবাদি পশুর ওজন/স্বাস্থ্য পরীক্ষা'];

const fail = (httpStatus: number, code: string, message: string): AreaResult<never> => ({ ok: false, httpStatus, code, message });

export function normalizeHwServices(list: HwServiceInput[]): { ok: true; value: HwService[] } | { ok: false; message: string } {
  if (list.length > MAX_HW_SERVICES) return { ok: false, message: `সর্বোচ্চ ${MAX_HW_SERVICES}টি সেবা দেওয়া যাবে।` };
  const seen = new Set<string>();
  const out: HwService[] = [];
  for (const [i, it] of list.entries()) {
    const name = (it.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) return { ok: false, message: 'সেবার নাম দিন।' };
    if (seen.has(name.toLowerCase())) return { ok: false, message: `"${name}" দুইবার দেওয়া হয়েছে।` };
    seen.add(name.toLowerCase());
    const fee = it.feeBdt ?? null;
    if (fee !== null && (!Number.isFinite(fee) || fee < 0 || fee > 100000)) return { ok: false, message: 'ফি সঠিক নয়।' };
    if ((it.description?.length ?? 0) > 1000) return { ok: false, message: 'সেবার বিবরণ অনেক বড়।' };
    out.push({ code: (it.code ?? `svc-${i + 1}`).slice(0, 40), name, feeBdt: fee, active: it.active ?? true,
      ...(it.description ? { description: it.description.trim() } : {}) });
  }
  return { ok: true, value: out };
}

export function readHwServices(json: unknown): HwService[] {
  const raw = json && typeof json === 'object' ? (json as { services?: unknown }).services : null;
  if (!Array.isArray(raw)) return [];
  const out: HwService[] = [];
  for (const [i, v] of raw.entries()) {
    if (typeof v === 'string') out.push({ code: `svc-${i + 1}`, name: v, feeBdt: null, active: true });
    else if (v && typeof v === 'object' && typeof (v as HwService).name === 'string') {
      const o = v as Partial<HwService>;
      out.push({ code: o.code ?? `svc-${i + 1}`, name: o.name!, feeBdt: typeof o.feeBdt === 'number' ? o.feeBdt : null, active: o.active !== false,
        ...(typeof o.description === 'string' ? { description: o.description } : {}) });
    }
  }
  return out;
}

interface HwServicesView { services: HwService[]; suggestions: string[]; maxServices: number; reviewStatus?: 'PENDING' | 'APPROVED' | 'REJECTED'; reviewNote?: string | null }
export async function getHwServices(userId: string): Promise<AreaResult<HwServicesView>> {
  const row = await getPrisma().healthWorkerProfile.findUnique({ where: { userId }, select: { id: true, servicesJson: true } });
  if (!row) return fail(409, 'NO_PROFILE', 'প্রাণী স্বাস্থ্যকর্মী হিসেবে আগে আবেদন করুন।');
  const review = await getPrisma().legacyProviderServiceReview.findUnique({ where: { source_sourceId: { source: 'HEALTH_WORKER', sourceId: row.id } } });
  const draft = review && review.status !== 'APPROVED' ? healthSnapshotSchema.safeParse(review.payload) : null;
  const services = draft?.success ? draft.data.services.map(({ description, ...s }) => ({ ...s, ...(description === undefined ? {} : { description }) })) : readHwServices(row.servicesJson);
  return { ok: true, data: { services, suggestions: HW_SERVICE_SUGGESTIONS, maxServices: MAX_HW_SERVICES,
    ...(review ? { reviewStatus: review.status, reviewNote: review.note } : {}) } };
}

export async function saveHwServices(userId: string, list: HwServiceInput[]): Promise<{ result: AreaResult<HwServicesView> } | { blocked: GuardOutcome }> {
  const row = await getPrisma().healthWorkerProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!row) return { result: fail(409, 'NO_PROFILE', 'প্রাণী স্বাস্থ্যকর্মী হিসেবে আগে আবেদন করুন।') };
  const n = normalizeHwServices(list);
  if (!n.ok) return { result: fail(422, 'INVALID_SERVICES', n.message) };
  const blocked = await guardFields(userId, 'PARTNER_SERVICE', { services: n.value.map((s) => ({ name: s.name, description: s.description })) }, { entityType: 'HealthWorkerProfile', entityId: row.id });
  if (blocked) return { blocked };
  await getPrisma().$transaction(tx => stageHealthServices(tx, row.id, n.value, 'PARTNER_SUBMISSION'));
  return { result: await getHwServices(userId) };
}
