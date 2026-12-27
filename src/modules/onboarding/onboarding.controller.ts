import type { Request, Response } from 'express';
import { z } from 'zod';
import { UnauthorizedError } from '../../shared/errors/http.errors.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { assertDynamicOnboardingEnabled, getOnboardingService, type WorkflowApp } from './onboarding.service.js';

const workflowKey = z.string().regex(/^[a-z0-9_]{1,64}$/);
const stepIdSchema = z.string().regex(/^[a-z0-9_]{1,64}$/);

function subject(req: Request): string {
  if (!req.user?.id) throw new UnauthorizedError();
  return req.user.id;
}

/** The app scope is fixed by which router the controller is mounted on, never by the request. */
export class OnboardingController {
  constructor(private readonly app: WorkflowApp) {}

  async get(req: Request, res: Response): Promise<void> {
    assertDynamicOnboardingEnabled();
    sendSuccess(res, await getOnboardingService().get(subject(req), workflowKey.parse(req.params['workflowKey']), this.app));
  }

  async save(req: Request, res: Response): Promise<void> {
    assertDynamicOnboardingEnabled();
    const key = workflowKey.parse(req.params['workflowKey']);
    const stepId = stepIdSchema.parse(req.params['stepId']);
    sendSuccess(res, await getOnboardingService().save(subject(req), key, stepId, req.body?.value, this.app));
  }

  async complete(req: Request, res: Response): Promise<void> {
    assertDynamicOnboardingEnabled();
    sendSuccess(res, await getOnboardingService().complete(subject(req), workflowKey.parse(req.params['workflowKey']), this.app));
  }

}
