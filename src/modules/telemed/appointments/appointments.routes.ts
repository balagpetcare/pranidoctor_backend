import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { getPrisma } from '../../../shared/database/prisma.js';
import { presenceState } from '../../service-flow/presence.rules.js';
import { publicHomePlan } from '../../service-flow/home-visit-plan.service.js';
import { getPolicy } from '../../service-flow/settings.service.js';
import { bookedVisits, overlaps } from '../../service-flow/booked-visits.js';
import { loadCatalogDefaults } from '../../partner-auth/catalog-admin.service.js';
import { imageUrl } from '../../partner-auth/service-gallery.rules.js';
import { effectiveContent } from '../../partner-auth/service-catalog.rules.js';
import { issuePlaybackUrls, videosForOfferings } from '../../partner-auth/service-video.service.js';
import { InstantError } from '../consultation/instant-service.js';
import { bdtToPoisha, poishaToBdt } from '../ledger/journal.js';
import { GatewayNotConfiguredError, type PaymentGatewayAdapter } from '../payments/gateway.js';
import type { InstantConsultationService } from '../consultation/instant-service.js';
import { unreadByConsultation } from '../chat/unread.js';
import { appointmentSlots, APPOINTMENT_MINUTES } from './slots.js';
import { approvedDoctorScopes, offeringScopeApproved } from '../../service-flow/doctor-offering-permission.js';
import { offeringDeliveryAllowed } from '../../service-flow/offering-delivery.service.js';
import { matchCatalogSpecies, readAnimalCatalog } from '../service-care/question-bank.js';
import { isLegacyGroupOffering } from '../../service-flow/doctor-discovery.rules.js';
import { bookingSpeciesOfCode, catalogCodeOfSpecies, isGroupCode } from '../../service-flow/policy.rules.js';
import { speciesLabelBn, speciesLabelEn } from '../../partner-auth/partner-services.rules.js';
import { reconcileStaleEmergencyLock } from '../../service-flow/admin-presence.service.js';

const occupied = ['PENDING_PAYMENT', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'SETTLEMENT_ELIGIBLE', 'SETTLED'] as const;
const bookingView = (c: { id: string; doctorUserId: string; patientUserId: string; status: string; scheduledStart: Date | null; scheduledEnd: Date | null; feePoisha: bigint; intakeProblem: string | null; intakeSpeciesCode?: string | null }) => ({
  id: c.id, doctorUserId: c.doctorUserId, patientUserId: c.patientUserId, status: c.status,
  start: c.scheduledStart?.toISOString() ?? null, end: c.scheduledEnd?.toISOString() ?? null,
  feeBdt: poishaToBdt(c.feePoisha), problem: c.intakeProblem, intakeSpeciesCode: c.intakeSpeciesCode ?? null,
});

async function doctorState(id: string) {
  const db = getPrisma();
  const doctor = await db.doctorProfile.findFirst({ where: { id, providerStatus: 'ACTIVE', user: { status: 'ACTIVE' } } });
  if (!doctor) return null;
  const [presenceRaw, policy] = await Promise.all([
    db.providerPresence.findUnique({ where: { kind_providerId: { kind: 'DOCTOR', providerId: id } } }), getPolicy(),
  ]);
  const presence = await reconcileStaleEmergencyLock(presenceRaw);
  const online = presenceState(presence, new Date(), policy.heartbeatStaleSec).active;
  // Availability to NEW patients is presence/toggle based only (online + emergency switch + admin-granted
  // INSTANT permission). The fee comes exclusively from the offering at booking time (never a profile fee),
  // so no generic fee is checked here. A doctor already handling another online consultation stays instantly
  // bookable here; the one-live-call-at-a-time limit is enforced at call start (see call-service.ts start()),
  // not at booking.
  return { doctor, online,
    instantAvailable: online && doctor.acceptsEmergency && !!presence?.emergencyEnabled && !!presence?.instantPermission };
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
    const species = typeof req.query.species === 'string' ? req.query.species.trim() : null;
    const serviceWhere = { kind: 'DOCTOR' as const, providerId: d.id, isActive: true, adminHidden: false, approval: 'APPROVED' as const,
      ...(species ? { species: { has: species } } : {}) };
    const [services, ranges] = await Promise.all([
      getPrisma().providerServiceOffering.findMany({
        where: serviceWhere,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, title: true, description: true, mode: true, priceBdt: true, instantPriceBdt: true, durationMinutes: true,
          species: true, includes: true, bookingModes: true, catalogId: true,
          images: { where: { approval: 'APPROVED' }, orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }],
            select: { uploadedFileId: true } } },
      }),
      getPrisma().partnerScheduleSlot.findMany({ where: { userId: d.userId } }),
    ]);
    const catalogIds = services.flatMap(s => s.catalogId ? [s.catalogId] : []);
    const [defaults, areas, approvedScopes, videos, homePlan, catalogRows] = await Promise.all([
      loadCatalogDefaults(catalogIds),
      getPrisma().doctorProfileArea.findMany({ where: { doctorId: d.id },
        orderBy: { priority: 'asc' }, select: { area: { select: { name: true, nameBn: true } } } }),
      approvedDoctorScopes(d.id),
      videosForOfferings(services.map(s => s.id)),
      publicHomePlan({ id: d.id, userId: d.userId }),
      catalogIds.length ? getPrisma().serviceCatalogItem.findMany({ where: { id: { in: catalogIds } }, select: { id: true, category: true } }) : [],
    ]);
    const categories = new Map(catalogRows.map(c => [c.id, c.category]));
    res.set('Cache-Control', 'no-store').json({
      id: d.id, name: d.displayName, degree: d.degree, specialization: d.specialization, bio: d.bio,
      registrationNo: d.licenseNumber,
      photoUrl: d.profilePhotoUrl, experienceYears: d.experienceYears, rating: Number(d.ratingAvg),
      ratingCount: d.ratingCount, online, instantAvailable: deps.callsConfigured !== false && instantAvailable,
      scheduledEnabled: deps.callsConfigured !== false && d.acceptsOnlineConsultation,
      areas: areas.map(a => ({ name: a.area.name, nameBn: a.area.nameBn })),
      // Fees are exposure on offerings (services below); profile-level generic fees
      // (onlineFeeBdt/emergencyFeeBdt) are never exposed because they are never used.
      hasHours: ranges.length > 0,
      homePlan,
      clinic: d.clinicAddress ? { name: d.clinicName, address: d.clinicAddress } : null,
      services: await Promise.all(services
        .filter(s => !isLegacyGroupOffering(s.species) && offeringScopeApproved(s.species, approvedScopes))
        .map(async s => {
        const ownVideo = videos.get(s.id);
        const content = effectiveContent({ description: s.description, includes: s.includes,
          images: s.images.map(i => imageUrl(i.uploadedFileId)),
          video: ownVideo?.approval === 'APPROVED' && ownVideo.status === 'READY'
            ? { assetId: ownVideo.assetId, durationSec: ownVideo.durationSec, ready: true } : null },
        s.catalogId ? defaults.get(s.catalogId) ?? null : null);
        const playback = content.video?.ready ? await issuePlaybackUrls(content.video.assetId, '') : null;
        return { id: s.id, title: s.title, description: content.description, includes: content.includes,
          videoUrl: playback?.url ?? null,
          images: content.images, mode: s.mode, priceBdt: s.priceBdt.toFixed(2),
          instantPriceBdt: s.mode === 'ONLINE_CONSULTATION' ? (s.instantPriceBdt ?? s.priceBdt).toFixed(2) : null,
          category: s.catalogId ? categories.get(s.catalogId) ?? null : null, durationMinutes: s.durationMinutes,
          species: s.species, bookingModes: s.bookingModes };
      })),
    });
  }));
  router.get('/doctors/:id/animal-services', wrap(async (req, res) => {
    const state = await doctorState(String(req.params.id));
    if (!state) { res.status(404).json({ error: 'NOT_FOUND' }); return; }
    const rows = await getPrisma().providerServiceOffering.findMany({
      where: { kind: 'DOCTOR', providerId: state.doctor.id, isActive: true, adminHidden: false, approval: 'APPROVED',
        // This list opens the online booking screen, so on-site gigs do not belong in it.
        mode: { in: ['ONLINE_CONSULTATION', 'EMERGENCY_CALL'] } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, species: true, mode: true, priceBdt: true, instantPriceBdt: true, title: true, bookingModes: true, durationMinutes: true },
    });
    const scopes = await approvedDoctorScopes(state.doctor.id);
    res.set('Cache-Control', 'no-store').json({ offerings: rows
      .filter((r) => !isLegacyGroupOffering(r.species) && offeringScopeApproved(r.species, scopes))
      .flatMap((row) => row.species.filter((s) => !isGroupCode(s) && s !== 'bird').map((species) => ({
      // `id` lets the row be passed on as the chosen service by the booking screen.
      id: row.id, offeringId: row.id, species, speciesLabel: speciesLabelBn(species), speciesLabelEn: speciesLabelEn(species),
      bookingModes: row.bookingModes, durationMinutes: row.durationMinutes, mode: row.mode, title: row.title, priceBdt: row.priceBdt.toFixed(2),
      instantPriceBdt: (row.instantPriceBdt ?? row.priceBdt).toFixed(2),
    }))) });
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
    // A doctor visiting a farm or sitting in the clinic cannot take a call.
    const last = slots.at(-1);
    const visits = last ? await bookedVisits(db, { kind: 'DOCTOR', providerId: state.doctor.id }, new Date(),
      new Date(last.getTime() + APPOINTMENT_MINUTES * 60_000), (await getPolicy()).slotMinutes) : [];
    const busy = [...visits, ...taken.flatMap(c => c.scheduledStart && c.scheduledEnd ? [{ start: c.scheduledStart, end: c.scheduledEnd }] : [])];
    const isTaken = (s: Date) => overlaps(busy, s, new Date(s.getTime() + APPOINTMENT_MINUTES * 60_000));
    // Additive: `slots` stays the free-only list existing clients already read. The booking
    // UI shows booked times struck through rather than hiding them, so the same generated
    // grid is returned as `takenSlots` — the slot's own start/end, not the consultation's.
    const takenSlots = slots.filter(isTaken).map(s => ({ start: s.toISOString(),
      end: new Date(s.getTime() + APPOINTMENT_MINUTES * 60_000).toISOString() }));
    res.set('Cache-Control', 'no-store').json({ slotMinutes: APPOINTMENT_MINUTES, timeZone: 'Asia/Dhaka',
      slots: slots.filter(s => !isTaken(s)).map(s => s.toISOString()), takenSlots });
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
    const { doctorProfileId, start, problem, offeringId, animalSpeciesCode } = req.body ?? {};
    if (typeof doctorProfileId !== 'string' || typeof start !== 'string' || typeof problem !== 'string' ||
      problem.trim().length < 3 || problem.trim().length > 500 ||
      (offeringId != null && typeof offeringId !== 'string') ||
      (animalSpeciesCode != null && (typeof animalSpeciesCode !== 'string' || !/^[A-Za-z0-9_]{2,40}$/.test(animalSpeciesCode)))) {
      res.status(422).json({ error: 'INVALID_BODY' }); return;
    }
    const at = new Date(start);
    if (!Number.isFinite(at.getTime())) { res.status(422).json({ error: 'INVALID_SLOT' }); return; }
    // A species code the catalog does not know is now a hard client error, never a silent drop:
    // silently discarding group codes (e.g. `cattle_goat`) made valid bookings fail later with
    // SERVICE_UNAVAILABLE and hid the real cause (P8).
    let speciesCode: string | null = null;
    let bookingSpecies: string | null = null;
    if (typeof animalSpeciesCode === 'string') {
      const catalog = await readAnimalCatalog();
      const direct = bookingSpeciesOfCode(animalSpeciesCode);
      const matched = matchCatalogSpecies(catalog.species, animalSpeciesCode) ??
        (direct ? matchCatalogSpecies(catalog.species, catalogCodeOfSpecies(direct)) : null);
      const matchedBird = catalog.birdSpecies?.find((bird) =>
        bird.code.trim().toUpperCase() === animalSpeciesCode.trim().toUpperCase());
      if (!matched && !matchedBird) {
        res.status(422).json({ error: 'INVALID_SPECIES', message: 'এই প্রাণী-কোডটি ক্যাটালগে নেই।' }); return;
      }
      // Named pet birds are part of the static booking catalog and are intentionally not
      // duplicated in AnimalSpecies, so scheduled and instant flows accept the same code set.
      speciesCode = matched?.code ?? matchedBird!.code;
      // Gigs are stored under the booking code ('hen'), not the catalog code ('CHICKEN').
      bookingSpecies = bookingSpeciesOfCode(speciesCode);
    }
    const db = getPrisma();
    const { slotMinutes } = await getPolicy();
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
      const end = new Date(at.getTime() + APPOINTMENT_MINUTES * 60_000);
      if (overlaps(await bookedVisits(tx, { kind: 'DOCTOR', providerId: d.id }, at, end, slotMinutes), at, end)) return { error: 'SLOT_TAKEN' } as const;
      const pending = await tx.telemedConsultation.count({ where: { patientUserId: patient, mode: 'SCHEDULED', status: 'PENDING_PAYMENT' } });
      if (pending >= 3) return { error: 'TOO_MANY_PENDING' } as const;
      if (!offeringId || !bookingSpecies) return { error: 'SERVICE_UNAVAILABLE' } as const;
      const service = await tx.providerServiceOffering.findFirst({ where: { id: offeringId, kind: 'DOCTOR',
        providerId: d.id, isActive: true, adminHidden: false, approval: 'APPROVED', mode: 'ONLINE_CONSULTATION',
        species: { has: bookingSpecies } } });
      if (!service || (service.bookingModes.length && !service.bookingModes.includes('SCHEDULED')) ||
        !await offeringDeliveryAllowed(service.catalogId, service.mode, tx) ||
        !offeringScopeApproved(service.species, await approvedDoctorScopes(d.id, tx))) return { error: 'SERVICE_UNAVAILABLE' } as const;
      const fee = service.priceBdt;
      if (!fee || fee.lte(0)) return { error: 'FEE_UNAVAILABLE' } as const;
      const amount = bdtToPoisha(fee.toFixed(2));
      const merchant = ('PD' + randomUUID().replace(/-/g, '').slice(0, 24)).toUpperCase();
      const c = await tx.telemedConsultation.create({ data: {
        mode: 'SCHEDULED', status: 'PENDING_PAYMENT', patientUserId: patient, doctorUserId: d.userId,
        scheduledStart: at, scheduledEnd: new Date(at.getTime() + APPOINTMENT_MINUTES * 60_000),
        feePoisha: amount, intakeProblem: problem.trim(), intakeSpeciesCode: speciesCode,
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
    const db = getPrisma();
    const rows = await db.telemedConsultation.findMany({ where: { mode: 'SCHEDULED',
      OR: [{ patientUserId: user }, { doctorUserId: user, status: { notIn: ['PENDING_PAYMENT', 'PAYMENT_FAILED'] } }] },
      orderBy: { scheduledStart: 'desc' }, take: 100,
      include: { intakeAnimal: { select: { name: true, tagNumber: true, species: { select: { code: true, labelBn: true } } } } } });
    const peerOf = (c: { patientUserId: string; doctorUserId: string }) => c.patientUserId === user ? c.doctorUserId : c.patientUserId;
    const peerIds = [...new Set(rows.map(peerOf))];
    const catalog = await readAnimalCatalog();
    const speciesLabels = new Map(catalog.species.map(s => [s.code.toUpperCase(), s.label]));
    const [doctors, customers, profiles, unread] = await Promise.all([
      db.doctorProfile.findMany({ where: { userId: { in: peerIds } },
        select: { userId: true, displayName: true, profilePhotoUrl: true } }),
      db.customerProfile.findMany({ where: { userId: { in: peerIds } },
        select: { userId: true, displayName: true, profilePhotoUrl: true, profilePhotoThumbUrl: true } }),
      db.doctorProfile.findMany({ where: { userId: { in: peerIds } }, select: { userId: true, id: true } }),
      unreadByConsultation(user, rows.map(c => c.id)),
    ]);
    const names = new Map([...customers, ...doctors].map(p => [p.userId, p.displayName]));
    const profileIds = new Map(profiles.map(p => [p.userId, p.id]));
    const avatars = new Map<string, string>([
      ...customers.flatMap(p => p.profilePhotoThumbUrl ?? p.profilePhotoUrl
        ? [[p.userId, (p.profilePhotoThumbUrl ?? p.profilePhotoUrl)!] as [string, string]] : []),
      ...doctors.flatMap(p => p.profilePhotoUrl ? [[p.userId, p.profilePhotoUrl] as [string, string]] : []),
    ]);
    res.set('Cache-Control', 'no-store').json({ appointments: rows.map(c => {
      const peer = peerOf(c);
      const animal = c.intakeAnimal;
      const speciesCode = animal?.species.code ?? c.intakeSpeciesCode ?? null;
      return { ...bookingView(c),
        peerName: names.get(peer) ?? null, peerUserId: peer,
        peerRole: c.patientUserId === user ? 'DOCTOR' : 'PATIENT',
        peerDoctorProfileId: profileIds.get(peer) ?? null, peerAvatarUrl: avatars.get(peer) ?? null,
        // The card shows the animal by name and species; the thumbnail key comes from the species row so a
        // buffalo is not drawn as a cow.
        animalName: animal?.name ?? c.intakeAnimalType ?? null, animalTagNumber: animal?.tagNumber ?? null,
        speciesName: speciesCode ? (speciesLabels.get(speciesCode.toUpperCase()) ?? speciesCode) : null,
        unread: unread.get(c.id) ?? 0 };
    }) });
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
