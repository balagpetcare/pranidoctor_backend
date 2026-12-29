/**
 * Shared primitives for the book library (বইঘর): the Postgres client, one error type, the two
 * response envelopes, and the small helpers every route needs. The mobile app reads
 * `{ ok: true, data }`; the admin panel reads what `jsonOk`/`jsonError` send.
 */
import type { Request } from 'express';

import { getPrisma } from '../../shared/database/prisma.js';

export type BookKind = 'PDF' | 'TEXT';

export interface BookErrorBody { ok: false; error: { code: string; message: string; details?: unknown } }

/** Thrown by services; the router turns it into one JSON body and never leaks a stack. */
export class BooksError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'BooksError';
  }
}

export const prisma = () => getPrisma();

/** Money from the database: null stays null, so a price that is not set never becomes ৳ 0. */
export const numberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function queryString(req: Request, key: string): string | undefined {
  const raw = req.query[key];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return undefined;
}

export function queryNumber(req: Request, key: string): number | undefined {
  const raw = queryString(req, key);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

interface Res { status: (code: number) => { json: (body: unknown) => void }; json: (body: unknown) => void }

export function sendOk(res: Res, data: unknown, status = 200): void {
  res.status(status).json({ ok: true, data });
}

export function sendError(res: Res, error: unknown): void {
  if (error instanceof BooksError) {
    res.status(error.status).json({
      ok: false,
      error: { code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) },
    });
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  console.error('[books] unexpected error:', message);
  res.status(500).json({ ok: false, error: { code: 'BOOKS_ERROR', message: 'অনুরোধটি সম্পন্ন করা যায়নি।' } });
}

export function bodyObject(req: Request): Record<string, unknown> {
  const b = req.body;
  return typeof b === 'object' && b !== null && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
}

/** ASCII slug from Bengali or English text; keeps Bengali letters so the URL stays readable. */
export function slugify(input: string, fallback = 'book'): string {
  const s = input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return s || fallback;
}

/** BK-20261225-4821 style order number. Collision-checked by the caller's unique constraint. */
export function bookOrderNo(now = new Date()): string {
  const d = now.toISOString().slice(0, 10).replace(/-/g, '');
  const n = Math.floor(Math.random() * 9000) + 1000;
  return `BK-${d}-${n}`;
}

/** Per-process limiter for the licence and auth routes (same shape as the shop module). */
const buckets = new Map<string, { count: number; resetAt: number }>();
export function rateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > limit) throw new BooksError(429, 'RATE_LIMITED', 'একটু পরে আবার চেষ্টা করুন।');
  if (buckets.size > 5000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
}
