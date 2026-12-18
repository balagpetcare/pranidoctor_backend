/** Pure rules for service delivery modes and pet sub-species (no I/O, unit-testable). */

export type DeliveryMode =
  | 'ONLINE_CONSULTATION'
  | 'HOME_VISIT'
  | 'EMERGENCY_CALL'
  | 'EMERGENCY_HOME'
  | 'FIELD_SERVICE'
  // Legacy values kept in the DB enum: never accepted for new services.
  | 'CLINIC_VISIT'
  | 'EMERGENCY';

/** Modes an admin / partner may choose for a NEW service. */
export const SELECTABLE_MODES: readonly DeliveryMode[] = [
  'ONLINE_CONSULTATION',
  'HOME_VISIT',
  'EMERGENCY_CALL',
  'EMERGENCY_HOME',
  'FIELD_SERVICE',
];

export const MODE_LABEL_BN: Record<DeliveryMode, string> = {
  ONLINE_CONSULTATION: 'অনলাইন কনসালটেশন',
  HOME_VISIT: 'হোম ভিজিট',
  EMERGENCY_CALL: 'জরুরি কল (এখনই কল করুন)',
  EMERGENCY_HOME: 'জরুরি হোম কল (এখনই বাসায় ডাকুন)',
  FIELD_SERVICE: 'মাঠ পর্যায়ের সেবা',
  CLINIC_VISIT: 'ক্লিনিক ভিজিট (বন্ধ)',
  EMERGENCY: 'জরুরি (পুরোনো)',
};

/** Catalog service types (ServiceCatalogItem.category). */
export const CATALOG_TYPES = ['CONSULTATION', 'SURGERY', 'TREATMENT', 'VACCINATION', 'FIELD'] as const;

/** Legacy EMERGENCY rows behave like an emergency home call. */
export function normalizeMode(mode: DeliveryMode): DeliveryMode {
  return mode === 'EMERGENCY' ? 'EMERGENCY_HOME' : mode;
}

/** Remote modes need no service area; the rest are on-site. */
export function isRemoteMode(mode: DeliveryMode): boolean {
  const m = normalizeMode(mode);
  return m === 'ONLINE_CONSULTATION' || m === 'EMERGENCY_CALL';
}

export function isEmergencyMode(mode: DeliveryMode): boolean {
  const m = normalizeMode(mode);
  return m === 'EMERGENCY_CALL' || m === 'EMERGENCY_HOME';
}

/** On-site modes are shown to a customer only inside the provider's service area. */
export function needsServiceArea(mode: DeliveryMode): boolean {
  return !isRemoteMode(mode);
}

export type ModeCheck = { ok: true } | { ok: false; code: 'MODE_NOT_ALLOWED' | 'MODE_RETIRED'; message: string };

/**
 * Operations, treatments, vaccinations and field work can never be remote:
 * only a CONSULTATION-type service may be an online or emergency-call service.
 */
export function checkModeForType(type: string, mode: DeliveryMode): ModeCheck {
  if (type === 'SURGERY' && mode !== 'HOME_VISIT') {
    return { ok: false, code: 'MODE_NOT_ALLOWED', message: 'অপারেশন ও স্পে/নিউটার শুধু হোম ভিজিট হিসেবে অনুমোদনের জন্য জমা দেওয়া যাবে।' };
  }
  if (mode === 'CLINIC_VISIT' || mode === 'EMERGENCY') {
    return { ok: false, code: 'MODE_RETIRED', message: 'এই ধরনটি আর চালু নেই। হোম ভিজিট বা জরুরি হোম কল বেছে নিন।' };
  }
  if (isRemoteMode(mode) && type !== 'CONSULTATION') {
    return {
      ok: false,
      code: 'MODE_NOT_ALLOWED',
      message: 'অপারেশন, চিকিৎসা, টিকা বা মাঠের সেবা অনলাইনে হয় না। এগুলোর জন্য হোম ভিজিট বেছে নিন।',
    };
  }
  if (mode === 'FIELD_SERVICE' && type !== 'FIELD') {
    return { ok: false, code: 'MODE_NOT_ALLOWED', message: 'মাঠ পর্যায়ের সেবার ধরনে শুধু "মাঠ" ধরনের সেবা হতে পারে।' };
  }
  return { ok: true };
}

// ───────────── pet sub-species ─────────────

export const PET_SPECIES = ['cat', 'dog', 'rabbit', 'bird', 'reptile', 'other_pet'] as const;
export type PetSpecies = (typeof PET_SPECIES)[number];

export const PET_SPECIES_LABEL_BN: Record<PetSpecies, string> = {
  cat: 'বিড়াল',
  dog: 'কুকুর',
  rabbit: 'খরগোশ',
  bird: 'পাখি',
  reptile: 'সরীসৃপ',
  other_pet: 'অন্যান্য পোষা প্রাণী',
};

export function isPetSpecies(v: unknown): v is PetSpecies {
  return typeof v === 'string' && (PET_SPECIES as readonly string[]).includes(v);
}

/** Unique, valid, stably-ordered list; unknown values are dropped. */
export function normalizePetSpecies(input: readonly unknown[] | null | undefined): PetSpecies[] {
  const set = new Set((input ?? []).filter(isPetSpecies));
  return PET_SPECIES.filter((s) => set.has(s));
}

/** Catalog category keys of the pet children (root key is `pet`). */
export function petSpeciesFromCategoryKey(key: string): PetSpecies | null {
  const m = /^pet_(cat|dog|rabbit|bird|reptile|other_pet)$/.exec(key);
  return m ? (m[1] as PetSpecies) : null;
}

/**
 * Whether a doctor may offer a pet service: the pet track must be active and the doctor must be
 * approved for every pet species the service targets. A service with no pet species is general-pet.
 */
export function petServiceAllowed(
  serviceSpecies: readonly PetSpecies[],
  doctorPetSpecies: readonly PetSpecies[],
): boolean {
  if (serviceSpecies.length === 0) return doctorPetSpecies.length > 0;
  return serviceSpecies.every((s) => doctorPetSpecies.includes(s));
}

/** Pet species implied by the chosen catalog categories (a node or any ancestor keyed pet_cat / pet_dog / ...). */
export function petSpeciesFromCategories(
  categoryIds: readonly string[],
  nodes: readonly { id: string; parentId: string | null; key: string }[],
): PetSpecies[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: PetSpecies[] = [];
  for (const id of categoryIds) {
    let cur = byId.get(id);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      const sp = petSpeciesFromCategoryKey(cur.key);
      if (sp) {
        out.push(sp);
        break;
      }
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  return normalizePetSpecies(out);
}
