import { beforeEach, describe, expect, it, vi } from 'vitest';

type Progress = { id: string; subjectId: string; app: string; workflowKey: string; version: number; status: string; currentStep: string | null };
type Answer = { id: string; progressId: string; stepId: string; value: unknown };

const store = vi.hoisted(() => ({ progress: [] as Progress[], answers: [] as Answer[], seq: 0 }));

function withAnswers(progress: Progress | undefined) {
  return progress ? { ...progress, answers: store.answers.filter((a) => a.progressId === progress.id).map((a) => ({ ...a })) } : null;
}

vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    onboardingProgress: {
      findUnique: async ({ where }: { where: { subjectId_app_workflowKey_version: Omit<Progress, 'id' | 'status' | 'currentStep'> } }) => {
        const k = where.subjectId_app_workflowKey_version;
        return withAnswers(store.progress.find((p) => p.subjectId === k.subjectId && p.app === k.app && p.workflowKey === k.workflowKey && p.version === k.version));
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const found = withAnswers(store.progress.find((p) => p.id === where.id));
        if (!found) throw new Error('not found');
        return found;
      },
      upsert: async ({ where, create, update }: { where: { subjectId_app_workflowKey_version: Omit<Progress, 'id' | 'status' | 'currentStep'> }; create: Omit<Progress, 'id'>; update: Partial<Progress> }) => {
        const k = where.subjectId_app_workflowKey_version;
        const found = store.progress.find((p) => p.subjectId === k.subjectId && p.app === k.app && p.workflowKey === k.workflowKey && p.version === k.version);
        if (found) { Object.assign(found, update); return { ...found }; }
        const created = { ...create, id: `p${(store.seq += 1)}` } as Progress;
        store.progress.push(created);
        return { ...created };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Progress> }) => {
        const found = store.progress.find((p) => p.id === where.id)!;
        Object.assign(found, data);
        return withAnswers(found);
      },
    },
    onboardingAnswer: {
      upsert: async ({ where, create, update }: { where: { progressId_stepId: { progressId: string; stepId: string } }; create: Omit<Answer, 'id'>; update: { value: unknown } }) => {
        const found = store.answers.find((a) => a.progressId === where.progressId_stepId.progressId && a.stepId === where.progressId_stepId.stepId);
        if (found) { found.value = update.value; return found; }
        const created = { ...create, id: `a${(store.seq += 1)}` };
        store.answers.push(created);
        return created;
      },
      deleteMany: async ({ where }: { where: { progressId: string; stepId: { in: string[] } } }) => {
        store.answers = store.answers.filter((a) => !(a.progressId === where.progressId && where.stepId.in.includes(a.stepId)));
        return { count: 0 };
      },
    },
  }),
}));

vi.mock('../auth/mobile-express.middleware.js', () => ({ authenticateMobileCustomer: vi.fn() }));

import {
  assertDynamicOnboardingEnabled, evaluateCondition, getDefinition, getOnboardingService,
  staleStepIds, validateAnswer, visibleSteps, type WorkflowStep,
} from './onboarding.service.js';
import { isPartnerOnboardingUser } from './onboarding-partner.middleware.js';

const KEY = 'customer_context_v1';
const svc = () => getOnboardingService();

beforeEach(() => {
  store.progress = []; store.answers = []; store.seq = 0;
  delete process.env['DYNAMIC_ONBOARDING_ENABLED'];
});

describe('condition grammar', () => {
  it('supports only equality and membership', () => {
    expect(evaluateCondition({ field: 'context', equals: 'PET' }, { context: 'PET' })).toBe(true);
    expect(evaluateCondition({ field: 'context', equals: 'PET' }, { context: 'FARM' })).toBe(false);
    expect(evaluateCondition({ field: 'context', in: ['PET', 'BOTH'] }, { context: 'BOTH' })).toBe(true);
    expect(evaluateCondition({ field: 'context', in: ['PET', 'BOTH'] }, { context: 'FARM' })).toBe(false);
  });
  it('treats a missing controlling answer as not applicable, and no condition as always applicable', () => {
    expect(evaluateCondition({ field: 'context', equals: 'PET' }, {})).toBe(false);
    expect(evaluateCondition(undefined, {})).toBe(true);
    expect(evaluateCondition({ field: 'context' }, { context: 'PET' })).toBe(false);
  });
  it('shows the right steps per context', () => {
    const def = getDefinition(KEY);
    const ids = (c: string) => visibleSteps(def, { context: c }).map((s) => s.id);
    expect(ids('PET')).toEqual(['context', 'pet_kinds']);
    expect(ids('FARM')).toEqual(['context', 'farm_kinds']);
    expect(ids('BOTH')).toEqual(['context', 'pet_kinds', 'farm_kinds']);
  });
});

describe('answer validation', () => {
  const step = (over: Partial<WorkflowStep>): WorkflowStep => ({ id: 's', type: 'text', label: { bn: 'x', en: 'x' }, ...over });
  it('single_choice accepts only listed options', () => {
    const s = step({ type: 'single_choice', options: ['A', 'B'] });
    expect(() => validateAnswer(s, 'A')).not.toThrow();
    expect(() => validateAnswer(s, 'C')).toThrow('Invalid answer');
    expect(() => validateAnswer(s, ['A'])).toThrow('Invalid answer');
  });
  it('multi_choice rejects unknown, duplicate, non-string and (when required) empty values', () => {
    const s = step({ type: 'multi_choice', options: ['A', 'B'], required: true });
    expect(() => validateAnswer(s, ['A', 'B'])).not.toThrow();
    expect(() => validateAnswer(s, ['A', 'A'])).toThrow('Invalid answer');
    expect(() => validateAnswer(s, ['Z'])).toThrow('Invalid answer');
    expect(() => validateAnswer(s, [1])).toThrow('Invalid answer');
    expect(() => validateAnswer(s, [])).toThrow('Invalid answer');
    expect(() => validateAnswer(s, 'A')).toThrow('Invalid answer');
  });
  it('validates text, number, date, location and file', () => {
    expect(() => validateAnswer(step({ type: 'text' }), 'x'.repeat(2001))).toThrow();
    expect(() => validateAnswer(step({ type: 'text', required: true }), '   ')).toThrow();
    expect(() => validateAnswer(step({ type: 'number' }), Number.NaN)).toThrow();
    expect(() => validateAnswer(step({ type: 'number' }), 12)).not.toThrow();
    expect(() => validateAnswer(step({ type: 'date' }), '2026-12-27')).not.toThrow();
    expect(() => validateAnswer(step({ type: 'date' }), 'tomorrow')).toThrow();
    expect(() => validateAnswer(step({ type: 'location' }), { lat: 24.0, lng: 89.9 })).not.toThrow();
    expect(() => validateAnswer(step({ type: 'location' }), { lat: 124, lng: 89.9 })).toThrow();
    expect(() => validateAnswer(step({ type: 'file' }), '')).toThrow();
  });
});

describe('workflow allowlist and app scope', () => {
  it('rejects unknown workflow keys', () => {
    expect(() => getDefinition('unknown')).toThrow('Workflow not found');
    expect(() => getDefinition('../customer_context_v1')).toThrow('Workflow not found');
  });
  it('keeps partner and customer workflows apart', async () => {
    await expect(svc().get('u1', 'partner_context_v1', 'USER')).rejects.toThrow('Workflow not found');
    await expect(svc().get('u1', KEY, 'PARTNER')).rejects.toThrow('Workflow not found');
    await expect(svc().save('u1', 'partner_context_v1', 'service_focus', 'HOME_VISIT', 'USER')).rejects.toThrow('Workflow not found');
  });
  it('partner workflow does not ask partners customer questions', () => {
    expect(getDefinition('partner_context_v1').steps.map((s) => s.id)).toEqual(['service_focus']);
  });
});

describe('save / resume / complete', () => {
  it('saves, resumes and is idempotent', async () => {
    await svc().save('u1', KEY, 'context', 'PET');
    const again = await svc().save('u1', KEY, 'context', 'PET');
    expect(again.answers).toHaveLength(1);
    const resumed = await svc().get('u1', KEY);
    expect(resumed.progress?.currentStep).toBe('context');
    expect(resumed.progress?.status).toBe('IN_PROGRESS');
    expect(resumed.progress?.answers[0]?.value).toBe('PET');
  });
  it('rejects unknown steps and invalid values without writing', async () => {
    await expect(svc().save('u1', KEY, 'nope', 'PET')).rejects.toThrow('Step not found');
    await expect(svc().save('u1', KEY, 'context', 'ROBOT')).rejects.toThrow('Invalid answer');
    expect(store.progress).toHaveLength(0);
  });
  it('rejects an answer for a step that does not apply', async () => {
    await expect(svc().save('u1', KEY, 'pet_kinds', ['DOG'])).rejects.toThrow('does not apply');
    await svc().save('u1', KEY, 'context', 'FARM');
    await expect(svc().save('u1', KEY, 'pet_kinds', ['DOG'])).rejects.toThrow('does not apply');
  });
  it('removes dependent answers when the controlling answer changes', async () => {
    await svc().save('u1', KEY, 'context', 'BOTH');
    await svc().save('u1', KEY, 'pet_kinds', ['DOG']);
    await svc().save('u1', KEY, 'farm_kinds', ['COW']);
    const after = await svc().save('u1', KEY, 'context', 'PET');
    expect(after.answers.map((a) => a.stepId).sort()).toEqual(['context', 'pet_kinds']);
  });
  it('refuses to complete before starting or with a required answer missing', async () => {
    await expect(svc().complete('u1', KEY)).rejects.toThrow('Save required answers first');
    await svc().save('u1', KEY, 'context', 'BOTH');
    await svc().save('u1', KEY, 'pet_kinds', ['DOG']);
    await expect(svc().complete('u1', KEY)).rejects.toThrow('Missing answer: farm_kinds');
  });
  it('completes when every visible required step is answered, and reopens on edit', async () => {
    await svc().save('u1', KEY, 'context', 'PET');
    await svc().save('u1', KEY, 'pet_kinds', ['DOG', 'CAT']);
    expect((await svc().complete('u1', KEY)).status).toBe('COMPLETED');
    expect((await svc().complete('u1', KEY)).status).toBe('COMPLETED');
    expect((await svc().save('u1', KEY, 'pet_kinds', ['BIRD'])).status).toBe('IN_PROGRESS');
  });
  it('lets a partner finish without answering the optional step', async () => {
    await svc().save('p1', 'partner_context_v1', 'service_focus', 'BOTH', 'PARTNER');
    await svc().save('p1', 'partner_context_v1', 'service_focus', 'HOME_VISIT', 'PARTNER');
    expect((await svc().complete('p1', 'partner_context_v1', 'PARTNER')).status).toBe('COMPLETED');
  });
  it('finds stale answers to a fixed point', () => {
    const def = getDefinition(KEY);
    expect(staleStepIds(def, { context: 'PET', pet_kinds: ['DOG'], farm_kinds: ['COW'] })).toEqual(['farm_kinds']);
    expect(staleStepIds(def, { pet_kinds: ['DOG'] })).toEqual(['pet_kinds']);
    expect(staleStepIds(def, { context: 'BOTH', pet_kinds: ['DOG'] })).toEqual([]);
  });
});

describe('subject isolation (IDOR)', () => {
  it('never exposes or alters another subject\'s progress', async () => {
    await svc().save('alice', KEY, 'context', 'PET');
    await svc().save('alice', KEY, 'pet_kinds', ['DOG']);
    expect((await svc().get('bob', KEY)).progress).toBeNull();
    await expect(svc().complete('bob', KEY)).rejects.toThrow('Save required answers first');
    await svc().save('bob', KEY, 'context', 'FARM');
    const alice = await svc().get('alice', KEY);
    expect(alice.progress?.answers.find((a) => a.stepId === 'context')?.value).toBe('PET');
    expect(store.progress.map((p) => p.subjectId).sort()).toEqual(['alice', 'bob']);
  });
  it('keeps the same subject separate across customer and partner scopes', async () => {
    await svc().save('u1', KEY, 'context', 'PET');
    await svc().save('u1', 'partner_context_v1', 'service_focus', 'BOTH', 'PARTNER');
    expect(store.progress.map((p) => p.app).sort()).toEqual(['PARTNER', 'USER']);
  });
});

describe('feature flag', () => {
  it('is OFF by default and ON only for an explicit true', () => {
    expect(() => assertDynamicOnboardingEnabled()).toThrow('not available');
    process.env['DYNAMIC_ONBOARDING_ENABLED'] = 'yes';
    expect(() => assertDynamicOnboardingEnabled()).toThrow('not available');
    process.env['DYNAMIC_ONBOARDING_ENABLED'] = ' TRUE ';
    expect(() => assertDynamicOnboardingEnabled()).not.toThrow();
  });
});

describe('partner access', () => {
  it('lets a new applicant (CUSTOMER) and approved partners in, but not support/admin or inactive users', () => {
    expect(isPartnerOnboardingUser({ role: 'CUSTOMER', status: 'ACTIVE' } as never)).toBe(true);
    expect(isPartnerOnboardingUser({ role: 'DOCTOR', status: 'ACTIVE' } as never)).toBe(true);
    expect(isPartnerOnboardingUser({ role: 'AI_TECHNICIAN', status: 'ACTIVE' } as never)).toBe(true);
    expect(isPartnerOnboardingUser({ role: 'HEALTH_WORKER', status: 'ACTIVE' } as never)).toBe(true);
    expect(isPartnerOnboardingUser({ role: 'ADMIN', status: 'ACTIVE' } as never)).toBe(false);
    expect(isPartnerOnboardingUser({ role: 'SUPPORT', status: 'ACTIVE' } as never)).toBe(false);
    expect(isPartnerOnboardingUser({ role: 'DOCTOR', status: 'SUSPENDED' } as never)).toBe(false);
    expect(isPartnerOnboardingUser(null)).toBe(false);
  });
});
