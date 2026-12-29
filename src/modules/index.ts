export { createAuthModule, AuthModule } from './auth/index.js';
export { createUsersModule, UsersModule } from './users/index.js';
export { createDoctorsModule, DoctorsModule } from './doctors/index.js';
export { createLeadsModule, LeadsModule } from './leads/index.js';
export { createAnimalsModule, AnimalsModule } from './animals/index.js';
export { createClinicsModule, ClinicsModule } from './clinics/index.js';
export { createAiVeterinaryCoreModule, AiVeterinaryCoreModule, getAiVeterinaryCoreService } from './ai-veterinary-core/index.js';
export { createAiModule, createAiAdminModule, AiModule, AiAdminModule } from './ai/index.js';
export { createNotificationsModule, NotificationsModule } from './notifications/index.js';
export { createMediaModule, MediaModule } from './media/index.js';
export { createIdentityModule, IdentityModule } from './identity/index.js';
export { createAreaEngineModule, AreaEngineModule } from './area-engine/index.js';
export { createTreatmentWorkflowModule, TreatmentWorkflowModule } from './treatment-workflow/index.js';
export { createVoiceAssistantModule, VoiceAssistantModule } from './voice-assistant/index.js';
export { createOnboardingModule } from './onboarding/index.js';
export { createSyncModule, SyncModule, createOfflineModule, OfflineModule } from './offline-architecture/index.js';
export { createFeedConsumptionModule, FeedConsumptionModule } from './feed-consumption/index.js';
export { createFeedRecommendationModule, FeedRecommendationModule } from './feed-recommendation/index.js';
export { createDiscoveryModule, DiscoveryModule } from './discovery/index.js';
export { createHaatModule, HaatModule } from './haat/index.js';
// COMMUNITY BEGIN
export { createCommunityModule, CommunityModule } from './community/index.js';
// COMMUNITY END

import { createAiModule, createAiAdminModule } from './ai/index.js';
import { createAnimalsModule } from './animals/index.js';
import { createAreaEngineModule } from './area-engine/index.js';
import { createAuthModule } from './auth/index.js';
import { createClinicsModule } from './clinics/index.js';
import { createDiscoveryModule } from './discovery/index.js';
import { createDoctorsModule } from './doctors/index.js';
import { createFeedConsumptionModule } from './feed-consumption/index.js';
import { createFeedRecommendationModule } from './feed-recommendation/index.js';
import { createHaatModule } from './haat/index.js';
// COMMUNITY BEGIN
import { createCommunityModule } from './community/index.js';
// COMMUNITY END
import { createLeadsModule } from './leads/index.js';
import { createMediaModule } from './media/index.js';
import { createNotificationsModule } from './notifications/index.js';
import { createSyncModule, createOfflineModule } from './offline-architecture/index.js';
import { createPublicShowcaseModule } from './public-showcase/public-showcase.module.js';
import { createTreatmentWorkflowModule } from './treatment-workflow/index.js';
import { createUsersModule } from './users/index.js';
import { createVoiceAssistantModule } from './voice-assistant/index.js';
import { createOnboardingModule } from './onboarding/index.js';
import { filterFoundationModules } from '../shared/config/foundation-modules.config.js';
import type { ModuleDefinition } from '../shared/module/module.types.js';

export function createAllModules(): ModuleDefinition[] {
  const modules: ModuleDefinition[] = [
    createAuthModule(),
    createHaatModule(),
    // COMMUNITY BEGIN
    createCommunityModule(),
    // COMMUNITY END
    createAreaEngineModule(),
    createTreatmentWorkflowModule(),
    createVoiceAssistantModule(),
    createOnboardingModule(),
    createSyncModule(),
    createOfflineModule(),
    createUsersModule(),
    createDoctorsModule(),
    createLeadsModule(),
    createAnimalsModule(),
    createClinicsModule(),
    createNotificationsModule(),
    createAiModule(),
    createAiAdminModule(),
    createMediaModule(),
    createFeedConsumptionModule(),
    createFeedRecommendationModule(),
    createDiscoveryModule(),
    createPublicShowcaseModule(),
  ];

  return filterFoundationModules(modules);
}
