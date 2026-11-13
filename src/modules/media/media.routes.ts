import type { Router } from 'express';

import { rateLimitUpload, whenRateLimitAvailable } from '../../shared/security/index.js';

import { authMediaActor } from './media.auth.js';
import type { MediaController } from './media.controller.js';

/**
 * Media API. All routes require an authenticated mobile/customer session; partner and admin
 * clients are routed through the same `authMobile` middleware until their token classes are
 * verified against the media policy (see the implementation report).
 *
 * Playback: the master playlist is rewritten by the backend. Child playlists are fetched through
 * `/hls/:rung/index.m3u8` so each request is authorised; segments use short-lived signed URLs.
 */
export function configureMediaRoutes(router: Router, controller: MediaController): void {
  const limit = whenRateLimitAvailable(rateLimitUpload);

  // Upload sessions (single presigned PUT or multipart)
  router.post('/uploads', limit, authMediaActor, controller.init);
  router.get('/uploads/:id/parts', authMediaActor, controller.listParts);
  router.post('/uploads/:id/parts', limit, authMediaActor, controller.signParts);
  router.post('/uploads/:id/complete', limit, authMediaActor, controller.complete);
  router.post('/uploads/:id/abort', authMediaActor, controller.abort);

  // Assets
  router.get('/assets', authMediaActor, controller.list);
  router.get('/assets/:id', authMediaActor, controller.get);
  router.get('/assets/:id/download', authMediaActor, controller.downloadUrl);
  router.delete('/assets/:id', authMediaActor, controller.remove);

  // Secure playback
  router.get('/assets/:id/playback', authMediaActor, controller.playbackMaster);
  router.get('/assets/:id/hls/:rung/:file', authMediaActor, controller.playbackChild);
}
