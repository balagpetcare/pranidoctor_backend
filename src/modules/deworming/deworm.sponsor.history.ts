/** Change-log helpers for brand priority lists (pure): snapshots and Bengali change descriptions. */
export interface SponsorSnapshot {
  isActive: boolean;
  effectiveFromKey: string | null;
  effectiveUntilKey: string | null;
  noteInternal: string | null;
  /** In rank order (index 0 = rank 1). */
  brands: Array<{ productId: string; brandNameEn: string }>;
}

const names = (s: SponsorSnapshot): string => s.brands.map((b, i) => `${i + 1}. ${b.brandNameEn}`).join(' › ');
const dateText = (k: string | null): string => k ?? 'নেই';

export function describeChange(before: SponsorSnapshot | null, after: SponsorSnapshot | null): string[] {
  if (!before && !after) return [];
  if (!before && after) return [`তালিকা তৈরি: ${names(after) || '(খালি)'}`];
  if (before && !after) return [`তালিকা মুছে ফেলা হয়েছে (ছিল: ${names(before) || '(খালি)'})`];
  const b = before as SponsorSnapshot;
  const a = after as SponsorSnapshot;
  const out: string[] = [];
  const bIds = new Set(b.brands.map((x) => x.productId));
  const aIds = new Set(a.brands.map((x) => x.productId));
  const added = a.brands.filter((x) => !bIds.has(x.productId));
  const removed = b.brands.filter((x) => !aIds.has(x.productId));
  if (added.length) out.push(`যোগ: ${added.map((x) => x.brandNameEn).join(', ')}`);
  if (removed.length) out.push(`সরানো: ${removed.map((x) => x.brandNameEn).join(', ')}`);
  const keptBefore = b.brands.filter((x) => aIds.has(x.productId)).map((x) => x.productId);
  const keptAfter = a.brands.filter((x) => bIds.has(x.productId)).map((x) => x.productId);
  if (keptBefore.join(',') !== keptAfter.join(',')) out.push(`ক্রম বদলেছে: ${names(a)}`);
  if (b.isActive !== a.isActive) out.push(a.isActive ? 'তালিকা সক্রিয় করা হয়েছে' : 'তালিকা নিষ্ক্রিয় করা হয়েছে');
  if (b.effectiveFromKey !== a.effectiveFromKey) out.push(`শুরুর তারিখ: ${dateText(b.effectiveFromKey)} → ${dateText(a.effectiveFromKey)}`);
  if (b.effectiveUntilKey !== a.effectiveUntilKey) out.push(`শেষ তারিখ: ${dateText(b.effectiveUntilKey)} → ${dateText(a.effectiveUntilKey)}`);
  if ((b.noteInternal ?? '') !== (a.noteInternal ?? '')) out.push('নোট বদলেছে');
  return out;
}
