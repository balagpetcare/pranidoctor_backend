import { request as httpRequest } from 'node:http';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../../shared/config/config.loader.js';
import { loadEnvironment } from '../../shared/config/load-env.js';
import { createLogger } from '../../shared/logger/logger.js';
import { errorHandler } from '../../shared/errors/error.handler.js';
import { UnauthorizedError } from '../../shared/errors/http.errors.js';
import { createOnboardingRouter, createPartnerOnboardingRouter } from './onboarding.routes.js';

// ---------------------------------------------------------------------------
// In-memory Prisma. The real middleware (JWT + Redis sessions + a live users
// table) cannot run inside vitest without a seeded database and Redis, so the
// customer authentication step below is faked to set `req.user`; everything
// after it — the partner role gate, the service, the isolation rules — runs
// for real against this in-memory store.
// ---------------------------------------------------------------------------

type Progress = {
  id: string;
  subjectId: string;
  app: string;
  workflowKey: string;
  version: number;
  status: string;
  currentStep: string | null;
};
type Answer = { id: string; progressId: string; stepId: string; value: unknown };
type User = { id: string; role: string; status: string };

const store = vi.hoisted(() => ({
  users: new Map<string, User>(),
  progress: [] as Progress[],
  answers: [] as Answer[],
  seq: 0,
}));

function withAnswers(progress: Progress | undefined) {
  return progress
    ? {
        ...progress,
        answers: store.answers.filter((a) => a.progressId === progress.id).map((a) => ({ ...a })),
      }
    : null;
}

vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const user = store.users.get(where.id);
        return user ? { ...user } : null;
      },
    },
    onboardingProgress: {
      findUnique: async ({ where }: { where: { subjectId_app_workflowKey_version: Omit<Progress, 'id' | 'status' | 'currentStep'> } }) => {
        const k = where.subjectId_app_workflowKey_version;
        return withAnswers(
          store.progress.find(
            (p) => p.subjectId === k.subjectId && p.app === k.app && p.workflowKey === k.workflowKey && p.version === k.version,
          ),
        );
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const found = withAnswers(store.progress.find((p) => p.id === where.id));
        if (!found) throw new Error('not found');
        return found;
      },
      upsert: async ({ where, create, update }: {
        where: { subjectId_app_workflowKey_version: Omit<Progress, 'id' | 'status' | 'currentStep'> };
        create: Omit<Progress, 'id'>;
        update: Partial<Progress>;
      }) => {
        const k = where.subjectId_app_workflowKey_version;
        const found = store.progress.find(
          (p) => p.subjectId === k.subjectId && p.app === k.app && p.workflowKey === k.workflowKey && p.version === k.version,
        );
        if (found) {
          Object.assign(found, update);
          return { ...found };
        }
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
      upsert: async ({ where, create, update }: {
        where: { progressId_stepId: { progressId: string; stepId: string } };
        create: Omit<Answer, 'id'>;
        update: { value: unknown };
      }) => {
        const found = store.answers.find(
          (a) => a.progressId === where.progressId_stepId.progressId && a.stepId === where.progressId_stepId.stepId,
        );
        if (found) {
          found.value = update.value;
          return found;
        }
        const created = { ...create, id: `a${(store.seq += 1)}` };
        store.answers.push(created);
        return created;
      },
      deleteMany: async ({ where }: { where: { progressId: string; stepId: { in: string[] } } }) => {
        store.answers = store.answers.filter(
          (a) => !(a.progressId === where.progressId && where.stepId.in.includes(a.stepId)),
        );
        return { count: 0 };
      },
    },
  }),
}));

// Fake customer authentication. In production this is `authenticateMobileCustomer`
// (JWT + Redis session). Here the caller proves identity with
// `Authorization: Bearer <ROLE>:<userId>`, which lets the tests drive the
// partner role gate and the per-user isolation rules.
vi.mock('../auth/mobile-express.middleware.js', () => ({
  authenticateMobileCustomer: vi.fn((req: import('express').Request, _res, next) => {
    const auth = req.headers.authorization ?? '';
    const match = /^Bearer ([A-Z_]+):(.+)$/.exec(auth);
    if (!match) return next(new UnauthorizedError('AUTH_TOKEN_MISSING', 'Authentication required'));
    req.user = { id: match[2], role: match[1] };
    next();
  }),
}));

const CUSTOMER_KEY = 'customer_context_v1';
const PARTNER_KEY = 'partner_context_v1';

function auth(user: string) {
  return { Authorization: `Bearer ${store.users.get(user)?.role}:${user}` };
}

async function httpFetch(
  baseUrl: string,
  path: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = new URL(path, baseUrl);
  return new Promise((resolve, reject) => {
    const headers = { ...(init?.headers ?? {}) };
    if (init?.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const req = httpRequest(url, { method: init?.method ?? 'GET', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(text) as Record<string, unknown>;
        } catch {
          body = { raw: text };
        }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on('error', reject);
    if (init?.body) req.write(init.body);
    req.end();
  });
}

function status(res: { status: number; body: Record<string, unknown> }) {
  return res.status;
}
function errorCode(res: { body: Record<string, unknown> }): string | undefined {
  const error = res.body['error'];
  return error && typeof error === 'object' ? (error as { code?: string }).code : undefined;
}

describe('onboarding routes contract', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    loadEnvironment();
    createLogger(loadConfig());
    const app = express();
    app.use(express.json());
    app.use('/api/mobile/onboarding', createOnboardingRouter());
    app.use('/api/mobile/partner/onboarding', createPartnerOnboardingRouter());
    app.use(errorHandler);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    store.users.clear();
    store.progress = [];
    store.answers = [];
    store.seq = 0;
    store.users.set('customer1', { id: 'customer1', role: 'CUSTOMER', status: 'ACTIVE' });
    store.users.set('customer2', { id: 'customer2', role: 'CUSTOMER', status: 'ACTIVE' });
    store.users.set('doctor1', { id: 'doctor1', role: 'DOCTOR', status: 'ACTIVE' });
    store.users.set('admin1', { id: 'admin1', role: 'ADMIN', status: 'ACTIVE' });
    store.users.set('support1', { id: 'support1', role: 'SUPPORT', status: 'ACTIVE' });
    store.users.set('inactive1', { id: 'inactive1', role: 'CUSTOMER', status: 'INACTIVE' });
    process.env['DYNAMIC_ONBOARDING_ENABLED'] = 'true';
  });

  describe('flag OFF', () => {
    beforeEach(() => {
      delete process.env['DYNAMIC_ONBOARDING_ENABLED'];
    });

    it('GET customer workflow returns 404 ONBOARDING_DISABLED', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}`, { headers: auth('customer1') });
      expect(status(res)).toBe(404);
      expect(errorCode(res)).toBe('ONBOARDING_DISABLED');
    });

    it('PUT partner step returns 404 ONBOARDING_DISABLED', async () => {
      const res = await httpFetch(
        baseUrl,
        `/api/mobile/partner/onboarding/${PARTNER_KEY}/answers/service_focus`,
        { method: 'PUT', headers: auth('doctor1'), body: JSON.stringify({ value: 'ONLINE_CONSULTATION' }) },
      );
      expect(status(res)).toBe(404);
      expect(errorCode(res)).toBe('ONBOARDING_DISABLED');
    });

    it('POST complete returns 404 ONBOARDING_DISABLED and writes nothing', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/complete`, {
        method: 'POST',
        headers: auth('customer1'),
      });
      expect(status(res)).toBe(404);
      expect(errorCode(res)).toBe('ONBOARDING_DISABLED');
      expect(store.progress).toHaveLength(0);
      expect(store.answers).toHaveLength(0);
    });
  });

  describe('partner role gate', () => {
    it('CUSTOMER may use the partner route', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/partner/onboarding/${PARTNER_KEY}`, {
        headers: auth('customer1'),
      });
      expect(status(res)).toBe(200);
      expect(res.body['success']).toBe(true);
      const data = res.body['data'] as { definition?: { workflowKey?: string } };
      expect(data.definition?.workflowKey).toBe(PARTNER_KEY);
    });

    it('DOCTOR may use the partner route', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/partner/onboarding/${PARTNER_KEY}`, {
        headers: auth('doctor1'),
      });
      expect(status(res)).toBe(200);
    });

    it('ADMIN is rejected on the partner route', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/partner/onboarding/${PARTNER_KEY}`, {
        headers: auth('admin1'),
      });
      expect(status(res)).toBe(403);
      expect(errorCode(res)).toBe('PARTNER_AUTH_REQUIRED');
    });

    it('SUPPORT is rejected on the partner route', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/partner/onboarding/${PARTNER_KEY}`, {
        headers: auth('support1'),
      });
      expect(status(res)).toBe(403);
      expect(errorCode(res)).toBe('PARTNER_AUTH_REQUIRED');
    });

    it('an inactive CUSTOMER is rejected on the partner route', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/partner/onboarding/${PARTNER_KEY}`, {
        headers: auth('inactive1'),
      });
      expect(status(res)).toBe(403);
      expect(errorCode(res)).toBe('PARTNER_AUTH_REQUIRED');
    });
  });

  describe('app scope isolation', () => {
    it('the partner router never serves the customer workflow', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/partner/onboarding/${CUSTOMER_KEY}`, {
        headers: auth('doctor1'),
      });
      expect(status(res)).toBe(404);
      expect(errorCode(res)).toBe('ONBOARDING_WORKFLOW_NOT_FOUND');
    });

    it('the customer router never serves the partner workflow', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/onboarding/${PARTNER_KEY}`, {
        headers: auth('customer1'),
      });
      expect(status(res)).toBe(404);
      expect(errorCode(res)).toBe('ONBOARDING_WORKFLOW_NOT_FOUND');
    });
  });

  describe('per-user isolation', () => {
    it('one customer cannot read another customer\u2019s progress', async () => {
      await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/context`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: 'PET' }),
      });
      await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/pet_kinds`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: ['DOG'] }),
      });
      const other = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}`, {
        headers: auth('customer2'),
      });
      expect(status(other)).toBe(200);
      const data = other.body['data'] as { progress?: { answers?: unknown[] } | null };
      expect(data.progress).toBeNull();
    });

    it('one customer cannot modify another customer\u2019s progress', async () => {
      await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/context`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: 'FARM' }),
      });
      await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/context`, {
        method: 'PUT',
        headers: auth('customer2'),
        body: JSON.stringify({ value: 'PET' }),
      });
      const own = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}`, {
        headers: auth('customer1'),
      });
      const ownData = own.body['data'] as { progress?: { answers?: { stepId: string; value: unknown }[] } };
      const ownAnswers = Object.fromEntries((ownData.progress?.answers ?? []).map((a) => [a.stepId, a.value]));
      expect(ownAnswers['context']).toBe('FARM');
      expect(store.progress.filter((p) => p.subjectId === 'customer1')).toHaveLength(1);
      expect(store.progress.filter((p) => p.subjectId === 'customer2')).toHaveLength(1);
    });
  });

  describe('validation and lifecycle', () => {
    it('an invalid single_choice answer is rejected without writing', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/context`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: 'ALIEN' }),
      });
      expect(status(res)).toBe(422);
      expect(errorCode(res)).toBe('ONBOARDING_INVALID_ANSWER');
      expect(store.progress).toHaveLength(0);
      expect(store.answers).toHaveLength(0);
    });

    it('an invalid multi_choice answer is rejected without writing', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/pet_kinds`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: ['DOG', 'DOG'] }),
      });
      expect(status(res)).toBe(422);
      expect(errorCode(res)).toBe('ONBOARDING_INVALID_ANSWER');
      expect(store.answers).toHaveLength(0);
    });

    it('a malformed step id is rejected (422) without writing', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/bad%20id%21`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: 'PET' }),
      });
      expect(status(res)).toBe(422);
      expect(errorCode(res)).toBe('VALIDATION_FAILED');
      expect(store.answers).toHaveLength(0);
    });

    it('an unknown step id is rejected (404) without writing', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/not_a_step`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: 'PET' }),
      });
      expect(status(res)).toBe(404);
      expect(errorCode(res)).toBe('ONBOARDING_STEP_NOT_FOUND');
      expect(store.answers).toHaveLength(0);
    });

    it('complete before any save conflicts', async () => {
      const res = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/complete`, {
        method: 'POST',
        headers: auth('customer1'),
      });
      expect(status(res)).toBe(409);
      expect(errorCode(res)).toBe('ONBOARDING_NOT_STARTED');
    });

    it('saving then completing closes the workflow', async () => {
      const save = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/context`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: 'PET' }),
      });
      expect(status(save)).toBe(200);

      const saveKinds = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/answers/pet_kinds`, {
        method: 'PUT',
        headers: auth('customer1'),
        body: JSON.stringify({ value: ['DOG'] }),
      });
      expect(status(saveKinds)).toBe(200);

      const finish = await httpFetch(baseUrl, `/api/mobile/onboarding/${CUSTOMER_KEY}/complete`, {
        method: 'POST',
        headers: auth('customer1'),
      });
      expect(status(finish)).toBe(200);
      const data = finish.body['data'] as { status?: string };
      expect(data.status).toBe('COMPLETED');
    });

    it('partner step rejects values outside its options', async () => {
      const res = await httpFetch(
        baseUrl,
        `/api/mobile/partner/onboarding/${PARTNER_KEY}/answers/service_focus`,
        { method: 'PUT', headers: auth('doctor1'), body: JSON.stringify({ value: 'NOT_AN_OPTION' }) },
      );
      expect(status(res)).toBe(422);
      expect(errorCode(res)).toBe('ONBOARDING_INVALID_ANSWER');
      expect(store.answers).toHaveLength(0);
    });
  });
});
