import type { OnboardingProgress, OnboardingAnswer } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/http.errors.js';

export function dynamicOnboardingEnabled(): boolean {
  return (process.env['DYNAMIC_ONBOARDING_ENABLED'] ?? 'false').trim().toLowerCase() === 'true';
}

export function assertDynamicOnboardingEnabled(): void {
  if (!dynamicOnboardingEnabled()) {
    throw new NotFoundError('ONBOARDING_DISABLED', 'Onboarding is not available');
  }
}

export type WorkflowApp = 'USER' | 'PARTNER';
export type StepType = 'single_choice' | 'multi_choice' | 'text' | 'number' | 'date' | 'location' | 'file';
export type WorkflowStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'PAUSED' | 'COMPLETED';

/** Only `field == value` and `field in [values]`. No expressions, no client-supplied rules. */
export type Condition = { field: string; equals?: string; in?: string[] };
type Label = { bn: string; en: string; needsReview?: boolean };
export type WorkflowStep = {
  id: string;
  type: StepType;
  required?: boolean;
  label: Label;
  help?: Label;
  options?: readonly string[];
  optionLabels?: Readonly<Record<string, Label>>;
  condition?: Condition;
};
export type WorkflowDefinition = {
  app: WorkflowApp;
  workflowKey: string;
  version: number;
  steps: readonly WorkflowStep[];
};

// Wording below is product copy, not clinical content. Every label is flagged for owner review.
const customerContextDefinition: WorkflowDefinition = {
  app: 'USER', workflowKey: 'customer_context_v1', version: 1,
  steps: [
    {
      id: 'context', type: 'single_choice', required: true,
      label: { bn: 'আপনি কী ধরনের ব্যবহারকারী?', en: 'Which type of user are you?', needsReview: true },
      help: { bn: 'পরে যেকোনো সময় বদলাতে পারবেন।', en: 'You can change this later.', needsReview: true },
      options: ['PET', 'FARM', 'BOTH'],
      optionLabels: {
        PET: { bn: 'পোষা প্রাণীর মালিক', en: 'Pet owner', needsReview: true },
        FARM: { bn: 'খামারি', en: 'Farmer', needsReview: true },
        BOTH: { bn: 'দুটোই', en: 'Both', needsReview: true },
      },
    },
    {
      id: 'pet_kinds', type: 'multi_choice', required: true,
      condition: { field: 'context', in: ['PET', 'BOTH'] },
      label: { bn: 'আপনার কোন কোন পোষা প্রাণী আছে?', en: 'Which pets do you have?', needsReview: true },
      options: ['DOG', 'CAT', 'BIRD', 'OTHER'],
      optionLabels: {
        DOG: { bn: 'কুকুর', en: 'Dog', needsReview: true },
        CAT: { bn: 'বিড়াল', en: 'Cat', needsReview: true },
        BIRD: { bn: 'পাখি', en: 'Bird', needsReview: true },
        OTHER: { bn: 'অন্যান্য', en: 'Other', needsReview: true },
      },
    },
    {
      id: 'farm_kinds', type: 'multi_choice', required: true,
      condition: { field: 'context', in: ['FARM', 'BOTH'] },
      label: { bn: 'আপনার খামারে কোন কোন প্রাণী আছে?', en: 'Which animals are on your farm?', needsReview: true },
      options: ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CHICKEN', 'DUCK', 'OTHER'],
      optionLabels: {
        COW: { bn: 'গরু', en: 'Cattle', needsReview: true },
        BUFFALO: { bn: 'মহিষ', en: 'Buffalo', needsReview: true },
        GOAT: { bn: 'ছাগল', en: 'Goat', needsReview: true },
        SHEEP: { bn: 'ভেড়া', en: 'Sheep', needsReview: true },
        CHICKEN: { bn: 'মুরগি', en: 'Chicken', needsReview: true },
        DUCK: { bn: 'হাঁস', en: 'Duck', needsReview: true },
        OTHER: { bn: 'অন্যান্য', en: 'Other', needsReview: true },
      },
    },
  ],
};

// Partners are not asked who they are: the role and documents come from the existing application, and the
// server-side readiness service (shown by the partner app's existing readiness page) is the only authority on what is missing.
const partnerContextDefinition: WorkflowDefinition = {
  app: 'PARTNER', workflowKey: 'partner_context_v1', version: 1,
  steps: [{
    id: 'service_focus', type: 'single_choice', required: false,
    label: { bn: 'আপনি কোন ধরনের সেবা আগে চালু করতে চান?', en: 'Which service do you want to start with?', needsReview: true },
    options: ['ONLINE_CONSULTATION', 'HOME_VISIT', 'BOTH'],
    optionLabels: {
      ONLINE_CONSULTATION: { bn: 'অনলাইন পরামর্শ', en: 'Online consultation', needsReview: true },
      HOME_VISIT: { bn: 'বাসায় গিয়ে সেবা', en: 'Home visit', needsReview: true },
      BOTH: { bn: 'দুটোই', en: 'Both', needsReview: true },
    },
  }],
};

const definitions = new Map<string, WorkflowDefinition>([
  [customerContextDefinition.workflowKey, customerContextDefinition],
  [partnerContextDefinition.workflowKey, partnerContextDefinition],
]);

export function getDefinition(workflowKey: string): WorkflowDefinition {
  const definition = definitions.get(workflowKey);
  if (!definition) throw new NotFoundError('ONBOARDING_WORKFLOW_NOT_FOUND', 'Workflow not found');
  return definition;
}

export function evaluateCondition(condition: Condition | undefined, answers: Record<string, unknown>): boolean {
  if (!condition) return true;
  const value = answers[condition.field];
  if (value === undefined) return false;
  if (condition.equals !== undefined) return value === condition.equals;
  if (condition.in !== undefined) return condition.in.includes(String(value));
  return false;
}

function invalid(step: WorkflowStep): ValidationError {
  return new ValidationError('ONBOARDING_INVALID_ANSWER', `Invalid answer for ${step.id}`);
}

export function validateAnswer(step: WorkflowStep, value: unknown): void {
  switch (step.type) {
    case 'single_choice':
      if (typeof value !== 'string' || !step.options?.includes(value)) throw invalid(step);
      return;
    case 'multi_choice': {
      if (!Array.isArray(value) || value.length > 20) throw invalid(step);
      if (step.required && value.length === 0) throw invalid(step);
      const seen = new Set<unknown>();
      for (const item of value) {
        if (typeof item !== 'string' || seen.has(item)) throw invalid(step);
        if (step.options && !step.options.includes(item)) throw invalid(step);
        seen.add(item);
      }
      return;
    }
    case 'text':
      if (typeof value !== 'string' || value.length > 2000) throw invalid(step);
      if (step.required && value.trim().length === 0) throw invalid(step);
      return;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid(step);
      return;
    case 'date':
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value) || Number.isNaN(Date.parse(value))) throw invalid(step);
      return;
    case 'location': {
      const point = value as { lat?: unknown; lng?: unknown } | null;
      const ok = !!point && typeof point === 'object'
        && typeof point.lat === 'number' && typeof point.lng === 'number'
        && point.lat >= -90 && point.lat <= 90 && point.lng >= -180 && point.lng <= 180;
      if (!ok) throw invalid(step);
      return;
    }
    case 'file':
      if (typeof value !== 'string' || value.length === 0 || value.length > 128) throw invalid(step);
      return;
    default:
      throw invalid(step);
  }
}

export type ProgressWithAnswers = OnboardingProgress & { answers: OnboardingAnswer[] };

function answerMap(answers: readonly { stepId: string; value: unknown }[]): Record<string, unknown> {
  return Object.fromEntries(answers.map((answer) => [answer.stepId, answer.value]));
}

/** Steps whose condition currently holds, in definition order. */
export function visibleSteps(definition: WorkflowDefinition, answers: Record<string, unknown>): WorkflowStep[] {
  return definition.steps.filter((step) => evaluateCondition(step.condition, answers));
}

/** Ids of stored answers that no longer apply (their controlling answer changed). Resolved to a fixed point. */
export function staleStepIds(definition: WorkflowDefinition, answers: Record<string, unknown>): string[] {
  const remaining = { ...answers };
  const removed: string[] = [];
  for (let i = 0; i <= definition.steps.length; i += 1) {
    const dropped = definition.steps.filter((step) => remaining[step.id] !== undefined && !evaluateCondition(step.condition, remaining));
    if (dropped.length === 0) break;
    for (const step of dropped) {
      delete remaining[step.id];
      removed.push(step.id);
    }
  }
  return removed;
}

export class OnboardingService {
  async get(subjectId: string, workflowKey: string, app: WorkflowApp = 'USER'): Promise<{ definition: WorkflowDefinition; progress: ProgressWithAnswers | null }> {
    const definition = getDefinition(workflowKey);
    if (definition.app !== app) throw new NotFoundError('ONBOARDING_WORKFLOW_NOT_FOUND', 'Workflow not found');
    const progress = await getPrisma().onboardingProgress.findUnique({
      where: { subjectId_app_workflowKey_version: { subjectId, app: definition.app, workflowKey, version: definition.version } },
      include: { answers: true },
    });
    return { definition, progress };
  }

  async save(subjectId: string, workflowKey: string, stepId: string, value: unknown, app: WorkflowApp = 'USER'): Promise<ProgressWithAnswers> {
    const { definition, progress: existing } = await this.get(subjectId, workflowKey, app);
    const step = definition.steps.find((candidate) => candidate.id === stepId);
    if (!step) throw new NotFoundError('ONBOARDING_STEP_NOT_FOUND', 'Step not found');
    validateAnswer(step, value);
    const others = answerMap((existing?.answers ?? []).filter((answer: OnboardingAnswer) => answer.stepId !== stepId));
    if (!evaluateCondition(step.condition, others)) {
      throw new ConflictError('ONBOARDING_STEP_NOT_APPLICABLE', `Step ${stepId} does not apply to the current answers`);
    }
    const prisma = getPrisma();
    const progress = await prisma.onboardingProgress.upsert({
      where: { subjectId_app_workflowKey_version: { subjectId, app: definition.app, workflowKey, version: definition.version } },
      create: { subjectId, app: definition.app, workflowKey, version: definition.version, status: 'IN_PROGRESS', currentStep: stepId },
      update: { status: 'IN_PROGRESS', currentStep: stepId },
    });
    await prisma.onboardingAnswer.upsert({
      where: { progressId_stepId: { progressId: progress.id, stepId } },
      create: { progressId: progress.id, stepId, value: value as object },
      update: { value: value as object },
    });
    const withAnswers = await prisma.onboardingProgress.findUniqueOrThrow({ where: { id: progress.id }, include: { answers: true } });
    const stale = staleStepIds(definition, answerMap(withAnswers.answers));
    if (stale.length === 0) return withAnswers;
    await prisma.onboardingAnswer.deleteMany({ where: { progressId: progress.id, stepId: { in: stale } } });
    return prisma.onboardingProgress.findUniqueOrThrow({ where: { id: progress.id }, include: { answers: true } });
  }

  async complete(subjectId: string, workflowKey: string, app: WorkflowApp = 'USER'): Promise<ProgressWithAnswers> {
    const { definition, progress } = await this.get(subjectId, workflowKey, app);
    if (!progress) throw new ConflictError('ONBOARDING_NOT_STARTED', 'Save required answers first');
    const answers = answerMap(progress.answers);
    for (const step of visibleSteps(definition, answers)) {
      const value = answers[step.id];
      if (value === undefined) {
        if (step.required) throw new ValidationError('ONBOARDING_REQUIRED_ANSWER', `Missing answer: ${step.id}`);
        continue;
      }
      validateAnswer(step, value);
    }
    return getPrisma().onboardingProgress.update({ where: { id: progress.id }, data: { status: 'COMPLETED' }, include: { answers: true } });
  }
}

let service: OnboardingService | undefined;
export function getOnboardingService(): OnboardingService { return service ??= new OnboardingService(); }
export { definitions };
