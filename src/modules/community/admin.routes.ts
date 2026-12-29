import express, { type NextFunction, type Request, type Response, type Router } from 'express';


import {
  audit, listCourses, listOrders, listPosts, listPurges, listReports, moderatePost, overview, resolveReport, revenueHistory, viewReportedMessage, type AdminActor,
} from './admin.service.js';
import { bodyOf, handle, str, type Json } from './community.shared.js';
import { refundOrder, reviewCourse } from './courses.service.js';
import { adminSections, saveSections } from './home.service.js';
import { adminVideoPreview } from './media.service.js';
import { decidePurge, requestPurge } from './messaging.service.js';
import { activeRestrictionCount, liftRestriction, listAudit, listMembers, memberDetail, restrictMember } from './restrictions.service.js';
import { communityEnabled, getRevenueSplit, getSettings, saveRevenueSplit, saveSettings } from './settings.service.js';
import { requireAdminApiActor } from '../../legacy/web/lib/admin-auth/api-guard.js';

const actors = new WeakMap<Request, AdminActor>();
const actorOf = (request: Request): AdminActor => {
  const actor = actors.get(request);
  if (!actor) throw new Error('admin actor missing');
  return actor;
};
/** The same admin-panel session check every other `/api/admin` route uses: signed in, active, ADMIN or SUPER_ADMIN. */
async function requireAdmin(request: Request, response: Response, next: NextFunction): Promise<void> {
  const guard = await requireAdminApiActor(new globalThis.Request('http://internal/api/admin/community', { headers: { cookie: request.headers.cookie ?? '' } }));
  if (!guard.ok) {
    const denied = guard.response.status;
    response.status(denied).json({ ok: false, error: { code: denied === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN', message: denied === 401 ? 'আবার লগইন করুন।' : 'এই কাজের অনুমতি নেই।' } });
    return;
  }
  actors.set(request, { id: guard.actor.id, role: String(guard.actor.role) });
  next();
}
const switchesOf = async (): Promise<Record<string, boolean>> => {
  const s = await getSettings();
  return { posting: s.postingEnabled, comments: s.commentsEnabled, messaging: s.messagingEnabled, courseSales: s.courseSalesEnabled };
};
const id = (request: Request): string => String(request.params['id'] ?? '');
const query = (request: Request): Json => request.query;

/** `/api/admin/community`. Works while the feature is off, so staff can prepare the sections and settings first. */
export function createCommunityAdminRouter(): Router {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }), requireAdmin);

  router.get('/overview', handle(async () => ({ ...(await overview()), enabled: await communityEnabled(), restrictions: await activeRestrictionCount(), switches: await switchesOf() })));

  router.get('/home-sections', handle(() => adminSections()));
  router.put('/home-sections', handle(async (req) => {
    const before = await adminSections();
    const after = await saveSections(bodyOf(req), actorOf(req).id);
    await audit(actorOf(req), 'HOME_SECTIONS_SAVE', 'COMMUNITY_HOME', null, { before, after });
    return after;
  }));

  router.get('/posts', handle((req) => listPosts(query(req))));
  router.post('/posts/:id/moderate', handle((req) => moderatePost(actorOf(req), id(req), bodyOf(req))));
  router.get('/reports', handle((req) => listReports(query(req))));
  router.post('/reports/:id/resolve', handle((req) => resolveReport(actorOf(req), id(req), bodyOf(req))));

  router.get('/courses', handle((req) => listCourses(query(req))));
  router.post('/courses/:id/review', handle(async (req) => {
    const body = bodyOf(req);
    const notes = str(body['reason'], 1000);
    const result = await reviewCourse(id(req), actorOf(req).id, body['decision'], notes);
    await audit(actorOf(req), 'COURSE_REVIEW', 'COMMUNITY_COURSE', id(req), { reason: notes, after: result });
    return result;
  }));
  // Browsers cannot play HLS by themselves, so a reviewer watches the original while it is still kept.
  router.get('/media/:id/preview', handle(async (req) => adminVideoPreview(id(req))));
  router.get('/orders', handle((req) => listOrders(query(req))));
  router.post('/orders/:id/refund', handle(async (req) => {
    const body = bodyOf(req);
    const reason = str(body['reason'], 500);
    const result = await refundOrder(id(req), reason, str(body['manualRef'], 80));
    await audit(actorOf(req), 'COURSE_REFUND', 'COMMUNITY_COURSE_ORDER', id(req), { reason, after: result });
    return result;
  }));

  router.get('/message-reports', handle((req) => listReports(query(req), 'MESSAGE')));
  router.get('/message-reports/:id/message', handle((req) => viewReportedMessage(actorOf(req), id(req))));
  router.get('/purge-requests', handle((req) => listPurges(query(req))));
  router.post('/purge-requests', handle(async (req) => {
    const batch = await requestPurge(actorOf(req).id, str(bodyOf(req)['reason'], 500) || 'ADMIN_REQUEST');
    if (batch) await audit(actorOf(req), 'PURGE_REQUEST', 'COMMUNITY_PURGE', String(batch['id']), { after: batch });
    return { created: batch !== null, batch };
  }));
  router.post('/purge-requests/:id/:decision', handle(async (req) => {
    const approve = req.params['decision'] === 'approve';
    const reason = str(bodyOf(req)['reason'], 500);
    const result = await decidePurge(id(req), actorOf(req).id, approve, reason);
    await audit(actorOf(req), approve ? 'PURGE_APPROVE' : 'PURGE_REJECT', 'COMMUNITY_PURGE', id(req), { reason, after: result });
    return result;
  }));

  router.get('/members', handle((req) => listMembers(query(req))));
  router.get('/members/:id', handle((req) => memberDetail(id(req))));
  router.post('/members/:id/restrict', handle(async (req) => {
    const body = bodyOf(req);
    const result = await restrictMember(actorOf(req).id, id(req), body);
    await audit(actorOf(req), 'MEMBER_RESTRICT', 'COMMUNITY_MEMBER', id(req), { reason: str(body['reason'], 500), after: result });
    return result;
  }));
  router.post('/restrictions/:id/lift', handle(async (req) => {
    const reason = str(bodyOf(req)['reason'], 500);
    const result = await liftRestriction(actorOf(req).id, id(req), reason);
    await audit(actorOf(req), 'MEMBER_RESTRICTION_LIFT', 'COMMUNITY_MEMBER', String(result['userId']), { reason, after: result });
    return result;
  }));
  router.get('/audit', handle((req) => listAudit(query(req))));

  router.get('/settings', handle(async () => ({ values: await getSettings(), split: await getRevenueSplit(), history: await revenueHistory(), env: process.env['COMMUNITY_ENABLED'] ?? null })));
  router.put('/settings', handle(async (req) => {
    const { before, after } = await saveSettings(bodyOf(req), actorOf(req).id);
    await audit(actorOf(req), 'SETTINGS_SAVE', 'COMMUNITY_SETTINGS', null, { before, after });
    return { values: await getSettings() };
  }));
  router.put('/revenue-split', handle(async (req) => {
    const body = bodyOf(req);
    const reason = str(body['reason'], 500);
    const before = await getRevenueSplit();
    await saveRevenueSplit(body['doctorPercent'], reason, actorOf(req).id);
    const after = await getRevenueSplit();
    await audit(actorOf(req), 'REVENUE_SPLIT', 'COMMUNITY_REVENUE', null, { reason, before, after });
    return { split: after, history: await revenueHistory() };
  }));
  return router;
}
