/** Initial editorial suggestions. Activate only after veterinary review in admin. */
export const doctorCatalogCategories = [
  { key: 'cattle_goat', nameBn: 'গরু ও ছাগল', parent: null, track: 'cattle_goat' },
  { key: 'poultry_duck', nameBn: 'হাঁস ও মুরগি', parent: null, track: 'poultry_duck' },
  { key: 'pet', nameBn: 'পোষা প্রাণী', parent: null, track: 'pet' },
  { key: 'pet_cat', nameBn: 'বিড়াল', parent: 'pet', track: null },
  { key: 'pet_dog', nameBn: 'কুকুর', parent: 'pet', track: null },
  { key: 'pet_rabbit', nameBn: 'খরগোশ', parent: 'pet', track: null },
  { key: 'pet_bird', nameBn: 'পোষা পাখি', parent: 'pet', track: null },
  { key: 'pet_reptile', nameBn: 'সরীসৃপ', parent: 'pet', track: null },
] as const;

const groups = [
  { key: 'livestock', label: 'গরু-ছাগল', category: 'cattle_goat', species: ['cattle_goat'] },
  { key: 'poultry', label: 'হাঁস-মুরগি', category: 'poultry_duck', species: ['poultry_duck'] },
  { key: 'cat', label: 'বিড়াল', category: 'pet_cat', species: ['pet', 'cat'] },
  { key: 'dog', label: 'কুকুর', category: 'pet_dog', species: ['pet', 'dog'] },
  { key: 'rabbit', label: 'খরগোশ', category: 'pet_rabbit', species: ['pet', 'rabbit'] },
  { key: 'bird', label: 'পোষা পাখি', category: 'pet_bird', species: ['pet', 'bird'] },
  { key: 'reptile', label: 'সরীসৃপ', category: 'pet_reptile', species: ['pet', 'reptile'] },
] as const;

const consultationItems = groups.flatMap((g) => [
  { suffix: 'online', title: `${g.label} নিয়ে অনলাইন পরামর্শ`, category: 'CONSULTATION', mode: 'ONLINE_CONSULTATION', description: 'ভিডিও বা চ্যাটে প্রাথমিক পরামর্শ। প্রয়োজনে সরাসরি পরীক্ষা নিতে হবে।' },
  { suffix: 'visit', title: `${g.label} দেখতে ${g.key === 'livestock' || g.key === 'poultry' ? 'খামার ভিজিট' : 'হোম ভিজিট'}`, category: 'CONSULTATION', mode: 'HOME_VISIT', description: 'নির্ধারিত এলাকায় সরাসরি ভিজিটের জন্য বুকিং।' },
  { suffix: 'emergency', title: `${g.label} নিয়ে জরুরি অনলাইন পরামর্শ`, category: 'CONSULTATION', mode: 'EMERGENCY_CALL', description: 'ডাক্তার প্রস্তুত থাকলে জরুরি অনলাইন পরামর্শ পাওয়া যাবে।' },
].map((s) => ({ ...s, key: `doctor_${g.key}_${s.suffix}`, categoryKey: g.category, species: [...g.species] })));

const surgeryItems = groups.map((g) => ({
  key: `doctor_${g.key}_surgery_home`, title: `${g.label} অপারেশন (হোম ভিজিট)`,
  category: 'SURGERY', mode: 'HOME_VISIT', categoryKey: g.category, species: [...g.species],
  description: 'অ্যাডমিন অনুমোদিত হোম ভিজিট সেবা। সেবার উপযুক্ততা ডাক্তার যাচাই করবেন।',
}));
const sterilizationItems = groups.filter((g) => g.key === 'cat' || g.key === 'dog').map((g) => ({
  key: `doctor_${g.key}_sterilization_home`, title: `${g.label} স্পে/নিউটার (হোম ভিজিট)`,
  category: 'SURGERY', mode: 'HOME_VISIT', categoryKey: g.category, species: [...g.species],
  description: 'অ্যাডমিন অনুমোদন সাপেক্ষ হোম ভিজিট সেবা। সেবার উপযুক্ততা ডাক্তার যাচাই করবেন।',
}));

export const doctorCatalogItems = [...consultationItems, ...surgeryItems, ...sterilizationItems];

export function validateDoctorCatalog(): void {
  const categories = new Set<string>(doctorCatalogCategories.map((c) => c.key));
  const keys = new Set<string>();
  for (const c of doctorCatalogCategories) {
    if (c.parent && !categories.has(c.parent)) throw new Error(`Missing parent: ${c.key}`);
  }
  for (const item of doctorCatalogItems) {
    if (keys.has(item.key) || !categories.has(item.categoryKey) || !item.species.length ||
      (item.category === 'SURGERY' && item.mode !== 'HOME_VISIT')) {
      throw new Error(`Invalid catalog item: ${item.key}`);
    }
    keys.add(item.key);
  }
}
