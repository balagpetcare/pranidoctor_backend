import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

import type { PrismaClient } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { guardFields } from '../contact-guard/service.js';

export const db = (): PrismaClient => getPrisma();
export const DAY_MS = 86_400_000;

/** Thrown by services; the router turns it into one JSON body. Messages are shown to the user as they are. */
export class CommunityError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CommunityError';
  }
}
export const notFound = (message: string): CommunityError => new CommunityError(404, 'NOT_FOUND', message);
export const invalid = (message: string): CommunityError => new CommunityError(422, 'VALIDATION_ERROR', message);
export const forbidden = (message: string): CommunityError => new CommunityError(403, 'FORBIDDEN', message);
export const conflict = (message: string): CommunityError => new CommunityError(409, 'CONFLICT', message);

export type Json = Record<string, unknown>;
export const bodyOf = (request: Request): Json =>
  typeof request.body === 'object' && request.body !== null ? (request.body as Json) : {};
export const str = (value: unknown, max = 5000): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
export const int = (value: unknown): number | null => {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) ? n : null;
};
export const limitOf = (value: unknown, fallback = 20, max = 50): number =>
  Math.max(1, Math.min(max, int(value) ?? fallback));
export const newKey = (): string => randomUUID();

type Handler = (request: Request) => Promise<unknown>;
/** One envelope for every community route: `{ok:true,data}` or `{ok:false,error:{code,message}}`. */
export function handle(fn: Handler, status = 200) {
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await fn(request);
      response.setHeader('Cache-Control', 'no-store');
      response.status(status).json({ ok: true, data: data ?? null });
    } catch (error) {
      if (error instanceof CommunityError) {
        response.status(error.status).json({ ok: false, error: { code: error.code, message: error.message } });
        return;
      }
      next(error);
    }
  };
}

/** Phone numbers, mail and messenger links are refused by the platform's own contact guard (it also keeps the strikes). */
export async function assertNoContact(userId: string, fields: Record<string, string>, entityType: string, entityId?: string): Promise<void> {
  const hit = await guardFields(userId, 'USER_CHAT', fields, { entityType, ...(entityId ? { entityId } : {}) });
  if (hit) throw new CommunityError(422, 'CONTACT_INFO_NOT_ALLOWED', hit.messageBn);
}

/** Position in a list ordered by time, newest first. `n` counts posts already shown, so sections keep their rhythm. */
export interface Cursor { t: Date; i: string; n: number }
export const encodeCursor = (c: Cursor): string =>
  Buffer.from(JSON.stringify({ t: c.t.toISOString(), i: c.i, n: c.n })).toString('base64url');
export function decodeCursor(raw: unknown): Cursor | null {
  if (typeof raw !== 'string' || !raw || raw.length > 400) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { t?: unknown; i?: unknown; n?: unknown };
    const t = new Date(String(v.t));
    if (Number.isNaN(t.valueOf()) || typeof v.i !== 'string') return null;
    return { t, i: v.i, n: typeof v.n === 'number' && v.n >= 0 ? Math.floor(v.n) : 0 };
  } catch {
    return null;
  }
}
