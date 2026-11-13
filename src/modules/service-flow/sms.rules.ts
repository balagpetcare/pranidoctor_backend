export type SmsKey =
  | 'BOOKING_SCHEDULED'
  | 'BOOKING_INSTANT'
  | 'BOOKING_CONFIRMED'
  | 'BOOKING_REFUNDED'
  | 'BOOKING_CANCELLED'
  | 'HOME_RECOMMENDED'
  | 'PROVIDER_NEW_REQUEST';

export const SMS_KEYS: readonly SmsKey[] = [
  'BOOKING_SCHEDULED',
  'BOOKING_INSTANT',
  'BOOKING_CONFIRMED',
  'BOOKING_REFUNDED',
  'BOOKING_CANCELLED',
  'HOME_RECOMMENDED',
  'PROVIDER_NEW_REQUEST',
];

/** Placeholders: {service} {time} {minutes} {amount} {name} */
export const DEFAULT_SMS_TEMPLATES: Readonly<Record<SmsKey, string>> = Object.freeze({
  BOOKING_SCHEDULED: 'প্রাণী ডাক্তার: আপনার "{service}" বুকিং নিশ্চিত হয়েছে। সময়: {time}।',
  BOOKING_INSTANT:
    'প্রাণী ডাক্তার: "{service}" অনুরোধ পাঠানো হয়েছে। ডাক্তারের কনফার্মের জন্য সর্বোচ্চ {minutes} মিনিট অপেক্ষা করুন; না হলে পুরো টাকা ওয়ালেটে ফেরত যাবে।',
  BOOKING_CONFIRMED: 'প্রাণী ডাক্তার: ডাক্তার আপনার "{service}" অনুরোধ কনফার্ম করেছেন।',
  BOOKING_REFUNDED: 'প্রাণী ডাক্তার: {amount} টাকা আপনার ওয়ালেটে ফেরত দেওয়া হয়েছে। অন্য ডাক্তার বেছে নিতে পারেন।',
  BOOKING_CANCELLED: 'প্রাণী ডাক্তার: আপনার "{service}" বুকিং বাতিল হয়েছে।',
  HOME_RECOMMENDED: 'প্রাণী ডাক্তার: ডাক্তার আপনাকে বাসায় ভিজিটের পরামর্শ দিয়েছেন। অ্যাপে সময় বেছে নিন।',
  PROVIDER_NEW_REQUEST: 'প্রাণী ডাক্তার: নতুন "{service}" অনুরোধ এসেছে। অ্যাপ খুলে কনফার্ম করুন।',
});

export type SmsTemplates = Record<SmsKey, string>;

export function checkTemplates(raw: unknown, base: SmsTemplates = { ...DEFAULT_SMS_TEMPLATES }):
  { ok: true; templates: SmsTemplates } | { ok: false; message: string } {
  if (raw == null) return { ok: true, templates: base };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'টেমপ্লেট সঠিক নয়।' };
  const out: SmsTemplates = { ...base };
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(SMS_KEYS as readonly string[]).includes(k)) return { ok: false, message: `অজানা টেমপ্লেট: ${k}` };
    if (typeof v !== 'string' || v.trim().length < 5 || v.length > 320) {
      return { ok: false, message: 'টেমপ্লেট ৫–৩২০ অক্ষরের হতে হবে।' };
    }
    out[k as SmsKey] = v.trim();
  }
  return { ok: true, templates: out };
}

export function renderTemplate(tpl: string, vars: Record<string, string | number | undefined>): string {
  return tpl
    .replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] === undefined ? '' : String(vars[k])))
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export const bnDigits = (s: string | number): string => String(s).replace(/\d/g, (d) => BN_DIGITS[Number(d)]!);

/** "১২ নভেম্বর, বিকাল ৩:৩০" in Dhaka time. */
export function formatSlotBn(d: Date): string {
  const t = new Date(d.getTime() + 6 * 3600_000);
  const months = ['জানুয়ারি','ফেব্রুয়ারি','মার্চ','এপ্রিল','মে','জুন','জুলাই','আগস্ট','সেপ্টেম্বর','অক্টোবর','নভেম্বর','ডিসেম্বর'];
  const h24 = t.getUTCHours();
  const period = h24 < 5 ? 'ভোর' : h24 < 12 ? 'সকাল' : h24 < 15 ? 'দুপুর' : h24 < 18 ? 'বিকাল' : h24 < 20 ? 'সন্ধ্যা' : 'রাত';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(t.getUTCMinutes()).padStart(2, '0');
  return `${bnDigits(t.getUTCDate())} ${months[t.getUTCMonth()]}, ${period} ${bnDigits(h12)}:${bnDigits(mm)}`;
}
