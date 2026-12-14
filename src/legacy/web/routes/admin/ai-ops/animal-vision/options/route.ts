import { jsonError, jsonOk } from '@/lib/api-response';
import {
  adminErrorMessage,
  requireAiAdminCapability,
} from '../../../../../../../modules/ai/admin/index.js';
import {
  ANIMAL_WEIGHT_VISION_SETTINGS_KEY,
  getAnimalWeightVisionConfig,
  listAnimalVisionOptions,
} from '../../../../../../../modules/ai/animal-vision/animal-weight-vision.service.js';

/**
 * Providers that can read images (for the animal-weight vision selector) and the current choice.
 * The choice itself is saved through PUT /api/admin/ai-ops/settings/animal.weight_vision.
 */
export async function GET() {
  const auth = await requireAiAdminCapability('ai.ops.view');
  if (!auth.ok) return auth.response;
  try {
    return jsonOk({
      settingsKey: ANIMAL_WEIGHT_VISION_SETTINGS_KEY,
      options: listAnimalVisionOptions(),
      current: await getAnimalWeightVisionConfig(),
    });
  } catch (error) {
    return jsonError('AI_ADMIN_ERROR', adminErrorMessage(error, 'Failed to load vision options'), 500);
  }
}
