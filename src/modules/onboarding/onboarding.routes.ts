import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/middleware/async-handler.js';
import { authenticateMobileCustomer } from '../auth/mobile-express.middleware.js';
import { authenticateMobilePartner } from './onboarding-partner.middleware.js';
import { OnboardingController } from './onboarding.controller.js';
import type { WorkflowApp } from './onboarding.service.js';

function routes(authenticate: RequestHandler, app: WorkflowApp): Router {
  const router = Router();
  const controller = new OnboardingController(app);
  router.use(authenticate);
  router.get('/:workflowKey', asyncHandler(controller.get.bind(controller)));
  router.put('/:workflowKey/answers/:stepId', asyncHandler(controller.save.bind(controller)));
  router.post('/:workflowKey/complete', asyncHandler(controller.complete.bind(controller)));
  return router;
}

export function createOnboardingRouter(): Router { return routes(authenticateMobileCustomer as RequestHandler, 'USER'); }
export function createPartnerOnboardingRouter(): Router { return routes(authenticateMobilePartner as RequestHandler, 'PARTNER'); }
