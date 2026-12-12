/**
 * Wiring for the telemedicine call API inside the main server.
 * Auth: the existing partner guard accepts CUSTOMER and DOCTOR bearer tokens.
 * Dev header auth is used only outside production.
 */
import { randomUUID } from 'node:crypto';

import type { Request, Router } from 'express';

import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { readCallConfig } from '../../partner-auth/partner-call.service.js';
import { CallService, InMemoryCallStore } from './call-service.js';
import { createCallRouter, devAuthUserId, InMemoryConsultationLookup } from './calls.routes.js';
import { CompositeConsultationLookup, ServiceRequestConsultationLookup } from './consultation-lookup.js';

function headersOf(req: Request): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    h.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  return h;
}

async function bearerUserId(req: Request): Promise<string | null> {
  if (!req.headers.authorization) return null;
  const webReq = new globalThis.Request('http://localhost/api/telemed', { headers: headersOf(req) });
  const result = await requirePartnerUser(webReq);
  return result.ok ? result.userId : null;
}

/** Returns null when LiveKit is not configured, so the rest of the server still starts. */
export function createTelemedRouter(): Router | null {
  const cfg = readCallConfig();
  if (!cfg) return null;
  const isProd = process.env.NODE_ENV === 'production';
  const service = new CallService(new InMemoryCallStore(), cfg, () => randomUUID().replace(/-/g, '').slice(0, 20));
  const ringTimeout = Number(process.env.TELEMED_RING_TIMEOUT_SECONDS ?? 45);
  const sweep = setInterval(() => {
    service.sweepRinging(ringTimeout).catch(() => undefined);
  }, 5000);
  sweep.unref();
  return createCallRouter({
    callService: service,
    consultations: new CompositeConsultationLookup(new InMemoryConsultationLookup(), new ServiceRequestConsultationLookup()),
    authUserId: async (req) => (await bearerUserId(req)) ?? devAuthUserId(req),
    livekit: cfg,
    tokenTtlSeconds: 600,
    displayName: (userId) => `user_${userId.slice(-6)}`,
    devRoutes: !isProd,
  });
}
