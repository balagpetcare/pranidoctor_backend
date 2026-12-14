/**
 * Catalogue-first prescriptions: on submit, structured ids are verified and anything that is not in the
 * catalogue is counted in `UnmatchedTerm`, so admins can add or map it. Free text is allowed (a doctor must
 * never be blocked) but it is measured.
 */
import { getPrisma } from '../../../shared/database/prisma.js';

import type { PrescriptionData } from './prescription-data.js';

export type TermKind = 'MEDICINE' | 'DISEASE';

export function normalizeTerm(raw: string): string {
  return raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s‌‍]+/g, ' ')
    .replace(/[.,;:()\[\]{}"'`]+/g, '')
    .trim()
    .slice(0, 160);
}

export type ExtractedTerms = {
  medicineIds: string[];
  medicineFree: string[];
  diseaseCodes: string[];
  diseaseFree: string[];
};

/** Pure: splits a prescription into catalogue ids and free-text terms. */
export function extractTerms(d: PrescriptionData): ExtractedTerms {
  const medicineIds: string[] = [];
  const medicineFree: string[] = [];
  for (const m of d.medicines) {
    if (m.catalogMedicineId) medicineIds.push(m.catalogMedicineId);
    else medicineFree.push(m.name);
  }
  const diseaseCodes: string[] = [];
  const diseaseFree: string[] = [];
  const items = d.diagnosis.items;
  if (items && items.length > 0) {
    for (const i of items) {
      if (i.diseaseCode) diseaseCodes.push(i.diseaseCode);
      else diseaseFree.push(i.text);
    }
  } else {
    diseaseFree.push(...d.diagnosis.tentative, ...d.diagnosis.confirmed);
  }
  return { medicineIds, medicineFree, diseaseCodes, diseaseFree };
}

/**
 * Gives older or free-typed content a structure: a diagnosis text that equals a catalogue disease name becomes a
 * catalogue item, and a medicine name that equals exactly one catalogue brand gets its id. Anything else stays free
 * text. Pure given the two lookup maps, so it is easy to test.
 */
export function enrichPrescription(
  d: PrescriptionData,
  diseaseByName: ReadonlyMap<string, string>,
  medicineByName: ReadonlyMap<string, string>,
): PrescriptionData {
  const items =
    d.diagnosis.items && d.diagnosis.items.length > 0
      ? d.diagnosis.items.map((i) => (i.diseaseCode ? i : { ...i, ...(diseaseByName.get(normalizeTerm(i.text)) ? { diseaseCode: diseaseByName.get(normalizeTerm(i.text)) as string } : {}) }))
      : [
          ...d.diagnosis.tentative.map((text) => ({ certainty: 'TENTATIVE' as const, text })),
          ...d.diagnosis.confirmed.map((text) => ({ certainty: 'CONFIRMED' as const, text })),
        ].map((i) => {
          const code = diseaseByName.get(normalizeTerm(i.text));
          return code ? { ...i, diseaseCode: code } : i;
        });
  const medicines = d.medicines.map((m) => {
    if (m.catalogMedicineId) return m;
    const id = medicineByName.get(normalizeTerm(m.name));
    return id ? { ...m, catalogMedicineId: id } : m;
  });
  return { ...d, diagnosis: { ...d.diagnosis, items }, medicines };
}

/** Loads the two lookup maps (only the names that appear in this prescription). */
export async function loadLookups(d: PrescriptionData): Promise<{ diseaseByName: Map<string, string>; medicineByName: Map<string, string> }> {
  const prisma = getPrisma();
  const diseaseByName = new Map<string, string>();
  const medicineByName = new Map<string, string>();
  const dxTexts = [...d.diagnosis.tentative, ...d.diagnosis.confirmed, ...(d.diagnosis.items ?? []).map((i) => i.text)];
  if (dxTexts.length > 0) {
    const rows = await prisma.diseaseCatalog.findMany({ where: { isActive: true }, select: { code: true, nameBn: true, nameEn: true } });
    for (const r of rows) {
      diseaseByName.set(normalizeTerm(r.nameBn), r.code);
      diseaseByName.set(normalizeTerm(r.nameEn), r.code);
    }
  }
  const names = [...new Set(d.medicines.filter((m) => !m.catalogMedicineId).map((m) => m.name.trim()).filter(Boolean))];
  if (names.length > 0) {
    const rows = await prisma.catalogMedicine.findMany({
      where: { isActive: true, reviewStatus: 'ACTIVE', OR: names.flatMap((n) => [{ brandName: { equals: n, mode: 'insensitive' as const } }, { displayName: { equals: n, mode: 'insensitive' as const } }]) },
      select: { id: true, brandName: true, displayName: true },
      take: 200,
    });
    const seen = new Map<string, Set<string>>();
    for (const r of rows) {
      for (const label of [r.brandName, r.displayName]) {
        const k = normalizeTerm(label);
        const set = seen.get(k) ?? new Set<string>();
        set.add(r.id);
        seen.set(k, set);
      }
    }
    // Only an unambiguous match is trusted (a brand name shared by two products stays free text).
    for (const [k, ids] of seen) if (ids.size === 1) medicineByName.set(k, [...ids][0] as string);
  }
  return { diseaseByName, medicineByName };
}

export type TermCheck = { ok: true; terms: ExtractedTerms } | { ok: false; message: string };

/** Rejects ids that do not exist (typos or stale app data). */
export async function verifyTerms(d: PrescriptionData): Promise<TermCheck> {
  const terms = extractTerms(d);
  const prisma = getPrisma();
  const ids = [...new Set(terms.medicineIds)];
  if (ids.length > 0) {
    const found = await prisma.catalogMedicine.count({ where: { id: { in: ids } } });
    if (found !== ids.length) return { ok: false, message: 'ক্যাটালগের একটি ওষুধ খুঁজে পাওয়া যায়নি' };
  }
  const codes = [...new Set(terms.diseaseCodes)];
  if (codes.length > 0) {
    const found = await prisma.diseaseCatalog.count({ where: { code: { in: codes }, isActive: true } });
    if (found !== codes.length) return { ok: false, message: 'তালিকার একটি রোগ খুঁজে পাওয়া যায়নি' };
  }
  return { ok: true, terms };
}

/** Best-effort: never fails the prescription. */
export async function recordUnmatched(terms: ExtractedTerms): Promise<void> {
  const prisma = getPrisma();
  const jobs: Array<{ kind: TermKind; text: string }> = [
    ...terms.medicineFree.map((text) => ({ kind: 'MEDICINE' as const, text })),
    ...terms.diseaseFree.map((text) => ({ kind: 'DISEASE' as const, text })),
  ];
  for (const j of jobs) {
    const normalizedText = normalizeTerm(j.text);
    if (!normalizedText) continue;
    try {
      await prisma.unmatchedTerm.upsert({
        where: { kind_normalizedText: { kind: j.kind, normalizedText } },
        create: { kind: j.kind, normalizedText, sampleText: j.text.trim().slice(0, 160) },
        update: { count: { increment: 1 }, lastSeenAt: new Date() },
      });
    } catch (e) {
      console.error('[unmatched-term] write failed', e);
    }
  }
}
