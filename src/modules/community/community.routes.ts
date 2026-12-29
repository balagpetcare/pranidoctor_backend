import type { NextFunction, Request, Response, Router } from 'express';


import { bodyOf, CommunityError, decodeCursor, handle, limitOf, notFound, str, type Json } from './community.shared.js';
import {
  archiveCourse, courseCards, createCourse, deleteLesson, doctorEarnings, getCourse, lessonPlayback, purchaseCourse, reorderLessons, saveLesson, saveProgress, submitCourse, updateCourse, verifyMyOrder,
} from './courses.service.js';
import { homeFeed } from './home.service.js';
import { posterRedirect, readChild, readImage, readMaster, verifyMediaToken } from './media.service.js';
import { hideConversation, inbox, listMessages, markConversationRead, muteConversation, sendMessage, startConversation } from './messaging.service.js';
import { getPrefs, listNotifications, markRead, setPref, unreadCounts } from './notifications.service.js';
import { isActiveDoctor } from './people.service.js';
import {
  addComment, cancelSchedule, createPost, deleteComment, deletePost, feed, getPost, listComments, myPosts, POST_TAGS, publishNow, reportTarget, setLike, sharePost, updatePost,
} from './posts.service.js';
import { block, follow, getDoctorMessaging, getProfile, myBlocks, search, setDoctorMessaging, unblock, unfollow } from './profile.service.js';
import { communityEnabled, getSettings } from './settings.service.js';
import { MediaError, mediaErrorStatus } from '../media/core/media.errors.js';
import { authMediaActor } from '../media/media.auth.js';

const uid = (req: Request): string => {
  if (!req.user?.id) throw new CommunityError(401, 'UNAUTHORIZED', 'আবার লগইন করুন।');
  return req.user.id;
};
const param = (req: Request, name = 'id'): string => String(req.params[name] ?? '').slice(0, 64);
const query = (req: Request): Json => req.query;

/** Photos and playlists are opened by image and video widgets that cannot send a login header; the link carries a signed, expiring token. */
function media(send: (req: Request, res: Response, assetId: string, token: string) => Promise<void>) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const assetId = param(req);
      const token = req.query['pt'];
      if (typeof token !== 'string' || !verifyMediaToken(token, assetId) || !(await communityEnabled())) throw notFound('লিংকটির মেয়াদ শেষ। আবার খুলুন।');
      await send(req, res, assetId, token);
    } catch (error) {
      if (error instanceof CommunityError) res.status(error.status).json({ ok: false, error: { code: error.code, message: error.message } });
      else if (error instanceof MediaError) res.status(mediaErrorStatus(error.code)).json({ ok: false, error: { code: error.code, message: 'ভিডিওটি এখন চালানো যাচ্ছে না।' } });
      else next(error);
    }
  };
}
const playlist = (res: Response, body: string): void => {
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(body);
};

export function configureCommunityRoutes(router: Router): void {
  router.get('/media/:id/image', media(async (_req, res, assetId) => {
    const image = await readImage(assetId);
    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(image.body);
  }));
  router.get('/media/:id/master.m3u8', media(async (_req, res, assetId, token) => playlist(res, await readMaster(assetId, token))));
  router.get('/media/:id/poster', media(async (_req, res, assetId) => {
    const url = await posterRedirect(assetId);
    if (!url) throw notFound('ছবি নেই।');
    res.redirect(302, url);
  }));
  router.get('/media/:id/:rung/index.m3u8', media(async (req, res, assetId) => playlist(res, await readChild(assetId, `${param(req, 'rung')}/index.m3u8`))));

  router.use(authMediaActor);
  /** The app asks this first and hides every community entry while the answer is "off". */
  router.get('/status', handle(async (req) => {
    const enabled = await communityEnabled();
    return { enabled, userId: uid(req), isDoctor: enabled ? await isActiveDoctor(uid(req)) : false, tags: POST_TAGS };
  }));
  router.use((_req, res, next) => {
    void communityEnabled().then((on) => {
      if (on) next();
      else res.status(404).json({ ok: false, error: { code: 'COMMUNITY_DISABLED', message: 'এই অংশটি এখনও চালু হয়নি।' } });
    }, next);
  });

  // Feed and posts
  router.get('/home', handle((req) => homeFeed(uid(req), query(req), limitOf(req.query['limit'], 15, 30))));
  router.get('/feed', handle((req) => feed(uid(req), query(req), limitOf(req.query['limit']))));
  router.get('/search', handle((req) => search(uid(req), req.query['q'])));
  router.get('/posts/mine', handle((req) => myPosts(uid(req), req.query['status'], limitOf(req.query['limit'], 50, 100))));
  router.post('/posts', handle((req) => createPost(uid(req), bodyOf(req)), 201));
  router.get('/posts/:id', handle((req) => getPost(param(req), uid(req))));
  router.patch('/posts/:id', handle((req) => updatePost(param(req), uid(req), bodyOf(req))));
  router.delete('/posts/:id', handle((req) => deletePost(param(req), uid(req))));
  router.post('/posts/:id/publish', handle((req) => publishNow(param(req), uid(req))));
  router.post('/posts/:id/cancel', handle((req) => cancelSchedule(param(req), uid(req))));
  // POST without a body toggles (the app's heart button); `{active}` or DELETE set it exactly.
  router.post('/posts/:id/reactions', handle((req) => {
    const active = bodyOf(req)['active'];
    return setLike(param(req), uid(req), typeof active === 'boolean' ? active : 'toggle');
  }));
  router.delete('/posts/:id/reactions', handle((req) => setLike(param(req), uid(req), false)));
  router.get('/posts/:id/comments', handle((req) => listComments(param(req), uid(req), limitOf(req.query['limit'], 50, 100), decodeCursor(req.query['cursor']))));
  router.post('/posts/:id/comments', handle((req) => addComment(param(req), uid(req), bodyOf(req), String(req.headers['idempotency-key'] ?? '')), 201));
  router.delete('/comments/:id', handle((req) => deleteComment(param(req), uid(req))));
  router.post('/posts/:id/shares', handle((req) => sharePost(param(req), uid(req), str(bodyOf(req)['channel'], 40)), 201));
  router.post('/reports', handle(async (req) => reportTarget(uid(req), bodyOf(req), (await getSettings()).autoHideReports), 201));
  router.post('/reports/message', handle(async (req) => reportTarget(uid(req), { ...bodyOf(req), targetType: 'MESSAGE', targetId: bodyOf(req)['messageId'] }, (await getSettings()).autoHideReports), 201));

  // Profile
  const profile = handle((req) => getProfile(param(req) === 'me' ? uid(req) : param(req), uid(req), query(req), limitOf(req.query['limit'])));
  router.get('/profile/:id', profile);
  router.get('/profile/:id/details', profile);
  router.post('/profile/:id/follow', handle((req) => follow(uid(req), param(req)), 201));
  router.delete('/profile/:id/follow', handle((req) => unfollow(uid(req), param(req))));
  router.get('/blocks', handle((req) => myBlocks(uid(req))));
  router.post('/profile/:id/block', handle((req) => block(uid(req), param(req)), 201));
  router.delete('/profile/:id/block', handle((req) => unblock(uid(req), param(req))));

  // Messages
  router.get('/messages/conversations', handle((req) => inbox(uid(req), limitOf(req.query['limit'], 30, 50))));
  router.post('/messages/conversations', handle((req) => startConversation(uid(req), str(bodyOf(req)['userId'], 64)), 201));
  router.get('/messages/conversations/:id/messages', handle((req) => listMessages(param(req), uid(req), limitOf(req.query['limit'], 50, 100), str(req.query['before'], 64))));
  router.post('/messages/conversations/:id/messages', handle((req) => sendMessage(param(req), uid(req), bodyOf(req)), 201));
  router.post('/messages/conversations/:id/read', handle((req) => markConversationRead(param(req), uid(req))));
  router.post('/messages/conversations/:id/hide', handle((req) => hideConversation(param(req), uid(req))));
  router.post('/messages/conversations/:id/mute', handle((req) => muteConversation(param(req), uid(req), bodyOf(req)['muted'])));
  router.get('/doctor/messaging', handle((req) => getDoctorMessaging(uid(req))));
  router.patch('/doctor/messaging', handle((req) => setDoctorMessaging(uid(req), bodyOf(req)['acceptsMessages'])));

  // Courses: the learner
  router.get('/courses', handle((req) => courseCards({ status: 'PUBLISHED' }, uid(req), limitOf(req.query['limit']))));
  router.post('/courses/orders/:id/verify', handle((req) => verifyMyOrder(uid(req), param(req))));
  router.get('/courses/:id', handle((req) => getCourse(param(req), uid(req))));
  router.post('/courses/:id/purchase', handle((req) => purchaseCourse(uid(req), param(req)), 201));
  router.get('/courses/:id/lessons/:lessonId/playback', handle((req) => lessonPlayback(uid(req), param(req), param(req, 'lessonId'))));
  router.post('/courses/:id/lessons/:lessonId/progress', handle((req) => saveProgress(uid(req), param(req), param(req, 'lessonId'), bodyOf(req))));

  // Courses: the doctor
  router.get('/doctor/courses', handle((req) => courseCards({ doctorId: uid(req) }, uid(req), 100)));
  router.get('/doctor/earnings', handle((req) => doctorEarnings(uid(req))));
  router.post('/courses', handle((req) => createCourse(uid(req), bodyOf(req)), 201));
  router.put('/courses/:id', handle((req) => updateCourse(param(req), uid(req), bodyOf(req))));
  router.post('/courses/:id/submit', handle((req) => submitCourse(param(req), uid(req))));
  router.post('/courses/:id/archive', handle((req) => archiveCourse(param(req), uid(req))));
  router.put('/courses/:id/lesson-order', handle((req) => reorderLessons(param(req), uid(req), bodyOf(req)['lessonIds'])));
  router.post('/courses/:id/lessons', handle((req) => saveLesson(param(req), null, uid(req), bodyOf(req)), 201));
  router.put('/courses/:id/lessons/:lessonId', handle((req) => saveLesson(param(req), param(req, 'lessonId'), uid(req), bodyOf(req))));
  router.delete('/courses/:id/lessons/:lessonId', handle((req) => deleteLesson(param(req), param(req, 'lessonId'), uid(req))));

  // Notifications
  router.get('/notifications', handle((req) => {
    const before = new Date(str(req.query['before'], 40));
    return listNotifications(uid(req), req.query['scope'] === 'FARM' ? 'FARM' : 'GENERAL', limitOf(req.query['limit'], 50, 100), Number.isNaN(before.valueOf()) ? null : before);
  }));
  router.get('/notifications/unread', handle((req) => unreadCounts(uid(req))));
  router.post('/notifications/read', handle((req) => markRead(uid(req), bodyOf(req))));
  router.get('/notifications/prefs', handle((req) => getPrefs(uid(req))));
  router.put('/notifications/prefs', handle((req) => setPref(uid(req), bodyOf(req))));
}
