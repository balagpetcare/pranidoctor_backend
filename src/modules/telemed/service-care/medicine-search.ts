/**
 * Medicine suggestions for the doctor's prescription: names come from the admin-managed medicine catalogue,
 * and the doctor's own earlier prescriptions supply ready-made dose / route / frequency / duration.
 *
 * Search scope (`by`): `all` matches brand, display name, generic / composition and indication;
 * `name`, `generic` and `indication` restrict the match to one of them.
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { z } from 'zod';
import { getPrisma } from '../../../shared/database/prisma.js';

export type MedicineSearchBy = 'all' | 'name' | 'generic' | 'indication';

export type MedicineSuggestion = {
  id: string | null;
  name: string;
  generic: string | null;
  form: string | null;
  /** The manufacturer/company, when the catalogue row has one (R1 shows it in the picker). */
  manufacturer: string | null;
  strengths: string[];
  /** Each catalogue variant with its strength and pack, so the doctor sees every presentation. */
  variants: { strength: string | null; pack: string | null }[];
  /** A short indication snippet from the generic reference, when one exists. */
  indication: string | null;
  withdrawalMilkDays: number | null;
  withdrawalMeatDays: number | null;
  prescriptionRequired: boolean | null;
  note: string | null;
  /** The doctor's most recent use of this medicine, if any. */
  lastUsed: { dose: string; route: string; frequency: string; durationDays: number } | null;
};

type UsedMedicine = { name?: string; form?: string; dose?: string; route?: string; frequency?: string; durationDays?: number };

const INDICATION_SNIPPET = 160;
const MAX_VARIANTS = 12;

export function parseSearchBy(v: unknown): MedicineSearchBy {
  return v === 'name' || v === 'generic' || v === 'indication' ? v : 'all';
}

/** Relevance of a name for a query: exact < starts-with < word start < contains. */
export function rankName(query: string, ...names: string[]): number {
  const q = query.trim().toLowerCase();
  let best = 9;
  for (const raw of names) {
    const n = raw.toLowerCase();
    if (n === q) best = Math.min(best, 0);
    else if (n.startsWith(q)) best = Math.min(best, 1);
    else if (n.includes(` ${q}`)) best = Math.min(best, 2);
    else if (n.includes(q)) best = Math.min(best, 3);
  }
  return best;
}

async function recentUse(doctorUserId: string): Promise<UsedMedicine[]> {
  const rows = await getPrisma().telemedPrescription.findMany({
    where: { doctorUserId, status: { in: ['SUBMITTED', 'SUPERSEDED'] } },
    orderBy: { submittedAt: 'desc' },
    take: 30,
    select: { data: true },
  });
  const out: UsedMedicine[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const meds = ((r.data ?? {}) as { medicines?: UsedMedicine[] }).medicines;
    for (const m of Array.isArray(meds) ? meds : []) {
      const key = (m.name ?? '').trim().toLowerCase();
      if (!key || seen.has(key) || !m.dose || !m.route || !m.frequency || !m.durationDays) continue;
      seen.add(key);
      out.push(m);
    }
  }
  return out;
}

const toLast = (m: UsedMedicine | undefined): MedicineSuggestion['lastUsed'] =>
  m && m.dose && m.route && m.frequency && m.durationDays ? { dose: m.dose, route: m.route, frequency: m.frequency, durationDays: m.durationDays } : null;

/** Generic ids whose reference indications mention the query. Reads only the `indications` text of each component. */
async function genericIdsByIndication(q: string): Promise<string[]> {
  const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
  const pattern = `%${escaped}%`;
  const rows = await getPrisma().$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT DISTINCT g."id"
    FROM "CatalogMedicineGeneric" g,
         jsonb_array_elements(
           CASE WHEN jsonb_typeof(g."refComponents") = 'array' THEN g."refComponents" ELSE '[]'::jsonb END
         ) AS c
    WHERE c->>'indications' ILIKE ${pattern}
    LIMIT 200`);
  return rows.map((r) => r.id);
}

function indicationSnippet(refComponents: unknown): string | null {
  if (!Array.isArray(refComponents)) return null;
  for (const c of refComponents) {
    const text = (c as { indications?: unknown })?.indications;
    if (typeof text === 'string' && text.trim()) {
      const t = text.trim().replace(/\s+/g, ' ');
      return t.length > INDICATION_SNIPPET ? `${t.slice(0, INDICATION_SNIPPET).trimEnd()}…` : t;
    }
  }
  return null;
}

export async function searchMedicines(doctorUserId: string, rawQuery: string, by: MedicineSearchBy = 'all'): Promise<{ items: MedicineSuggestion[] }> {
  const prisma = getPrisma();
  const isDoctor = await prisma.doctorProfile.findUnique({ where: { userId: doctorUserId }, select: { userId: true } });
  if (!isDoctor) return { items: [] };
  const recent = await recentUse(doctorUserId);
  const q = rawQuery.trim().slice(0, 60);

  // No query: the doctor's own frequently reused medicines, ready to add.
  if (q.length < 2) {
    return {
      items: recent.slice(0, 12).map((m) => ({
        id: null,
        name: m.name ?? '',
        generic: null,
        form: m.form ?? null,
        manufacturer: null,
        strengths: [],
        variants: [],
        indication: null,
        withdrawalMilkDays: null,
        withdrawalMeatDays: null,
        prescriptionRequired: null,
        note: null,
        lastUsed: toLast(m),
      })),
    };
  }

  const contains = { contains: q, mode: 'insensitive' as const };
  const indicationIds = by === 'indication' || by === 'all' ? await genericIdsByIndication(q) : [];
  const clauses: Prisma.CatalogMedicineWhereInput[] = [];
  if (by === 'all' || by === 'name') clauses.push({ brandName: contains }, { displayName: contains });
  if (by === 'all' || by === 'generic') clauses.push({ generic: { is: { name: contains } } });
  if (indicationIds.length) clauses.push({ genericId: { in: indicationIds } });
  if (clauses.length === 0) return { items: [] };

  const rows = await prisma.catalogMedicine.findMany({
    where: { isActive: true, reviewStatus: 'ACTIVE', OR: clauses },
    take: 60,
    select: {
      id: true,
      brandName: true,
      displayName: true,
      dosageForm: true,
      manufacturer: true,
      withdrawalMilkDays: true,
      withdrawalMeatDays: true,
      prescriptionRequired: true,
      doctorNotes: true,
      generic: { select: { name: true, refComponents: true, withdrawalMilkDays: true, withdrawalMeatDays: true, prescriptionRequired: true, doctorNotes: true } },
      variants: { take: MAX_VARIANTS, orderBy: { createdAt: 'asc' }, select: { strength: true, packSize: true, packUnit: true } },
    },
  });
  const byName = new Map(recent.map((m) => [(m.name ?? '').trim().toLowerCase(), m]));
  const items = rows
    .map((r) => ({ r, score: rankName(q, r.brandName, r.displayName, r.generic?.name ?? '') }))
    .sort((a, b) => a.score - b.score || a.r.displayName.localeCompare(b.r.displayName))
    .slice(0, 15)
    .map(({ r }): MedicineSuggestion => ({
      id: r.id,
      name: r.displayName || r.brandName,
      generic: r.generic?.name ?? null,
      form: r.dosageForm,
      manufacturer: r.manufacturer ?? null,
      strengths: [...new Set(r.variants.map((v) => v.strength).filter((s): s is string => !!s))],
      variants: r.variants.map((v) => ({
        strength: v.strength ?? null,
        pack: [v.packSize, v.packUnit].filter(Boolean).join(' ') || null,
      })),
      indication: indicationSnippet(r.generic?.refComponents),
      withdrawalMilkDays: r.withdrawalMilkDays ?? r.generic?.withdrawalMilkDays ?? null,
      withdrawalMeatDays: r.withdrawalMeatDays ?? r.generic?.withdrawalMeatDays ?? null,
      prescriptionRequired: r.prescriptionRequired ?? r.generic?.prescriptionRequired ?? null,
      note: r.doctorNotes ?? r.generic?.doctorNotes ?? null,
      lastUsed: toLast(byName.get((r.displayName || r.brandName).trim().toLowerCase()) ?? byName.get(r.brandName.trim().toLowerCase())),
    }));
  return { items };
}

/** Reference text fields kept from the generic's component records (anything else is dropped). */
const DETAIL_KEYS = ['indications', 'dosage', 'contraindications', 'warnings', 'boxedWarning', 'pregnancy', 'adverseReactions', 'interactions'] as const;
const DETAIL_TEXT_MAX = 4000;

export type MedicineDetail = {
  id: string;
  name: string;
  brandName: string;
  generic: string | null;
  form: string | null;
  manufacturer: string | null;
  speciesHint: string[];
  variants: { strength: string | null; pack: string | null; sku: string | null }[];
  withdrawalMilkDays: number | null;
  withdrawalMeatDays: number | null;
  prescriptionRequired: boolean | null;
  doctorNotes: string | null;
  refSource: string | null;
  components: Record<string, unknown>[];
};

function clampText(v: unknown): string | null {
  const parts = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? [v] : [];
  const t = parts.join('\n').trim();
  if (!t) return null;
  return t.length > DETAIL_TEXT_MAX ? `${t.slice(0, DETAIL_TEXT_MAX).trimEnd()}…` : t;
}

function sanitizeComponents(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 10).map((c) => {
    const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    const out: Record<string, unknown> = { name: typeof o.name === 'string' ? o.name : null };
    for (const k of DETAIL_KEYS) out[k] = clampText(o[k]);
    return out;
  });
}

/** Full details of one catalogue medicine for a doctor. Returns null when the medicine is not found or inactive. */
export async function medicineDetail(doctorUserId: string, medicineId: string): Promise<MedicineDetail | null> {
  const prisma = getPrisma();
  const isDoctor = await prisma.doctorProfile.findUnique({ where: { userId: doctorUserId }, select: { userId: true } });
  if (!isDoctor) return null;
  const r = await prisma.catalogMedicine.findFirst({
    where: { id: medicineId, isActive: true, reviewStatus: 'ACTIVE' },
    select: {
      id: true,
      brandName: true,
      displayName: true,
      dosageForm: true,
      manufacturer: true,
      speciesHint: true,
      withdrawalMilkDays: true,
      withdrawalMeatDays: true,
      prescriptionRequired: true,
      doctorNotes: true,
      variants: { orderBy: { createdAt: 'asc' }, select: { strength: true, packSize: true, packUnit: true, sku: true } },
      generic: { select: { name: true, refSource: true, refComponents: true, withdrawalMilkDays: true, withdrawalMeatDays: true, prescriptionRequired: true, doctorNotes: true } },
    },
  });
  if (!r) return null;
  return {
    id: r.id,
    name: r.displayName || r.brandName,
    brandName: r.brandName,
    generic: r.generic?.name ?? null,
    form: r.dosageForm,
    manufacturer: r.manufacturer,
    speciesHint: r.speciesHint,
    variants: r.variants.map((v) => ({
      strength: v.strength ?? null,
      pack: [v.packSize, v.packUnit].filter(Boolean).join(' ') || null,
      sku: v.sku ?? null,
    })),
    withdrawalMilkDays: r.withdrawalMilkDays ?? r.generic?.withdrawalMilkDays ?? null,
    withdrawalMeatDays: r.withdrawalMeatDays ?? r.generic?.withdrawalMeatDays ?? null,
    prescriptionRequired: r.prescriptionRequired ?? r.generic?.prescriptionRequired ?? null,
    doctorNotes: [r.doctorNotes, r.generic?.doctorNotes].filter(Boolean).join('\n') || null,
    refSource: r.generic?.refSource ?? null,
    components: sanitizeComponents(r.generic?.refComponents),
  };
}

/** A medicine the doctor saved to their own list (R1). */
export type DoctorMedicineRow = {
  id: string;
  name: string;
  form: string;
  strength: string | null;
  generic: string | null;
  company: string | null;
  createdAt: string;
};

const doctorMedicineInput = z.object({
  name: z.string().trim().min(1).max(120),
  form: z.string().trim().min(1).max(60),
  strength: z.string().trim().max(60).optional(),
  generic: z.string().trim().max(120).optional(),
  company: z.string().trim().max(120).optional(),
});

const toDoctorMedicineRow = (r: {
  id: string; name: string; form: string; strength: string | null; generic: string | null; company: string | null; createdAt: Date;
}): DoctorMedicineRow => ({
  id: r.id, name: r.name, form: r.form, strength: r.strength, generic: r.generic, company: r.company, createdAt: r.createdAt.toISOString(),
});

/** The doctor's own saved medicines, newest first (active only). */
export async function readDoctorMedicines(doctorUserId: string): Promise<{ items: DoctorMedicineRow[] }> {
  const rows = await getPrisma().telemedDoctorMedicine.findMany({
    where: { doctorUserId, isActive: true },
    orderBy: { updatedAt: 'desc' },
    take: 100,
  });
  return { items: rows.map(toDoctorMedicineRow) };
}

/**
 * Save a free-typed medicine to the doctor's own list. Name and form are required; strength, generic
 * and company are optional. Returns null for a user without a doctor profile. Zod rejections bubble up
 * to the route, which turns them into a 400 with field errors.
 */
export async function saveDoctorMedicine(doctorUserId: string, input: unknown): Promise<DoctorMedicineRow | null> {
  const prisma = getPrisma();
  const isDoctor = await prisma.doctorProfile.findUnique({ where: { userId: doctorUserId }, select: { userId: true } });
  if (!isDoctor) return null;
  const d = doctorMedicineInput.parse(input);
  const row = await prisma.telemedDoctorMedicine.create({
    data: { doctorUserId, name: d.name, form: d.form, strength: d.strength || null, generic: d.generic || null, company: d.company || null },
  });
  return toDoctorMedicineRow(row);
}

/** Soft-deletes one of the doctor's saved medicines. False when it was not theirs or already gone. */
export async function deleteDoctorMedicine(doctorUserId: string, medicineId: string): Promise<boolean> {
  const res = await getPrisma().telemedDoctorMedicine.updateMany({
    where: { id: medicineId, doctorUserId, isActive: true },
    data: { isActive: false },
  });
  return res.count > 0;
}
