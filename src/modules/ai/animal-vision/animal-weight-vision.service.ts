import type { AiVisionImage } from '../providers/core/ai-provider.types.js';
import { getProviderRuntimeConfig } from '../providers/provider-config.js';
import { ensureAiProvidersBootstrapped } from '../providers/provider-factory.js';
import { getAiProviderRegistry } from '../providers/provider-registry.js';
import { getAiSettingsService } from '../settings/ai-settings.service.js';

/** Settings key the admin AI panel writes to choose the provider/model for weight estimation. */
export const ANIMAL_WEIGHT_VISION_SETTINGS_KEY = 'animal.weight_vision';

export type AnimalWeightVisionConfig = {
  enabled: boolean;
  providerKey: string;
  modelKey: string | null;
  minConfidence: number;
};

export type AnimalVisionOption = {
  providerKey: string;
  displayName: string;
  configured: boolean;
  defaultVisionModel: string | null;
};

export type AnimalPhotoForVision = { angle: string; base64: string; mimeType: string };

export type AnimalVisionRequest = {
  speciesCode: string;
  speciesLabelEn: string;
  sex: string | null;
  ageMonths: number | null;
  photos: AnimalPhotoForVision[];
};

export type RawVisionAnswer = { text: string; providerKey: string; model: string };

const DEFAULT_MIN_CONFIDENCE = 0.4;

export async function getAnimalWeightVisionConfig(): Promise<AnimalWeightVisionConfig | null> {
  const row = await getAiSettingsService().getSetting('platform', ANIMAL_WEIGHT_VISION_SETTINGS_KEY);
  if (!row) return null;
  const j = row.settingsJson as Record<string, unknown>;
  if (j.enabled !== true || typeof j.providerKey !== 'string' || !j.providerKey) return null;
  return {
    enabled: true,
    providerKey: j.providerKey,
    modelKey: typeof j.modelKey === 'string' && j.modelKey ? j.modelKey : null,
    minConfidence: typeof j.minConfidence === 'number' ? j.minConfidence : DEFAULT_MIN_CONFIDENCE,
  };
}

/** Providers an admin can pick from: every registered provider that can read images. */
export function listAnimalVisionOptions(): AnimalVisionOption[] {
  ensureAiProvidersBootstrapped();
  return getAiProviderRegistry()
    .list()
    .filter((p) => p.capabilities.includes('vision'))
    .map((p) => {
      let defaultVisionModel: string | null = null;
      try {
        defaultVisionModel = getProviderRuntimeConfig(p.key as never).visionModel || null;
      } catch {
        defaultVisionModel = null;
      }
      return {
        providerKey: p.key,
        displayName: p.displayName,
        configured: p.isConfigured(),
        defaultVisionModel,
      };
    });
}

export function buildWeightPrompt(r: AnimalVisionRequest): string {
  const facts = [
    `Species: ${r.speciesLabelEn} (${r.speciesCode})`,
    r.sex ? `Sex: ${r.sex}` : null,
    r.ageMonths != null ? `Age: about ${r.ageMonths} months` : null,
    `Photos: ${r.photos.map((p) => p.angle).join(', ')}`,
  ].filter(Boolean);
  return [
    'You are a veterinary assistant. Estimate this animal\'s live body weight in kilograms from the photos.',
    ...facts,
    'Be conservative; a photo estimate is approximate. If the animal is not clearly visible, say so with low confidence.',
    'Reply with ONLY a JSON object, no other text:',
    '{"estimatedWeightKg": number, "confidence": number between 0 and 1,',
    ' "detectedColor": string or null, "bodyCondition": "THIN" | "NORMAL" | "FAT" | null}',
  ].join('\n');
}

/** Sends the photos to the admin-selected provider and returns the raw text answer. */
export async function askVisionForAnimalWeight(
  config: AnimalWeightVisionConfig,
  request: AnimalVisionRequest,
): Promise<RawVisionAnswer> {
  ensureAiProvidersBootstrapped();
  const provider = getAiProviderRegistry().getOrThrow(config.providerKey);
  if (!provider.capabilities.includes('vision')) throw new Error('PROVIDER_NO_VISION');
  if (!provider.isConfigured()) throw new Error('PROVIDER_NOT_CONFIGURED');

  const images: AiVisionImage[] = request.photos.map((p) => ({
    data: p.base64,
    mimeType: p.mimeType,
    mediaType: 'base64',
  }));
  const out = await provider.vision({
    feature: 'animal_weight_estimate',
    prompt: buildWeightPrompt(request),
    images,
    locale: 'en',
    ...(config.modelKey ? { model: config.modelKey } : {}),
    maxTokens: 300,
    temperature: 0.1,
  });
  return { text: out.content, providerKey: out.provider, model: out.model };
}
