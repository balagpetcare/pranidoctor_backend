/**
 * Prescription and question-form content: validation only (no database).
 * Limits keep every stored document small and bounded; a draft may be partial, a submission must be complete.
 */
import { z } from 'zod';

export const CHAT_WINDOW_HOURS = { min: 12, max: 36, default: 24 } as const;
export const FOLLOW_UP_DAYS = { min: 1, max: 365 } as const;
export const MAX_QUESTIONS = 25;

const t = (max: number) => z.string().trim().max(max);

/**
 * Clinician's own assessment of a vital sign, picked from a three-way selector. Stored next to the
 * measured number, never derived from it: the doctor may record only the assessment (the owner has no
 * thermometer) or only the number, and the two may legitimately disagree (a normal number in an animal
 * that looks unwell). LOW is "below normal", HIGH is "above normal" — for pulse and respiration the
 * app labels HIGH as "fast".
 */
export const vitalStatus = z.enum(['LOW', 'NORMAL', 'HIGH']);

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
    /** Catalog code behind `species`, when the doctor picked from the catalog (older drafts have none). */
    speciesCode: t(40).optional(),
    breed: t(60).optional(),
    /** Catalog code behind `breed`, when the doctor picked from the catalog. */
    breedCode: t(60).optional(),
    /**
     * Farm animals carry a physical tag number; a pet usually does not. Kept apart from `animalName`
     * so the prescription shows the animal's name and its tag as two different things.
     */
    tagNumber: t(40).optional(),
    sex: z.enum(['MALE', 'FEMALE', 'UNKNOWN']),
    ageText: t(40).min(1),
    animalId: t(40).optional(),
  }),
  vitals: z.object({
    /** A budgerigar weighs about 0.035 kg, so the floor has to sit below that. */
    weightKg: z.number().min(0.005).max(2000).optional(),
    temperatureC: z.number().min(30).max(45).optional(),
    temperatureStatus: vitalStatus.optional(),
    /** Small birds run 400-600 beats per minute; the ceiling is set to admit them. */
    pulse: z.number().int().min(10).max(1000).optional(),
    pulseStatus: vitalStatus.optional(),
    respiration: z.number().int().min(2).max(1000).optional(),
    respirationStatus: vitalStatus.optional(),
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
        /** Morning / noon / night dose counts (R3). Additive; `frequency` still carries the legacy string. */
        morning: z.number().int().min(0).max(9).optional(),
        noon: z.number().int().min(0).max(9).optional(),
        night: z.number().int().min(0).max(9).optional(),
        /** Another rule (every N hours / weekly / single / as needed), in the doctor's words (R3). */
        schedule: t(60).optional(),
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

/**
 * Bengali name of every field a doctor can be sent back to. A rejected save has to say which field is
 * wrong and why — the doctor is looking at four steps of form and cannot be left to guess.
 */
const FIELD_LABELS: Record<string, string> = {
  'patient.ownerName': 'মালিকের নাম',
  'patient.animalName': 'প্রাণীর নাম',
  'patient.species': 'প্রজাতি',
  'patient.speciesCode': 'প্রজাতির কোড',
  'patient.breed': 'জাত',
  'patient.breedCode': 'জাতের কোড',
  'patient.tagNumber': 'ট্যাগ নম্বর',
  'patient.sex': 'লিঙ্গ',
  'patient.ageText': 'বয়স',
  'patient.animalId': 'প্রাণীর আইডি',
  'vitals.weightKg': 'ওজন (কেজি)',
  'vitals.temperatureC': 'তাপমাত্রা (°সে)',
  'vitals.temperatureStatus': 'তাপমাত্রার অবস্থা',
  'vitals.pulse': 'নাড়ি (প্রতি মিনিট)',
  'vitals.pulseStatus': 'নাড়ির অবস্থা',
  'vitals.respiration': 'শ্বাস (প্রতি মিনিট)',
  'vitals.respirationStatus': 'শ্বাসের অবস্থা',
  'history.complaint': 'প্রধান অভিযোগ',
  'history.durationDays': 'কত দিন ধরে',
  'history.vaccination': 'টিকার তথ্য',
  'history.deworming': 'কৃমিনাশকের তথ্য',
  clinicalSigns: 'ক্লিনিকাল লক্ষণ',
  diagnosis: 'রোগ নির্ণয়',
  'diagnosis.tentative': 'সন্দেহজনক রোগ',
  'diagnosis.confirmed': 'নিশ্চিত রোগ',
  'diagnosis.items': 'রোগ নির্ণয়',
  tests: 'পরীক্ষা',
  medicines: 'ওষুধের তালিকা',
  advice: 'পরামর্শ',
};

const FIELD_PREFIXES: Array<[string, string]> = [
  ['medicines', 'ওষুধ'],
  ['diagnosis.items', 'রোগ নির্ণয়'],
  ['history.vaccination', 'টিকার তথ্য'],
  ['history.deworming', 'কৃমিনাশকের তথ্য'],
  ['clinicalSigns', 'ক্লিনিকাল লক্ষণ'],
  ['tests', 'পরীক্ষা'],
];

function labelFor(path: string): string {
  const direct = FIELD_LABELS[path];
  if (direct) return direct;
  // "medicines.0.name" -> "ওষুধ" (the row number alone means nothing; the value in the message does not help either)
  for (const [prefix, label] of FIELD_PREFIXES) {
    if (path === prefix || path.startsWith(`${prefix}.`)) return label;
  }
  return 'তথ্য';
}

function reasonFor(issue: z.ZodIssue, label: string): string {
  switch (issue.code) {
    case 'too_small': {
      const minimum = issue.minimum;
      if (issue.type === 'string') return `${label} আবশ্যক`;
      if (issue.type === 'array') return `${label}: কমপক্ষে ${String(minimum)}টি দিন`;
      return `${label} কমপক্ষে ${String(minimum)} হতে হবে`;
    }
    case 'too_big': {
      const maximum = issue.maximum;
      if (issue.type === 'array') return `${label}: সর্বোচ্চ ${String(maximum)}টি`;
      if (issue.type === 'string') return `${label} ${String(maximum)} অক্ষরের বেশি হতে পারবে না`;
      return `${label} সর্বোচ্চ ${String(maximum)} হতে পারবে`;
    }
    case 'invalid_enum_value':
    case 'invalid_literal':
      return `${label} সঠিক নয়`;
    case 'invalid_type':
      return issue.received === 'undefined' ? `${label} আবশ্যক` : `${label} সঠিক নয়`;
    case 'invalid_string':
      return `${label} সঠিক নয়`;
    case 'not_multiple_of':
      return `${label} সঠিক নয়`;
    case 'custom':
      return issue.message || `${label} সঠিক নয়`;
    default:
      return `${label} সঠিক নয়`;
  }
}

export type PrescriptionIssue = { path: string; message: string };

/**
 * Turns a Zod error into Bengali, field-level messages: `{ path, message }` where the path is the
 * dotted path inside the prescription data (`vitals.temperatureC`). The app highlights that field.
 * The overall message names the first offending field so a snackbar alone is still actionable.
 */
export function describePrescriptionIssues(error: z.ZodError): { fields: PrescriptionIssue[]; message: string } {
  const fields = error.issues.map((issue) => {
    const path = issue.path.map((p) => String(p)).join('.');
    const label = labelFor(path);
    const reason = reasonFor(issue, label);
    return { path, message: reason.startsWith(label) ? reason : `${label}: ${reason}` };
  });
  const first = fields[0]?.message ?? 'তথ্য সঠিক নয়';
  return { fields, message: first };
}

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
const flagSchema = z.object({
  options: z.array(t(60).min(1)).max(12).optional(),
  above: z.number().finite().optional(),
  below: z.number().finite().optional(),
});
export type QuestionFlags = z.infer<typeof flagSchema>;
const qBase = { id: t(20).min(1), key: t(40).optional(), text: t(200).min(1), required: z.boolean().optional(), flags: flagSchema.optional() };
export const questionSchema = z.discriminatedUnion('type', [
  z.object({ ...qBase, type: z.literal('single'), options: z.array(t(60).min(1)).min(2).max(12) }),
  z.object({ ...qBase, type: z.literal('multi'), options: z.array(t(60).min(1)).min(2).max(12) }),
  z.object({ ...qBase, type: z.literal('number'), unit: t(20).optional() }),
  z.object({ ...qBase, type: z.literal('text') }),
]);
export type Question = z.infer<typeof questionSchema>;

export const questionnaireInputSchema = z.object({
  title: t(120).min(1),
  note: t(300).optional(),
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

/**
 * Whether an answer trips the question's admin-set "notable" rule (flags), embedded in the sent
 * questionnaire's own copy of the question. No rule, or no matching answer type, is never flagged.
 */
export function isFlaggedAnswer(q: Question, answer: unknown): boolean {
  const flags = q.flags;
  if (!flags) return false;
  if ((q.type === 'single' || q.type === 'multi') && flags.options?.length) {
    const given = Array.isArray(answer) ? answer : typeof answer === 'string' ? [answer] : [];
    return given.some((v) => flags.options!.includes(v));
  }
  if (q.type === 'number' && typeof answer === 'number') {
    if (flags.above !== undefined && answer > flags.above) return true;
    if (flags.below !== undefined && answer < flags.below) return true;
  }
  return false;
}
