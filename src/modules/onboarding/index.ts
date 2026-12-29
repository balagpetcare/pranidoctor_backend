import { Router } from 'express';
import type { ModuleDefinition } from '../../shared/module/module.types.js';
import { createOnboardingRouter } from './onboarding.routes.js';

export function createOnboardingModule(): ModuleDefinition {
  return {
    metadata: { name: 'onboarding', version: '1.0.0', dependencies: ['auth'], description: 'Static dynamic onboarding engine' },
    router: createOnboardingRouter(),
    services: new Map(),
    async initialize() {},
    async shutdown() {},
  };
}
