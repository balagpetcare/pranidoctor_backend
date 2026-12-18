import type { AiSnapshot } from './legacy-service-review.rules.js';
import { PRICING_ERROR_MESSAGES_BN, resolveServicePricing } from '../../legacy/web/lib/mobile-ai-technician/ai-service-pricing.js';

export function validateAdminAiService(
  row: { semenServiceTemplateId: string | null; title: string; animalType: string; breedOrSemenType: string | null; description: string | null },
  payload: AiSnapshot,
): string | null {
  const text = (value: string | null) => value?.trim() || null;
  if (row.semenServiceTemplateId && (text(payload.title) !== text(row.title) || payload.animalType !== row.animalType ||
      text(payload.breedOrSemenType) !== text(row.breedOrSemenType) || text(payload.description) !== text(row.description))) {
    return 'টেমপ্লেটের তথ্য সিমেন সার্ভিস টেমপ্লেটে সম্পাদনা করুন।';
  }
  const pricing = resolveServicePricing(payload);
  return pricing.ok ? null : PRICING_ERROR_MESSAGES_BN[pricing.code];
}
