/**
 * Prescription and question-form content: validation only (no database).
 * Limits keep every stored document small and bounded; a draft may be partial, a submission must be complete.
 */
import { z } from 'zod';

export const CHAT_WINDOW_HOURS = { min: 12, max: 36, default: 24 } as const;
export const FOLLOW_UP_DAYS = { min: 1, max: 365 } as const;
export const MAX_QUESTIONS = 25;

const t = (max: number) => z.string().trim().max(max);

const vaccineRow = z.object({
  name: t(80).min(1),
  status: z.enum(['GIVEN', 'NOT_GIVEN', 'UNKNOWN']),
  note: t(120).optional(),
});

export const prescriptionDataSchema = z.object({
  patient: z.object({
    ownerName: t(80).min(1),
    animalName: t(80).min(1),
    species: t(40).min(1),
    breed: t(60).optional(),
    sex: z.enum(['MALE', 'FEMALE', 'UNKNOWN']),
    ageText: t(40).min(1),
    animalId: t(40).optional(),
  }),
  vitals: z.object({
    weightKg: z.number().min(0.1).max(2000).optional(),
    temperatureC: z.number().min(30).max(45).optional(),
    pulse: z.number().int().min(10).max(300).optional(),
    respiration: z.number().int().min(2).max(200).optional(),
  }),
  history: z.object({
    complaint: t(1000).min(1),
    durationDays: z.number().int().min(0).max(3650).optional(),
    vaccination: z.array(vaccineRow).max(20),
    deworming: z.array(vaccineRow).max(10),
  }),
  clinicalSigns: z.array(t(80).min(1)).max(30),
  diagnosis: z.object({
    tentative: z.array(t(120).min(1)).max(10),
    confirmed: z.array(t(120).min(1)).max(10),
    /**
     * Structured form of the same diagnoses (catalogue-first). `diseaseCode` points to DiseaseCatalog.code;
     * without it the item is free text and is counted in the unmatched queue. Older prescriptions have none.
     */
    items: z
      .array(
        z.object({
          certainty: z.enum(['TENTATIVE', 'CONFIRMED']),
          text: t(120).min(1),
          diseaseCode: t(40).min(1).optional(),
        }),
      )
      .max(20)
      .optional(),
  }),
  tests: z.array(t(80).min(1)).max(10),
  medicines: z
    .array(
      z.object({
        name: t(120).min(1),
        form: t(40).optional(),
        dose: t(60).min(1),
        route: t(40).min(1),
        frequency: t(60).min(1),
        durationDays: z.number().int().min(1).max(365),
        note: t(200).optional(),
        /** CatalogMedicine.id. Present = picked from the catalogue; absent = controlled free-text fallback. */
        catalogMedicineId: t(40).min(1).optional(),
        /** Why the medicine is not in the catalogue (optional, helps the admin queue). */
        freeTextReason: t(120).optional(),
      }),
    )
    .max(30),
  advice: t(1500).optional(),
});

export type PrescriptionData = z.infer<typeof prescriptionDataSchema>;

/** A draft may be saved at any stage, so every field is optional. */
export const prescriptionDraftSchema = prescriptionDataSchema.deepPartial();

/** What a doctor must have filled in before submitting. */
export const prescriptionSubmitSchema = prescriptionDataSchema.superRefine((d, ctx) => {
  if (d.medicines.length < 1) {
    ctx.addIssue({ code: 'custom', path: ['medicines'], message: 'কমপক্ষে একটি ওষুধ দিন' });
  }
  if (d.diagnosis.tentative.length + d.diagnosis.confirmed.length < 1) {
    ctx.addIssue({ code: 'custom', path: ['diagnosis'], message: 'সম্ভাব্য বা নিশ্চিত রোগ নির্ণয় দিন' });
  }
});

export const MAX_DATA_BYTES = 64 * 1024;

export function jsonSize(v: unknown): number {
  return Buffer.byteLength(JSON.stringify(v), 'utf8');
}

/** Doctor's chosen window, or the default, always inside the allowed hours. */
export function clampChatWindowHours(raw: unknown): number {
  if (raw === undefined || raw === null) return CHAT_WINDOW_HOURS.default;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < CHAT_WINDOW_HOURS.min || raw > CHAT_WINDOW_HOURS.max) {
    throw new RangeError(`chatWindowHours must be a whole number between ${CHAT_WINDOW_HOURS.min} and ${CHAT_WINDOW_HOURS.max}`);
  }
  return raw;
}

export function resolveFollowUpDays(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < FOLLOW_UP_DAYS.min || raw > FOLLOW_UP_DAYS.max) {
    throw new RangeError(`followUpDays must be a whole number between ${FOLLOW_UP_DAYS.min} and ${FOLLOW_UP_DAYS.max}`);
  }
  return raw;
}

/** Question form (doctor -> patient). */
const qBase = { id: t(20).min(1), key: t(40).optional(), text: t(200).min(1), required: z.boolean().optional() };
export const questionSchema = z.discriminatedUnion('type', [
  z.object({ ...qBase, type: z.literal('single'), options: z.array(t(60).min(1)).min(2).max(12) }),
  z.object({ ...qBase, type: z.literal('multi'), options: z.array(t(60).min(1)).min(2).max(12) }),
  z.object({ ...qBase, type: z.literal('number'), unit: t(20).optional() }),
  z.object({ ...qBase, type: z.literal('text') }),
]);
export type Question = z.infer<typeof questionSchema>;

export const questionnaireInputSchema = z.object({
  title: t(120).min(1),
  questions: z.array(questionSchema).min(1).max(MAX_QUESTIONS),
});

/** Checks a patient's answers against the questions. Returns the cleaned answers or a message. */
export function validateAnswers(questions: Question[], raw: unknown): { ok: true; answers: Record<string, string | number | string[]> } | { ok: false; message: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, message: 'উত্তর সঠিক নয়' };
  const src = raw as Record<string, unknown>;
  const out: Record<string, string | number | string[]> = {};
  for (const q of questions) {
    const v = src[q.id];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (q.required !== false) return { ok: false, message: 'সব প্রশ্নের উত্তর দিন' };
      continue;
    }
    if (q.type === 'single') {
      if (typeof v !== 'string' || !q.options.includes(v)) return { ok: false, message: 'একটি বিকল্প বেছে নিন' };
      out[q.id] = v;
    } else if (q.type === 'multi') {
      if (!Array.isArray(v) || v.length > q.options.length || !v.every((x) => typeof x === 'string' && q.options.includes(x))) return { ok: false, message: 'বিকল্প সঠিক নয়' };
      out[q.id] = [...new Set(v as string[])];
    } else if (q.type === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1_000_000) return { ok: false, message: 'সংখ্যা সঠিক নয়' };
      out[q.id] = v;
    } else {
      if (typeof v !== 'string' || v.trim().length > 500) return { ok: false, message: 'উত্তর খুব বড়' };
      out[q.id] = v.trim();
    }
  }
  return { ok: true, answers: out };
}
