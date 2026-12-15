/**
 * Generates openapi.json from legacy compat routes + Express module mounts.
 * Documentation only — no API or schema changes.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROUTES_ROOT = join(ROOT, 'src/legacy/web/routes');

const EXPRESS_MODULES = [
  {
    name: 'auth',
    description:
      'Foundation auth (P1-10): delegates to IdentityAuthService + RefreshTokenService — same core as compat /api/mobile/auth/*',
  },
  { name: 'users', description: 'User management' },
  { name: 'doctors', description: 'Doctor profiles' },
  { name: 'leads', description: 'Leads' },
  { name: 'animals', description: 'Animals' },
  { name: 'clinics', description: 'Clinics' },
  { name: 'notifications', description: 'Notifications' },
  { name: 'ai', description: 'AI services' },
  { name: 'media', description: 'Media / uploads' },
];

const STANDARD_RESPONSES = {
  ApiSuccess: {
    type: 'object',
    required: ['ok', 'data'],
    properties: {
      ok: { type: 'boolean', enum: [true] },
      data: {},
    },
  },
  ApiError: {
    type: 'object',
    required: ['ok', 'error'],
    properties: {
      ok: { type: 'boolean', enum: [false] },
      error: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          message: { type: 'string' },
          details: {},
        },
      },
    },
  },
};

function walkRouteFiles(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkRouteFiles(full, files);
    else if (name === 'route.ts') files.push(full);
  }
  return files;
}

function fileToOpenApiPath(routeFile) {
  const rel = relative(ROUTES_ROOT, routeFile).replace(/\\/g, '/').replace(/\/route\.ts$/, '');
  const segments = rel.split('/').map((s) => {
    if (s.startsWith('[') && s.endsWith(']')) {
      const inner = s.slice(1, -1);
      if (inner.startsWith('...')) return `{${inner.slice(3)}}`;
      return `{${inner}}`;
    }
    return s;
  });
  return `/api/${segments.join('/')}`;
}

function main() {
  const legacyPaths = walkRouteFiles(ROUTES_ROOT).map(fileToOpenApiPath).sort();
  const paths = {};
  const tags = new Set(['Health', 'Compat-Legacy']);

  for (const p of legacyPaths) {
    const tag = p.split('/')[2] ?? 'api';
    tags.add(tag);
    paths[p] = {
      get: {
        tags: [tag, 'Compat-Legacy'],
        summary: 'Legacy web handler (GET)',
        responses: {
          200: {
            description: 'Success envelope { ok, data }',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiSuccess' } },
            },
          },
          401: {
            description: 'Unauthorized',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
            },
          },
        },
      },
      post: {
        tags: [tag, 'Compat-Legacy'],
        summary: 'Legacy web handler (POST)',
        requestBody: {
          content: { 'application/json': { schema: { type: 'object' } } },
        },
        responses: {
          200: {
            description: 'Success envelope',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiSuccess' } },
            },
          },
        },
      },
    };
  }

  const adminAiPaths = [
    { path: '/api/admin/ai/usage', summary: 'AI usage dashboard (tokens, daily rollups, budget, alerts)' },
    { path: '/api/admin/ai/costs', summary: 'AI costs dashboard (daily and monthly aggregation)' },
    { path: '/api/admin/ai/providers', summary: 'AI provider validation, health probes, and metrics' },
    { path: '/api/admin/ai/health', summary: 'AI platform health and provider probe history' },
  ];
  for (const { path, summary } of adminAiPaths) {
    tags.add('Admin-AI');
    paths[path] = {
      get: {
        tags: ['Admin-AI', 'Compat-Legacy'],
        summary,
        parameters:
          path.includes('usage') || path.includes('costs')
            ? [{ name: 'sinceDays', in: 'query', schema: { type: 'integer', default: 30 } }]
            : [],
        responses: {
          200: {
            description: 'Success envelope { ok, data }',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiSuccess' } },
            },
          },
          401: {
            description: 'Unauthorized',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
            },
          },
          403: {
            description: 'Forbidden',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
            },
          },
        },
      },
    };
  }

  paths['/health'] = {
    get: { tags: ['Health'], summary: 'Aggregate health (db, redis, storage, queues, memory)' },
  };
  paths['/health/db'] = { get: { tags: ['Health'], summary: 'PostgreSQL health' } };
  paths['/health/redis'] = { get: { tags: ['Health'], summary: 'Redis health' } };
  paths['/health/storage'] = { get: { tags: ['Health'], summary: 'Object storage health' } };
  paths['/health/modules'] = { get: { tags: ['Health'], summary: 'Mounted API modules' } };
  paths['/health/ai'] = {
    get: {
      tags: ['Health', 'Admin-AI'],
      summary: 'AI platform health (providers, kill switch, budget)',
    },
  };
  paths['/api/ping'] = {
    get: {
      tags: ['Compat-Legacy'],
      summary: 'Compat layer smoke test',
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { ok: { type: 'boolean' }, scope: { type: 'string' } },
              },
            },
          },
        },
      },
    },
  };

  const FOUNDATION_AUTH_PATHS = [
    '/api/auth/otp/request',
    '/api/auth/otp/verify',
    '/api/auth/login',
    '/api/auth/token/refresh',
    '/api/auth/refresh',
    '/api/auth/logout',
  ];

  for (const mod of EXPRESS_MODULES) {
    tags.add(`Module-${mod.name}`);
    paths[`/api/${mod.name}`] = {
      get: {
        tags: [`Module-${mod.name}`],
        summary: mod.description,
        description: 'Express module router — see module source for sub-routes.',
      },
    };
    if (mod.name === 'auth') {
      for (const p of FOUNDATION_AUTH_PATHS) {
        paths[p] = {
          post: {
            tags: ['Module-auth', 'Foundation-Auth'],
            summary: p.replace('/api/auth/', ''),
            description:
              'Foundation envelope { success, data }. Delegates to IdentityAuthService (OTP) and RefreshTokenService (refresh) — P1-10.',
            requestBody: {
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            responses: {
              200: { description: 'Success { success, data }' },
              400: { description: 'Client error { success, error }' },
              429: { description: 'Rate limit' },
            },
          },
        };
      }
      tags.add('Foundation-Auth');
    }
  }

  paths['/api/semen-stock/inventory/{inventoryId}'] = {
    get: { tags: ['Semen-Stock'], summary: 'Get owned technician semen inventory', parameters: [{ name: 'inventoryId', in: 'path', required: true, schema: { type: 'string' } }, { name: 'ledger', in: 'query', schema: { type: 'boolean' } }], responses: { 200: { description: 'Inventory balances and optional ledger' }, 401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' }, 404: { description: 'Inventory not found' } } },
  };
  paths['/api/semen-stock/inventory/{inventoryId}/movements'] = {
    get: { tags: ['Semen-Stock'], summary: 'List append-only movements for owned inventory', parameters: [{ name: 'inventoryId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Append-only movement history' }, 401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' }, 404: { description: 'Inventory not found' } } },
    post: { tags: ['Semen-Stock'], summary: 'Apply an idempotent semen stock movement', parameters: [{ name: 'inventoryId', in: 'path', required: true, schema: { type: 'string' } }, { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/SemenStockMovementInput' } } } }, responses: { 201: { description: 'Movement applied' }, 401: { description: 'Unauthorized' }, 409: { description: 'Stock or idempotency conflict' } } },
  };
  paths['/api/semen-stock/admin/inventory/{inventoryId}/corrections'] = {
    post: { tags: ['Semen-Stock'], summary: 'Admin-only audited inventory correction', parameters: [{ name: 'inventoryId', in: 'path', required: true, schema: { type: 'string' } }, { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/SemenStockCorrectionInput' } } } }, responses: { 201: { description: 'Correction recorded' }, 401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' } } },
  };
  tags.add('Semen-Stock');

  const semenStockSchemas = {
    SemenStockCorrectionInput: { type: 'object', required: ['quantity', 'direction', 'reason'], properties: { quantity: { type: 'integer', not: { const: 0 } }, direction: { type: 'string', enum: ['IN', 'OUT'] }, reason: { type: 'string', minLength: 10, maxLength: 500 } } },
    SemenStockMovementInput: {
      type: 'object',
      required: ['type', 'quantity', 'reason', 'actorUserId', 'actorRole', 'idempotencyKey'],
      properties: {
        type: { type: 'string', enum: ['RECEIVED', 'RESERVED', 'RELEASED', 'USED', 'CORRECTION', 'EXPIRED_WRITEOFF', 'TRANSFER'] },
        quantity: { type: 'integer', minimum: 1 },
        direction: { type: 'string', enum: ['IN', 'OUT'] },
        reason: { type: 'string', minLength: 1, maxLength: 500 },
        actorUserId: { type: 'string' },
        actorRole: { type: 'string', maxLength: 32 },
        referenceType: { type: 'string', maxLength: 48 },
        referenceId: { type: 'string', maxLength: 96 },
        idempotencyKey: { type: 'string', minLength: 1, maxLength: 128, description: 'Caller-supplied request or AiServiceRecord operation key; stored verbatim and unique.' },
      },
    },
    SemenStockMovement: {
      type: 'object',
      required: ['id', 'inventoryId', 'type', 'quantityDelta', 'balanceAfter', 'idempotencyKey', 'createdAt'],
      properties: {
        id: { type: 'string' }, inventoryId: { type: 'string' }, batchId: { type: 'string' },
        type: { type: 'string', enum: ['OPENING_BALANCE', 'RECEIVED', 'RESERVED', 'RELEASED', 'USED', 'CORRECTION', 'EXPIRED_WRITEOFF', 'TRANSFER'] },
        quantityDelta: { type: 'integer' }, balanceAfter: { type: 'integer', minimum: 0 },
        reason: { type: 'string' }, actorUserId: { type: 'string' }, actorRole: { type: 'string' },
        referenceType: { type: 'string' }, referenceId: { type: 'string' }, idempotencyKey: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' },
      },
    },
  };

  const spec = {
    openapi: '3.0.3',
    info: {
      title: 'Prani Doctor API',
      version: '1.0.0',
      description:
        'Backend-first API. Legacy Next.js routes via compat-web; foundation modules at /api/{module}.',
    },
    servers: [{ url: 'http://localhost:3000', description: 'Local development' }],
    tags: [...tags].sort().map((name) => ({ name })),
    paths,
    components: { schemas: { ...STANDARD_RESPONSES, ...semenStockSchemas } },
  };

  const outPath = join(ROOT, 'openapi.json');
  writeFileSync(outPath, JSON.stringify(spec, null, 2), 'utf8');
  mkdirSync(join(ROOT, 'docs'), { recursive: true });
  writeFileSync(join(ROOT, 'docs', 'openapi.json'), JSON.stringify(spec, null, 2), 'utf8');

  const webDocs = join(ROOT, '..', 'pranidoctor-web', 'docs', 'openapi.json');
  try {
    mkdirSync(dirname(webDocs), { recursive: true });
    writeFileSync(webDocs, JSON.stringify(spec, null, 2), 'utf8');
  } catch {
    /* optional copy to web */
  }

  console.log(`OpenAPI: ${outPath} (${legacyPaths.length} legacy paths)`);
}

main();
