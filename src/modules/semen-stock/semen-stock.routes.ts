import express, { type Request as ExpressRequest, type Response as ExpressResponse } from 'express';

import { SemenStockError } from './semen-stock.errors.js';
import { getSemenStockService } from './semen-stock.service.js';
import { correctionBodySchema, movementBodySchema, type SemenStockActor } from './semen-stock.types.js';
import { UserRole, UserStatus } from '../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../legacy/web/lib/admin-auth/api-guard.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { assertJwtSessionActive, touchJwtSession } from '../auth/session-guard.helper.js';
import { verifyMobileJwt } from '../auth/tokens/mobile-jwt.js';
import { requirePartnerUser } from '../partner-auth/partner-guard.js';
import { recordAdminAudit } from '../portal/portal-audit.js';

let cachedService: ReturnType<typeof getSemenStockService> | undefined;
// Resolve lazily: Prisma is initialised after modules are imported, so never call getPrisma() at module load.
const service = {
  applyMovement: (...args: Parameters<ReturnType<typeof getSemenStockService>['applyMovement']>): ReturnType<ReturnType<typeof getSemenStockService>['applyMovement']> => (cachedService ??= getSemenStockService()).applyMovement(...args),
  getInventory: (...args: Parameters<ReturnType<typeof getSemenStockService>['getInventory']>): ReturnType<ReturnType<typeof getSemenStockService>['getInventory']> => (cachedService ??= getSemenStockService()).getInventory(...args),
};
const router = express.Router();
const actorFor = async (request: ExpressRequest): Promise<SemenStockActor | null> => {
  const token = /^Bearer\s+(.+)$/i.exec(request.headers.authorization?.trim() ?? '')?.[1];
  if (token) {
    const payload = await verifyMobileJwt(token);
    if (payload && await assertJwtSessionActive(payload, 'mobile') !== 'revoked') {
      const user = await getPrisma().user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, status: true } });
      if (user?.status === UserStatus.ACTIVE && user.role === UserRole.AI_TECHNICIAN) { await touchJwtSession(payload); return { userId: user.id, role: user.role }; }
    }
  }
  const webRequest = new globalThis.Request(`${request.protocol}://${request.get('host')}${request.originalUrl}`, { headers: { authorization: request.header('authorization') ?? '' } });
  const partner = await requirePartnerUser(webRequest);
  if (!partner.ok) return null;
  const user = await getPrisma().user.findUnique({ where: { id: partner.userId }, select: { id: true, role: true } });
  return user ? { userId: user.id, role: user.role } : null;
};
const failAuth = (res: ExpressResponse): void => { res.status(401).json({ error: 'UNAUTHORIZED' }); };
const errorResponse = (error: unknown, res: ExpressResponse): void => {
  if (error instanceof SemenStockError) { res.status(error.status).json({ error: error.code, message: error.message }); return; }
  res.status(500).json({ error: 'INTERNAL', message: 'Unexpected error' });
};
router.post('/inventory/:inventoryId/movements', async (req, res) => {
  const actor = await actorFor(req); if (!actor) { failAuth(res); return; }
  const key = req.header('Idempotency-Key'); if (!key?.trim()) { res.status(422).json({ error: 'IDEMPOTENCY_KEY_REQUIRED' }); return; }
  const parsed = movementBodySchema.safeParse(req.body); if (!parsed.success) { res.status(422).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() }); return; }
  try { const result = await service.applyMovement({ ...parsed.data, ...(parsed.data.direction ? { direction: parsed.data.direction } : {}), inventoryId: req.params.inventoryId, idempotencyKey: key, actorUserId: actor.userId, actorRole: actor.role }, actor); res.status(201).json(result); } catch (error) { errorResponse(error, res); }
});
router.get('/inventory/:inventoryId', async (req, res) => {
  const actor = await actorFor(req); if (!actor) { failAuth(res); return; }
  try { res.json(await service.getInventory(req.params.inventoryId, actor, req.query['ledger'] === 'true')); } catch (error) { errorResponse(error, res); }
});
router.get('/inventory/:inventoryId/movements', async (req, res) => {
  const actor = await actorFor(req);
  if (!actor) { failAuth(res); return; }
  try {
    const inventory = await service.getInventory(req.params.inventoryId, actor, true);
    res.json({ inventoryId: inventory.inventoryId, movements: inventory.movements ?? [] });
  } catch (error) { errorResponse(error, res); }
});
router.post('/admin/inventory/:inventoryId/corrections', async (req, res) => {
  const request = new globalThis.Request(`${req.protocol}://${req.get('host')}${req.originalUrl}`, { method: req.method, headers: { authorization: req.header('authorization') ?? '', cookie: req.header('cookie') ?? '' } });
  const auth = await requireAdminApiActor(request); if (!auth.ok) { res.status(auth.response.status).json(await auth.response.json()); return; }
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') { res.status(403).json({ error: 'FORBIDDEN' }); return; }
  const parsed = correctionBodySchema.safeParse(req.body); if (!parsed.success) { res.status(422).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() }); return; }
  const key = req.header('Idempotency-Key'); if (!key?.trim()) { res.status(422).json({ error: 'IDEMPOTENCY_KEY_REQUIRED' }); return; }
  try {
    const result = await service.applyMovement({ inventoryId: req.params.inventoryId, type: 'CORRECTION', quantity: Math.abs(parsed.data.quantity), direction: parsed.data.direction, reason: parsed.data.reason, idempotencyKey: key, actorUserId: auth.actor.id, actorRole: auth.actor.role }, { userId: auth.actor.id, role: auth.actor.role });
    await recordAdminAudit({ actorUserId: auth.actor.id, actorRole: auth.actor.role, action: 'SEMEN_STOCK_CORRECT', targetType: 'TechnicianSemenInventory', targetId: result.inventoryId, reason: parsed.data.reason, after: { movementId: result.movementId, quantityDelta: result.quantityDelta } });
    res.status(201).json(result);
  } catch (error) { errorResponse(error, res); }
});
export const semenStockRouter = router;
export default router;
