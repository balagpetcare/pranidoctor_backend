import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createConsultationReviewRouter } from './consultation-review.routes.js';

const db = vi.hoisted(() => ({
  telemedConsultation: { findFirst: vi.fn() },
  customerProfile: { findUnique: vi.fn() },
  doctorProfile: { findUnique: vi.fn() },
  review: { findUnique: vi.fn(), create: vi.fn() },
}));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => db }));

describe('consultation reviews', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    const app = express();
    app.use(createConsultationReviewRouter(async req => req.headers.authorization === 'Bearer patient' ? 'patient' : null));
    server = app.listen(0);
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No server address');
    base = 'http://127.0.0.1:' + address.port;
  });
  afterAll(() => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
  beforeEach(() => {
    vi.resetAllMocks();
    db.telemedConsultation.findFirst.mockResolvedValue({ doctorUserId: 'doctor' });
    db.customerProfile.findUnique.mockResolvedValue({ id: 'customer-profile' });
    db.doctorProfile.findUnique.mockResolvedValue({ id: 'doctor-profile' });
    db.review.findUnique.mockResolvedValue(null);
    db.review.create.mockResolvedValue({ rating: 5, status: 'PENDING' });
  });
  const call = (body?: unknown, authorized = true) => fetch(base + '/chat/consultations/c1/review', {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(authorized ? { authorization: 'Bearer patient' } : {}), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  it('requires authentication and a completed consultation owned by the patient', async () => {
    expect((await call({ rating: 5 }, false)).status).toBe(401);
    db.telemedConsultation.findFirst.mockResolvedValue(null);
    expect((await call({ rating: 5 })).status).toBe(404);
    expect(db.telemedConsultation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'c1', patientUserId: 'patient', completedAt: { not: null } }),
    }));
    expect(db.review.create).not.toHaveBeenCalled();
  });
  it('validates and creates one moderated review', async () => {
    expect((await call({ rating: 6 })).status).toBe(422);
    expect((await call({ rating: 5, comment: 'Helpful' })).status).toBe(201);
    expect(db.review.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ id: 'telemed_review_c1', customerId: 'customer-profile',
        doctorId: 'doctor-profile', rating: 5, comment: 'Helpful', status: 'PENDING' }),
    }));
    db.review.findUnique.mockResolvedValue({ customerId: 'customer-profile', doctorId: 'doctor-profile', rating: 5, status: 'PENDING' });
    expect((await call({ rating: 4 })).status).toBe(409);
    expect(await (await call()).json()).toEqual({ review: { rating: 5, status: 'PENDING' } });
  });
});
