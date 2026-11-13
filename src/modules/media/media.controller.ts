import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import { MediaError, mediaErrorStatus } from './core/media.errors.js';
import type { MediaService, Actor } from './media.service.js';

const purposeSchema = z.enum([
  'AI_SERVICE_INSTANCE_VIDEO',
  'AI_SERVICE_INSTANCE_COVER',
  'AI_SERVICE_INSTANCE_GALLERY',
  'AI_SERVICE_INSTANCE_DOCUMENT',
  'AI_TECHNICIAN_COVER_IMAGE',
  'AI_TECHNICIAN_PROFILE_PHOTO',
  'SUPPORT_ATTACHMENT',
  'GENERAL_MEDIA',
  'MEDICAL_RECORD',
  'DIAGNOSTIC_REPORT',
  'PRESCRIPTION_ATTACHMENT',
  'EDUCATIONAL_CONTENT',
  'PRODUCT_MEDIA',
  'LIVESTOCK_IMAGE',
  'ANIMAL_WEIGHT_AI_VIDEO',
  'ANIMAL_WEIGHT_AI_IMAGE',
  'ANIMAL_PHOTO',
  'CUSTOMER_PROFILE_PHOTO',
  'CUSTOMER_COVER_IMAGE',
  'SERVICE_OFFERING_IMAGE',
  'SERVICE_OFFERING_VIDEO',
  'PARTNER_DOCUMENT',
]);

const initSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(3).max(127),
  sizeBytes: z.number().int().positive().max(2_147_483_647),
  purpose: purposeSchema,
  idempotencyKey: z.string().min(8).max(80).optional(),
});

const signPartsSchema = z.object({
  partNumbers: z.array(z.number().int().positive().max(10_000)).min(1).max(100),
});

const completeSchema = z.object({
  parts: z
    .array(z.object({ partNumber: z.number().int().positive(), etag: z.string().min(1).max(128), sizeBytes: z.number().int().nonnegative().optional() }))
    .max(10_000)
    .optional(),
});

const idParam = z.object({ id: z.string().min(8).max(64) });
const hlsParam = z.object({
  id: z.string().min(8).max(64),
  rung: z.string().regex(/^\d{3,4}p$/),
  file: z.literal('index.m3u8'),
});

function actorOf(req: Request): Actor {
  const u = req.user;
  if (!u) throw new MediaError('MEDIA_FORBIDDEN', 'Authentication required');
  return { userId: u.id, isAdmin: String(u.role).toUpperCase().includes('ADMIN') };
}

function sendError(res: Response, err: unknown, next: NextFunction): void {
  if (err instanceof MediaError) {
    res.status(mediaErrorStatus(err.code)).json({ success: false, error: { code: err.code, message: err.message } });
    return;
  }
  next(err);
}

/**
 * HTTP surface for the media core. Thin: parse, authorise via the actor, delegate to MediaService,
 * and map MediaError to status codes. No business rules live here.
 */
export class MediaController {
  constructor(private readonly service: () => MediaService) {}

  private wrap(fn: (req: Request, res: Response) => Promise<void>) {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        await fn(req, res);
      } catch (err) {
        sendError(res, err, next);
      }
    };
  }

  init = this.wrap(async (req, res) => {
    const body = initSchema.parse(req.body);
    const out = await this.service().init({
      ownerUserId: actorOf(req).userId,
      fileName: body.fileName,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
      purpose: body.purpose,
      ...(body.idempotencyKey !== undefined ? { idempotencyKey: body.idempotencyKey } : {}),
    });
    res.status(201).json({ success: true, data: out });
  });

  signParts = this.wrap(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { partNumbers } = signPartsSchema.parse(req.body);
    const parts = await this.service().uploads.signParts(id, actorOf(req).userId, partNumbers);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: { parts } });
  });

  listParts = this.wrap(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const parts = await this.service().uploads.listUploadedParts(id, actorOf(req).userId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: { parts } });
  });

  complete = this.wrap(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { parts } = completeSchema.parse(req.body ?? {});
    const done = await this.service().complete(id, actorOf(req), parts);
    res.json({ success: true, data: done });
  });

  abort = this.wrap(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await this.service().uploads.abort(id, actorOf(req).userId);
    res.status(204).end();
  });

  list = this.wrap(async (req, res) => {
    const items = await this.service().list(actorOf(req));
    res.json({ success: true, data: { items } });
  });

  get = this.wrap(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const a = await this.service().get(id, actorOf(req));
    res.json({ success: true, data: a });
  });

  downloadUrl = this.wrap(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const out = await this.service().downloadUrl(id, actorOf(req));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: out });
  });

  playbackMaster = this.wrap(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const out = await this.service().playbackMaster(id, actorOf(req));
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(out.body);
  });

  playbackChild = this.wrap(async (req, res) => {
    const p = hlsParam.parse(req.params);
    const out = await this.service().playbackChild(p.id, actorOf(req), `${p.rung}/${p.file}`);
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(out.body);
  });

  remove = this.wrap(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await this.service().deleteAsset(id, actorOf(req));
    res.status(204).end();
  });
}
