import type { Router } from 'express';

import {
  authMobile,
  rateLimitSearch,
  rateLimitStrict,
  whenRateLimitAvailable,
} from '../../shared/security/index.js';
import { createRateLimitMiddleware } from '../../shared/security/rate-limit/rate-limit.service.js';
import { discoveryNearbyRateLimit } from '../../shared/config/infra.flags.js';

import { configureDiscoveryAdminRoutes } from './discovery.admin.js';
import { trafficEventsSchema, recordTraffic } from '../partner-packages/partner-traffic.service.js';
import { configureOfferingRoutes } from './discovery.offerings.js';
import type { DiscoveryController } from './discovery.controller.js';

export function configureDiscoveryRoutes(router: Router, controller: DiscoveryController): void {
  // Public browsing (works before login) — protected by IP rate limits and short caches.
  router.get('/hub', whenRateLimitAvailable(rateLimitSearch), controller.hub);
  router.get('/providers', whenRateLimitAvailable(rateLimitSearch), controller.list);
  router.get('/providers/search', whenRateLimitAvailable(rateLimitSearch), controller.search);
  const nearbyRateLimit = createRateLimitMiddleware({
    ...discoveryNearbyRateLimit(),
    keyPrefix: 'rl:discovery:nearby:',
  });
  router.get('/providers/nearby', whenRateLimitAvailable(nearbyRateLimit), controller.nearby);
  router.get('/providers/:kind/:id', whenRateLimitAvailable(rateLimitSearch), controller.detail);

  // Providers only (enforced against the database in the service). Heartbeat-friendly limit.
  router.put('/presence', authMobile, whenRateLimitAvailable(rateLimitStrict), controller.presence);

  // The customer app reports, in small batches, which partners were shown, opened and contacted.
  const eventsRateLimit = createRateLimitMiddleware({ points: 120, duration: 60, blockDuration: 60, keyPrefix: 'rl:discovery:events:' });
  router.post('/events', authMobile, whenRateLimitAvailable(eventsRateLimit), async (req, res, next) => {
    try {
      const body = trafficEventsSchema.safeParse(req.body);
      if (!body.success || !req.user) {
        res.status(422).json({ success: false, error: { code: 'VALIDATION_FAILED', message: 'Invalid request' } });
        return;
      }
      const recorded = await recordTraffic(req.user.id, body.data.events);
      res.status(202).json({ success: true, data: { recorded } });
    } catch (error) {
      next(error);
    }
  });

  configureOfferingRoutes(router);
  configureDiscoveryAdminRoutes(router);
}
