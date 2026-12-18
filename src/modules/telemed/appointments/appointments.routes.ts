import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { getPrisma } from '../../../shared/database/prisma.js';
import { presenceState } from '../../service-flow/presence.rules.js';
import { getPolicy } from '../../service-flow/settings.service.js';
import { loadCatalogDefaults } from '../../partner-auth/catalog-admin.service.js';
import { imageUrl } from '../../partner-auth/service-gallery.rules.js';
import { effectiveContent } from '../../partner-auth/service-catalog.rules.js';
import { InstantError } from '../consultation/instant-service.js';
import { bdtToPoisha, poishaToBdt } from '../ledger/journal.js';
import { GatewayNotConfiguredError, type PaymentGatewayAdapter } from '../payments/gateway.js';
import type { InstantConsultationService } from '../consultation/instant-service.js';
import { appointmentSlots, APPOINTMENT_MINUTES } from './slots.js';
import { approvedDoctorScopes, offeringScopeApproved } from '../../service-flow/doctor-offering-permission.js';
import { offeringDeliveryAllowed } from '../../service-flow/offering-delivery.service.js';

const occupied = ['PENDING_PAYMENT', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'SETTLEMENT_ELIGIBLE', 'SETTLED'] as const;
const bookingView = (c: { id: string; doctorUserId: string; patientUserId: string; status: string; scheduledStart: Date | null; scheduledEnd: Date | null; feePoisha: bigint; intakeProblem: string | null }) => ({
  id: c.id, doctorUserId: c.doctorUserId, patientUserId: c.patientUserId, status: c.status,
  start: c.scheduledStart?.toISOString() ?? null, end: c.scheduledEnd?.toISOString() ?? null,
  feeBdt: poishaToBdt(c.feePoisha), problem: c.intakeProblem,
});

async function doctorState(id: string) {
  const db = getPrisma();
  const doctor = await db.doctorProfile.findFirst({ where: { id, providerStatus: 'ACTIVE', user: { status: 'ACTIVE' } } });
  if (!doctor) return null;
  const [presence, policy] = await Promise.all([
    db.providerPresence.findUnique({ where: { kind_providerId: { kind: 'DOCTOR', providerId: id } } }), getPolicy(),
  ]);
  const online = presenceState(presence, new Date(), policy.heartbeatStaleSec).active;
  return { doctor, online, instantAvailable: online && doctor.acceptsEmergency && !!presence?.emergencyEnabled &&
    !presence.activeEmergencyRequestId && doctor.emergencyFeeBdt !== null && doctor.emergencyFeeBdt.gt(0) };
}

export function createAppointmentsRouter(deps: {
  authUserId: (req: Request) => string | null | Promise<string | null>;
  gateway: PaymentGatewayAdapter;
  instant: InstantConsultationService;
  callsConfigured?: boolean;
}) {
  const router = express.Router();
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response) => { void fn(req, res).catch((error: unknown) => {
      if (error instanceof InstantError && !res.headersSent) {
        res.status(error.code === 'NOT_FOUND' ? 404 : 409).json({ error: error.code }); return;
      }
      if (!res.headersSent) res.status(503).json({ error: 'APPOINTMENTS_UNAVAILABLE' });
    }); };
  const auth = async (req: Request, res: Response) => {
    const id = await deps.authUserId(req);
    if (!id) res.status(401).json({ error: 'UNAUTHENTICATED' });
    return id;
  };
  router.get('/doctors/:id', wrap(async (req, res) => {
    const state = await doctorState(String(req.params.id));
    if (!state) { res.status(404).json({ error: 'NOT_FOUND' }); return; }
    const { doctor: d, online, instantAvailable } = state;
    const [services, ranges] = await Promise.all([
      getPrisma().providerServiceOffering.findMany({
        where: { kind: 'DOCTOR', providerId: d.id, isActive: true, adminHidden: false, approval: 'APPROVED' },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, title: true, description: true, mode: true, priceBdt: true, durationMinutes: true,
          species: true, includes: true, bookingModes: true, catalogId: true,
          images: { where: { approval: 'APPROVED' }, orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }],
            select: { uploadedFileId: true } } },
      }),
      getPrisma().partnerScheduleSlot.findMany({ where: { userId: d.userId } }),
    ]);
    const [defaults, areas, approvedScopes] = await Promise.all([
      loadCatalogDefaults(services.flatMap(s => s.catalogId ? [s.catalogId] : [])),
      getPrisma().doctorProfileArea.findMany({ where: { doctorId: d.id },
        orderBy: { priority: 'asc' }, select: { area: { select: { name: true, nameBn: true } } } }),
      approvedDoctorScopes(d.id),
    ]);
    res.set('Cache-Control', 'no-store').json({
      id: d.id, name: d.displayName, degree: d.degree, specialization: d.specialization, bio: d.bio,
      photoUrl: d.profilePhotoUrl, experienceYears: d.experienceYears, rating: Number(d.ratingAvg),
      ratingCount: d.ratingCount, online, instantAvailable: deps.callsConfigured !== false && instantAvailable,
      scheduledEnabled: deps.callsConfigured !== false && d.acceptsOnlineConsultation,
      areas: areas.map(a => ({ name: a.area.name, nameBn: a.area.nameBn })),
      onlineFeeBdt: d.onlineFeeBdt?.toFixed(2) ?? null, emergencyFeeBdt: d.emergencyFeeBdt?.toFixed(2) ?? null,
      hasHours: ranges.length > 0,
      services: services.filter(s => offeringScopeApproved(s.species, approvedScopes)).map(s => {
        const content = effectiveContent({ description: s.description, includes: s.includes,
          images: s.images.map(i => imageUrl(i.uploadedFileId)), video: null },
        s.catalogId ? defaults.get(s.catalogId) ?? null : null);
        return { id: s.id, title: s.title, description: content.description, includes: content.includes,
          images: content.images, mode: s.mode, priceBdt: s.priceBdt.toFixed(2), durationMinutes: s.durationMinutes,
          species: s.species, bookingModes: s.bookingModes };
      }),
    });
  }));
  router.get('/doctors/:id/slots', wrap(async (req, res) => {
    const state = await doctorState(String(req.params.id));
    if (!state) { res.status(404).json({ error: 'NOT_FOUND' }); return; }
    const db = getPrisma();
    const ranges = await db.partnerScheduleSlot.findMany({ where: { userId: state.doctor.userId } });
    const slots = deps.callsConfigured !== false && state.doctor.acceptsOnlineConsultation ? appointmentSlots(ranges) : [];
    const taken = await db.telemedConsultation.findMany({
      where: { doctorUserId: state.doctor.userId, mode: 'SCHEDULED', status: { in: [...occupied] },
        scheduledStart: { lt: new Date((slots.at(-1)?.getTime() ?? 0) + APPOINTMENT_MINUTES * 60_000) },
        scheduledEnd: { gt: new Date() } }, select: { scheduledStart: true, scheduledEnd: true },
    });
    res.set('Cache-Control', 'no-store').json({ slotMinutes: APPOINTMENT_MINUTES, timeZone: 'Asia/Dhaka',
      slots: slots.filter(s => !taken.some(c => c.scheduledStart && c.scheduledEnd &&
        c.scheduledStart.getTime() < s.getTime() + APPOINTMENT_MINUTES * 60_000 &&
        c.scheduledEnd.getTime() > s.getTime())).map(s => s.toISOString()) });
  }));
  router.get('/doctors/:id/reviews', wrap(async (req, res) => {
    const state = await doctorState(String(req.params.id));
    if (!state) { res.status(404).json({ error: 'NOT_FOUND' }); return; }
    const raw = Number(req.query.offset ?? 0);
    const offset = Number.isSafeInteger(raw) && raw >= 0 ? Math.min(raw, 100000) : 0;
    const reviews = await getPrisma().review.findMany({ where: { doctorId: state.doctor.id, status: 'APPROVED' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: 21,
      select: { id: true, rating: true, comment: true, createdAt: true } });
    res.set('Cache-Control', 'no-store').json({ reviews: reviews.slice(0, 20), hasMore: reviews.length > 20 });
  }));
  router.post('/appointments', express.json({ limit: '4kb' }), wrap(async (req, res) => {
    const patient = await auth(req, res);
    if (!patient) return;
    if (deps.callsConfigured === false) { res.status(503).json({ error: 'CALLS_UNAVAILABLE' }); return; }
    const { doctorProfileId, start, problem, offeringId } = req.body ?? {};
    if (typeof doctorProfileId !== 'string' || typeof start !== 'string' || typeof problem !== 'string' ||
      problem.trim().length < 3 || problem.trim().length > 500 ||
      (offeringId != null && typeof offeringId !== 'string')) {
      res.status(422).json({ error: 'INVALID_BODY' }); return;
    }
    const at = new Date(start);
    if (!Number.isFinite(at.getTime())) { res.status(422).json({ error: 'INVALID_SLOT' }); return; }
    const db = getPrisma();
    const result = await db.$transaction(async tx => {
      // Serialize bookings for the same doctor, including pending payments.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${doctorProfileId}))`;
      const d = await tx.doctorProfile.findFirst({ where: { id: doctorProfileId, providerStatus: 'ACTIVE',
        acceptsOnlineConsultation: true, user: { status: 'ACTIVE' } } });
      if (!d || d.userId === patient) return { error: 'DOCTOR_UNAVAILABLE' } as const;
      const ranges = await tx.partnerScheduleSlot.findMany({ where: { userId: d.userId } });
      if (!appointmentSlots(ranges).some(s => s.getTime() === at.getTime())) return { error: 'INVALID_SLOT' } as const;
      const existing = await tx.telemedConsultation.findFirst({ where: { doctorUserId: d.userId, mode: 'SCHEDULED',
        scheduledStart: { lt: new Date(at.getTime() + APPOINTMENT_MINUTES * 60_000) },
        scheduledEnd: { gt: at }, status: { in: [...occupied] } }, select: { id: true } });
      if (existing) return { error: 'SLOT_TAKEN' } as const;
      const pending = await tx.telemedConsultation.count({ where: { patientUserId: patient, mode: 'SCHEDULED', status: 'PENDING_PAYMENT' } });
      if (pending >= 3) return { error: 'TOO_MANY_PENDING' } as const;
      let fee = d.onlineFeeBdt;
      if (offeringId) {
        const service = await tx.providerServiceOffering.findFirst({ where: { id: offeringId, kind: 'DOCTOR',
          providerId: d.id, isActive: true, adminHidden: false, approval: 'APPROVED', mode: 'ONLINE_CONSULTATION' } });
        if (!service || (service.bookingModes.length && !service.bookingModes.includes('SCHEDULED')) ||
          !await offeringDeliveryAllowed(service.catalogId, service.mode, tx) ||
          !offeringScopeApproved(service.species, await approvedDoctorScopes(d.id, tx))) return { error: 'SERVICE_UNAVAILABLE' } as const;
        fee = service.priceBdt;
      }
      if (!fee || fee.lte(0)) return { error: 'FEE_UNAVAILABLE' } as const;
      const amount = bdtToPoisha(fee.toFixed(2));
      const merchant = ('PD' + randomUUID().replace(/-/g, '').slice(0, 24)).toUpperCase();
      const c = await tx.telemedConsultation.create({ data: {
        mode: 'SCHEDULED', status: 'PENDING_PAYMENT', patientUserId: patient, doctorUserId: d.userId,
        scheduledStart: at, scheduledEnd: new Date(at.getTime() + APPOINTMENT_MINUTES * 60_000),
        feePoisha: amount, intakeProblem: problem.trim(),
        payment: { create: { customerUserId: patient, provider: deps.gateway.provider, merchantTransactionId: merchant,
          amountPoisha: amount, idempotencyKey: 'scheduled:' + merchant } },
        events: { create: { toStatus: 'PENDING_PAYMENT', actorUserId: patient,
          reason: offeringId ? 'scheduled offering:' + offeringId : 'scheduled request' } },
      } });
      return { c, merchant, amount };
    });
    if ('error' in result) { res.status(409).json(result); return; }
    try {
      const init = await deps.gateway.initialize({ merchantTransactionId: result.merchant, amountPoisha: result.amount,
        currency: 'BDT', customerId: patient, description: 'Scheduled consultation' });
      res.status(201).json({ id: result.c.id, redirectUrl: init.redirectUrl, feeBdt: poishaToBdt(result.amount) });
    } catch (error) {
      if (error instanceof GatewayNotConfiguredError) {
        await db.$transaction(async tx => {
          await tx.telemedConsultation.updateMany({ where: { id: result.c.id, status: 'PENDING_PAYMENT' }, data: { status: 'PAYMENT_FAILED' } });
          await tx.telemedPayment.updateMany({ where: { consultationId: result.c.id, status: 'INITIATED' }, data: { status: 'FAILED' } });
          await tx.telemedConsultationEvent.create({ data: { consultationId: result.c.id, fromStatus: 'PENDING_PAYMENT', toStatus: 'PAYMENT_FAILED', reason: 'gateway not configured' } });
        });
      }
      // The gateway may have received the request. Keep the reservation until verification resolves it.
      res.status(503).json({ error: 'PAYMENT_NOT_AVAILABLE', consultationId: result.c.id });
    }
  }));
  router.post('/appointments/:id/verify-payment', wrap(async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    const c = await deps.instant.verifyPayment(String(req.params.id), user);
    res.json({ id: c.id, status: c.status });
  }));
  router.get('/appointments/mine', wrap(async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    const rows = await getPrisma().telemedConsultation.findMany({ where: { mode: 'SCHEDULED',
      OR: [{ patientUserId: user }, { doctorUserId: user, status: { notIn: ['PENDING_PAYMENT', 'PAYMENT_FAILED'] } }] },
      orderBy: { scheduledStart: 'desc' }, take: 100 });
    const peerIds = [...new Set(rows.map(c => c.patientUserId === user ? c.doctorUserId : c.patientUserId))];
    const [doctors, customers] = await Promise.all([
      getPrisma().doctorProfile.findMany({ where: { userId: { in: peerIds } }, select: { userId: true, displayName: true } }),
      getPrisma().customerProfile.findMany({ where: { userId: { in: peerIds } }, select: { userId: true, displayName: true } }),
    ]);
    const names = new Map([...customers, ...doctors].map(p => [p.userId, p.displayName]));
    const profiles = await getPrisma().doctorProfile.findMany({ where: { userId: { in: peerIds } }, select: { userId: true, id: true } });
    const profileIds = new Map(profiles.map(p => [p.userId, p.id]));
    res.set('Cache-Control', 'no-store').json({ appointments: rows.map(c => ({
      ...bookingView(c), peerName: names.get(c.patientUserId === user ? c.doctorUserId : c.patientUserId) ?? null,
      peerDoctorProfileId: profileIds.get(c.patientUserId === user ? c.doctorUserId : c.patientUserId) ?? null,
    })) });
  }));
  router.get('/appointments/alerts', wrap(async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    const rows = await getPrisma().notification.findMany({ where: { userId: user, readAt: null,
      metadataJson: { path: ['kind'], equals: 'telemed_appointment' } }, orderBy: { createdAt: 'desc' }, take: 20 });
    const withIds = rows.map(n => ({ n, meta: n.metadataJson as { consultationId?: string; alertType?: string } | null }));
    const ids = withIds.flatMap(r => typeof r.meta?.consultationId === 'string' ? [r.meta.consultationId] : []);
    const active = await getPrisma().telemedConsultation.findMany({ where: { id: { in: ids }, OR: [
      { mode: 'INSTANT', status: 'AWAITING_DOCTOR', respondBy: { gt: new Date() } },
      { mode: 'SCHEDULED', status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
        scheduledStart: { lte: new Date() }, scheduledEnd: { gt: new Date() } },
    ] }, select: { id: true } });
    const live = new Set(active.map(c => c.id));
    const stale = withIds.filter(r => !r.meta?.consultationId || !live.has(r.meta.consultationId)).map(r => r.n.id);
    if (stale.length) await getPrisma().notification.updateMany({ where: { id: { in: stale }, userId: user },
      data: { readAt: new Date() } });
    res.set('Cache-Control', 'no-store').json({ alerts: withIds.filter(r => r.meta?.consultationId && live.has(r.meta.consultationId))
      .map(({ n }) => ({ id: n.id, title: n.title, body: n.body, metadata: n.metadataJson })) });
  }));
  router.post('/appointments/alerts/:id/read', wrap(async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    await getPrisma().notification.updateMany({ where: { id: String(req.params.id), userId: user,
      metadataJson: { path: ['kind'], equals: 'telemed_appointment' } }, data: { readAt: new Date() } });
    res.json({ ok: true });
  }));
  router.post('/appointments/:id/join', wrap(async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    const db = getPrisma();
    const c = await db.telemedConsultation.findFirst({ where: { id: String(req.params.id), mode: 'SCHEDULED',
      OR: [{ patientUserId: user }, { doctorUserId: user }] } });
    if (!c || !c.scheduledStart || !c.scheduledEnd || !['SCHEDULED', 'IN_PROGRESS'].includes(c.status) ||
      Date.now() < c.scheduledStart.getTime() - 5 * 60_000 || Date.now() >= c.scheduledEnd.getTime()) {
      res.status(409).json({ error: 'APPOINTMENT_NOT_JOINABLE' }); return;
    }
    if (c.status === 'SCHEDULED') await db.$transaction(async tx => {
      const moved = await tx.telemedConsultation.updateMany({ where: { id: c.id, status: 'SCHEDULED' },
        data: { status: 'IN_PROGRESS', startedAt: new Date() } });
      if (moved.count) await tx.telemedConsultationEvent.create({ data: { consultationId: c.id, fromStatus: 'SCHEDULED',
        toStatus: 'IN_PROGRESS', actorUserId: user, reason: 'appointment joined' } });
    });
    res.json({ id: c.id, status: 'IN_PROGRESS' });
  }));
  return router;
}
