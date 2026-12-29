/**
 * Everything one account has done, as named datasets of flat rows ("orders", "walletTxns", ...).
 *
 * Every dataset pages by the same (time, id) cursor and reads through an index on the account, so a tab costs the same
 * whether the platform has a thousand users or fifteen million. `private` datasets are for ADMIN and SUPER_ADMIN only:
 * clinical, document, login and personal-bookkeeping data that support staff do not need.
 */
import type { Prisma, PrismaClient } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { maskPhone } from '../portal/masking.js';
import type { SupportActor } from '../support/support-admin.service.js';

import { resolveAccount, type AccountKeys } from './account.service.js';
import { fail, type Result } from './directory.service.js';
import { clip, iso, listStaffActions, newest, num, older, poisha, readDataset, readTimeline, type Item, type RecordDataset, type RecordPage, type Seek, type TimelinePage } from './record-kit.js';

type Dataset = RecordDataset<AccountKeys>;

const doctorName = { select: { email: true, doctorProfile: { select: { displayName: true } } } } as const;
type DoctorRef = { email: string | null; doctorProfile: { displayName: string | null } | null };
const nameOfDoctor = (u: DoctorRef | null | undefined): string | null => u?.doctorProfile?.displayName ?? u?.email ?? null;

/** Datasets that hang off the customer profile are empty for an account without one. */
const ofCustomer = (load: (db: PrismaClient, customerId: string, s: Seek) => Promise<Item[]>): Dataset['load'] =>
  (db, k, s) => (k.customerId ? load(db, k.customerId, s) : Promise.resolve([]));

const REQUEST_SELECT = {
  id: true, submittedAt: true, serviceType: true, status: true, isEmergency: true, deliveryMode: true, species: true, totalFeeBdt: true, offeringTitle: true, completedAt: true,
  serviceCategory: { select: { name: true } },
  assignedDoctor: { select: { displayName: true } },
  assignedTechnician: { select: { displayName: true } },
  customer: { select: { displayName: true } },
} satisfies Prisma.ServiceRequestSelect;
type RequestRow = Prisma.ServiceRequestGetPayload<{ select: typeof REQUEST_SELECT }>;
const requestItem = (x: RequestRow): Item => ({
  at: x.submittedAt, id: x.id,
  row: {
    title: x.offeringTitle ?? x.serviceCategory.name, type: x.serviceType, status: x.status, emergency: x.isEmergency, mode: x.deliveryMode, species: x.species,
    provider: x.assignedDoctor?.displayName ?? x.assignedTechnician?.displayName ?? null, customer: x.customer.displayName, amount: num(x.totalFeeBdt), completedAt: iso(x.completedAt),
  },
});

const staffActions = (db: PrismaClient, k: AccountKeys, s: Seek, only: Prisma.AdminAuditEventWhereInput) =>
  listStaffActions(db, { targetType: 'User', targetId: k.userId, ...only }, s);

export const DATASETS = {
  // ---- farm ----
  farms: {
    load: ofCustomer(async (db, customerId, s) => {
      const rows = await db.farm.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take });
      const heads = rows.length ? await db.animal.groupBy({ by: ['farmId'], where: { farmId: { in: rows.map((r) => r.id) }, deletedAt: null }, _count: { _all: true } }) : [];
      const n = new Map(heads.map((h) => [h.farmId, h._count._all]));
      return rows.map((x) => ({ at: x.createdAt, id: x.id, row: { name: x.name, type: x.subType ?? x.type, place: [x.line1, x.villageName, x.locationLabel].filter(Boolean).join(', ') || null, animals: n.get(x.id) ?? 0, active: x.active } }));
    }),
  },
  flocks: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.flock.findMany({ where: { customerId, deletedAt: null, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { farm: { select: { name: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { name: x.name, farm: x.farm?.name ?? null, quantity: x.quantity, placedAt: iso(x.placementDate), status: x.status } }))),
  },
  fattening: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.fatteningBatch.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { name: x.name, goal: x.goalType, startAt: iso(x.startDate), targetAt: iso(x.targetDate), status: x.status } }))),
  },
  workers: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.farmMember.findMany({ where: { farm: { customerId }, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { farm: { select: { name: true } } } }))
        // Farm staff are other people: their number stays masked for everyone.
        .map((x) => ({ at: x.createdAt, id: x.id, row: { name: x.displayName, phone: maskPhone(x.phone), role: x.role, farm: x.farm.name, status: x.status } }))),
  },
  animals: {
    load: ofCustomer(async (db, ownerId, s) =>
      (await db.animal.findMany({
        where: { ownerId, deletedAt: null, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take,
        select: { id: true, createdAt: true, name: true, tagNumber: true, sex: true, status: true, stage: true, dateOfBirth: true, breedNote: true, species: { select: { labelBn: true, labelEn: true } }, breed: { select: { labelBn: true } }, farm: { select: { name: true } } },
      })).map((x) => ({ at: x.createdAt, id: x.id, row: { name: x.name ?? x.tagNumber, tag: x.tagNumber, species: x.species.labelBn, speciesEn: x.species.labelEn, breed: x.breed?.labelBn ?? x.breedNote, sex: x.sex, bornAt: iso(x.dateOfBirth), farm: x.farm?.name ?? null, status: x.status } }))),
  },
  vaccinations: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.vaccinationEvent.findMany({ where: { customerId, deletedAt: null, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { disease: { select: { nameBn: true, nameEn: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { name: x.disease.nameBn, nameEn: x.disease.nameEn, givenAt: iso(x.administeredOn), source: x.source, status: x.verification } }))),
  },
  dewormings: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.dewormEvent.findMany({ where: { customerId, deletedAt: null, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { target: { select: { nameBn: true, nameEn: true } }, product: { select: { brandNameBn: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { name: x.target.nameBn, nameEn: x.target.nameEn, product: x.product?.brandNameBn ?? x.ownerTypedName, givenAt: iso(x.administeredOn), source: x.source, status: x.verification } }))),
  },
  rations: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.feedRationPlan.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, select: { id: true, createdAt: true, status: true, selectedTier: true, costBdtPerDay: true, validUntil: true, animal: { select: { name: true, tagNumber: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { animal: x.animal?.name ?? x.animal?.tagNumber ?? null, tier: x.selectedTier, amount: num(x.costBdtPerDay), until: iso(x.validUntil), status: x.status } }))),
  },
  milk: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.milkRecord.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { animal: { select: { name: true, tagNumber: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { animal: x.animal.name ?? x.animal.tagNumber, day: iso(x.recordedDate), session: x.session, litres: num(x.quantityLiters) } }))),
  },
  health: {
    private: true,
    load: ofCustomer(async (db, customerId, s) =>
      (await db.healthEvent.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { animal: { select: { name: true, tagNumber: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { animal: x.animal?.name ?? x.animal?.tagNumber ?? null, type: x.eventType, title: clip(x.title), day: iso(x.recordedDate) } }))),
  },
  farmFinance: {
    private: true,
    load: ofCustomer(async (db, customerId, s) =>
      (await db.financeRecord.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { type: x.type, category: x.category ?? x.source, amount: num(x.amountBdt), day: iso(x.recordedDate) } }))),
  },

  // ---- services ----
  serviceRequests: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.serviceRequest.findMany({ where: { customerId, ...older('submittedAt', s.cur) }, orderBy: newest('submittedAt'), take: s.take, select: REQUEST_SELECT })).map(requestItem)),
  },
  aiRequests: {
    load: async (db, k, s) =>
      (await db.aiServiceRequest.findMany({ where: { customerUserId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { technicianProfile: { select: { displayName: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { animal: x.animalType, breed: x.breed, provider: x.technicianProfile?.displayName ?? null, emergency: x.isEmergency, amount: num(x.finalFee ?? x.estimatedFee), payment: x.paymentStatus, status: x.status } })),
  },
  consultations: {
    load: async (db, k, s) =>
      (await db.telemedConsultation.findMany({ where: { patientUserId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { doctor: doctorName, payment: { select: { status: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { mode: x.mode, provider: nameOfDoctor(x.doctor), amount: poisha(x.feePoisha), payment: x.payment?.status ?? null, scheduledAt: iso(x.scheduledStart), status: x.status } })),
  },
  /** Which prescriptions exist, not what they say. */
  prescriptions: {
    private: true,
    load: async (db, k, s) => {
      const rows = await db.telemedPrescription.findMany({ where: { patientUserId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, select: { id: true, createdAt: true, serial: true, status: true, version: true, submittedAt: true, followUpAt: true, doctorUserId: true } });
      const doctors = rows.length ? await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.doctorUserId))] } }, select: { id: true, ...doctorName.select } }) : [];
      const by = new Map(doctors.map((d) => [d.id, nameOfDoctor(d)]));
      return rows.map((x) => ({ at: x.createdAt, id: x.id, row: { serial: x.serial, version: x.version, provider: by.get(x.doctorUserId) ?? null, submittedAt: iso(x.submittedAt), followUpAt: iso(x.followUpAt), status: x.status } }));
    },
  },
  reviews: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.providerServiceReview.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { offering: { select: { title: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { title: x.offering.title, rating: x.rating, comment: clip(x.comment), status: x.status } }))),
  },

  // ---- shopping and money ----
  shopOrders: {
    load: async (db, k, s) =>
      (await db.shopOrder.findMany({ where: { userId: k.userId, ...older('placedAt', s.cur) }, orderBy: newest('placedAt'), take: s.take, select: { id: true, placedAt: true, orderNo: true, status: true, paymentMethod: true, paymentStatus: true, totalBdt: true } }))
        .map((x) => ({ at: x.placedAt, id: x.id, row: { no: x.orderNo, amount: num(x.totalBdt), method: x.paymentMethod, payment: x.paymentStatus, status: x.status } })),
  },
  shopReturns: {
    load: async (db, k, s) =>
      (await db.shopReturn.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { order: { select: { orderNo: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { no: x.order.orderNo, reason: clip(x.reason), amount: num(x.refundBdt), status: x.status } })),
  },
  pdOrders: {
    load: async (db, k, s) =>
      (await db.pdProductOrder.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { no: x.orderNo, title: x.productNameBn, quantity: x.quantity, amount: num(x.totalTk), status: x.status } })),
  },
  walletTxns: {
    load: async (db, k, s) =>
      k.walletAccountId
        ? (await db.walletTransaction.findMany({ where: { accountId: k.walletAccountId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
            .map((x) => ({ at: x.createdAt, id: x.id, row: { kind: x.kind, reason: x.reason, amount: num(x.amountBdt), balance: num(x.balanceAfterBdt), note: clip(x.note) } }))
        : [],
  },
  topUps: {
    load: async (db, k, s) =>
      (await db.walletTopUp.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { no: x.merchantTransactionId, amount: poisha(x.amountPoisha), status: x.status } })),
  },
  payments: {
    load: async (db, k, s) =>
      (await db.servicePayment.findMany({ where: { customerUserId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { amount: num(x.amountBdt), method: x.method, refunded: num(x.refundedBdt), status: x.status } })),
  },
  telemedPayments: {
    load: async (db, k, s) =>
      (await db.telemedPayment.findMany({ where: { consultation: { patientUserId: k.userId }, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { no: x.merchantTransactionId, amount: poisha(x.amountPoisha), method: x.provider, status: x.status } })),
  },
  bills: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.billingRecord.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { amount: num(x.total), collected: num(x.totalCollected), method: x.paymentMethod, payment: x.paymentStatus, status: x.status } }))),
  },

  // ---- the same person working as a provider ----
  work: {
    load: async (db, k, s) => {
      const mine = [
        ...(k.doctorProfileId ? [{ assignedDoctorId: k.doctorProfileId }] : []),
        ...(k.technicianProfileId ? [{ assignedTechnicianId: k.technicianProfileId }] : []),
      ];
      if (!mine.length) return [];
      const rows = await db.serviceRequest.findMany({ where: { AND: [{ OR: mine }, older('submittedAt', s.cur)] }, orderBy: newest('submittedAt'), take: s.take, select: REQUEST_SELECT });
      return rows.map(requestItem);
    },
  },
  aiWork: {
    load: async (db, k, s) =>
      k.technicianProfileId
        ? (await db.aiServiceRequest.findMany({ where: { technicianProfileId: k.technicianProfileId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
            .map((x) => ({ at: x.createdAt, id: x.id, row: { animal: x.animalType, breed: x.breed, place: [x.unionOrArea, x.upazila].filter(Boolean).join(', '), emergency: x.isEmergency, amount: num(x.finalFee ?? x.estimatedFee), payment: x.paymentStatus, status: x.status } }))
        : [],
  },
  doctorCalls: {
    load: async (db, k, s) =>
      k.doctorProfileId
        ? (await db.telemedConsultation.findMany({ where: { doctorUserId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { patient: { select: { customerProfile: { select: { displayName: true } } } }, payment: { select: { status: true } } } }))
            .map((x) => ({ at: x.createdAt, id: x.id, row: { mode: x.mode, customer: x.patient.customerProfile?.displayName ?? null, amount: poisha(x.feePoisha), payment: x.payment?.status ?? null, scheduledAt: iso(x.scheduledStart), status: x.status } }))
        : [],
  },
  earnings: {
    private: true,
    load: async (db, k, s) =>
      k.doctorProfileId
        ? (await db.telemedDoctorEarning.findMany({ where: { doctorUserId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { payout: { select: { status: true, paidAt: true } } } }))
            .map((x) => ({ at: x.createdAt, id: x.id, row: { amount: poisha(x.amountPoisha), completedAt: iso(x.completedAt), paidAt: iso(x.payout?.paidAt), status: x.status } }))
        : [],
  },
  documents: {
    private: true,
    load: async (db, k, s) =>
      (await db.partnerDocument.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { role: x.role, type: x.type, title: x.title, note: clip(x.reviewNote), reviewedAt: iso(x.reviewedAt), status: x.reviewStatus } })),
  },

  // ---- support ----
  tickets: {
    load: async (db, k, s) =>
      (await db.supportTicket.findMany({ where: { requesterUserId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { title: clip(x.subject), category: x.category, priority: x.priority, closedAt: iso(x.closedAt), status: x.status } })),
  },
  complaints: {
    load: ofCustomer(async (db, customerId, s) =>
      (await db.complaint.findMany({ where: { customerId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, include: { doctor: { select: { displayName: true } }, aiTechnician: { select: { displayName: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { provider: x.doctor?.displayName ?? x.aiTechnician?.displayName ?? null, note: clip(x.resolutionNotes), status: x.status } }))),
  },
  violations: {
    load: async (db, k, s) =>
      (await db.contactViolation.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { kinds: x.kinds.join(', '), source: x.source, strike: x.strikeNo, note: clip(x.reviewNote), status: x.status } })),
  },
  /** Titles only: a message body may carry a code or a private detail. */
  notifications: {
    load: async (db, k, s) =>
      (await db.notification.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, select: { id: true, createdAt: true, title: true, type: true, readAt: true } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { title: clip(x.title), type: x.type, readAt: iso(x.readAt) } })),
  },

  // ---- security ----
  sessions: {
    private: true,
    load: async (db, k, s) =>
      (await db.userSession.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, select: { id: true, createdAt: true, channel: true, status: true, ipAddress: true, userAgent: true, lastSeenAt: true, expiresAt: true } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { channel: x.channel, ip: x.ipAddress, agent: clip(x.userAgent, 90), seenAt: iso(x.lastSeenAt), status: x.status === 'ACTIVE' && x.expiresAt <= new Date() ? 'EXPIRED' : x.status } })),
  },
  devices: {
    private: true,
    load: async (db, k, s) =>
      (await db.userDevice.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, select: { id: true, createdAt: true, platform: true, appVersion: true, lastActiveAt: true, revokedAt: true } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { platform: x.platform, version: x.appVersion, seenAt: iso(x.lastActiveAt), status: x.revokedAt ? 'REVOKED' : 'ACTIVE' } })),
  },
  logins: {
    private: true,
    load: async (db, k, s) =>
      (await db.authAuditEvent.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, select: { id: true, createdAt: true, action: true, channel: true, ipAddress: true, userAgent: true } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { action: x.action, channel: x.channel, ip: x.ipAddress, agent: clip(x.userAgent, 90) } })),
  },
  consents: {
    load: async (db, k, s) =>
      (await db.legalAcceptanceEvent.findMany({ where: { userId: k.userId, ...older('acceptedAt', s.cur) }, orderBy: newest('acceptedAt'), take: s.take, select: { id: true, acceptedAt: true, documentKey: true, version: true, appSurface: true } }))
        .map((x) => ({ at: x.acceptedAt, id: x.id, row: { title: x.documentKey, version: x.version, channel: x.appSurface } })),
  },

  // ---- other ----
  points: {
    load: async (db, k, s) =>
      (await db.pointLedger.findMany({ where: { userId: k.userId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { action: x.eventType, points: x.points } })),
  },
  aiUsage: {
    private: true,
    load: async (db, k, s) =>
      (await db.aiUsageUserDailyRollup.findMany({ where: { userId: k.userId, ...older('bucketDate', s.cur) }, orderBy: newest('bucketDate'), take: s.take }))
        .map((x) => ({ at: x.bucketDate, id: x.id, row: { feature: x.feature, model: x.model, requests: x.requestCount, tokens: Number(x.totalTokens), costUsd: num(x.costUsd) } })),
  },
  adminLog: { private: true, load: (db, k, s) => staffActions(db, k, s, {}) },
  /** The same log without "profile viewed" rows, which would bury everything else in the timeline. */
  staffActions: { private: true, load: (db, k, s) => staffActions(db, k, s, { action: { not: 'CUSTOMER_PROFILE_VIEWED' } }) },
} satisfies Record<string, Dataset>;

export type DatasetKey = keyof typeof DATASETS;
const isDataset = (v: string): v is DatasetKey => Object.hasOwn(DATASETS, v);
/** Cells holding another person's name; SUPPORT sees them masked. */
const PERSON_CELLS = ['customer'] as const;

export async function listRecords(actor: SupportActor, id: string, dataset: string, input: unknown, db: PrismaClient = getPrisma()): Result<RecordPage> {
  if (!isDataset(dataset)) return fail(404, 'NOT_FOUND', 'এই তালিকা নেই।');
  const def: Dataset = DATASETS[dataset];
  if (def.private && actor.role === 'SUPPORT') return fail(403, 'FORBIDDEN', 'এই তথ্য শুধু অ্যাডমিন দেখতে পারে।');
  const keys = await resolveAccount(id, db);
  if (!keys) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  return readDataset(def, db, keys, input, actor.role === 'SUPPORT' ? PERSON_CELLS : []);
}

// ---- activity timeline -------------------------------------------------------------------------------------------------

/** The sources of the timeline, by filter group. The order inside is also the tie-break for equal times. */
export const ACTIVITY_GROUPS = {
  farm: ['farms', 'flocks', 'animals', 'vaccinations', 'dewormings', 'rations'],
  service: ['serviceRequests', 'aiRequests', 'consultations', 'reviews', 'work', 'aiWork', 'doctorCalls'],
  money: ['shopOrders', 'shopReturns', 'pdOrders', 'walletTxns', 'topUps', 'payments'],
  support: ['tickets', 'complaints', 'violations'],
  security: ['logins', 'consents'],
  admin: ['staffActions'],
} as const satisfies Record<string, readonly DatasetKey[]>;
export type ActivityGroup = keyof typeof ACTIVITY_GROUPS;

export async function listActivity(actor: SupportActor, id: string, input: Record<string, string>, db: PrismaClient = getPrisma()): Result<TimelinePage> {
  const { group, ...rest } = input;
  if (group && !Object.hasOwn(ACTIVITY_GROUPS, group)) return fail(422, 'INVALID_INPUT', 'Invalid query');
  const keys = await resolveAccount(id, db);
  if (!keys) return fail(404, 'NOT_FOUND', 'ব্যবহারকারী পাওয়া যায়নি।');
  const wanted: DatasetKey[] = (group ? [group as ActivityGroup] : (Object.keys(ACTIVITY_GROUPS) as ActivityGroup[])).flatMap((g) => [...ACTIVITY_GROUPS[g]]);
  const support = actor.role === 'SUPPORT';
  const sources = Object.fromEntries(wanted.map((k): [string, Dataset] => [k, DATASETS[k]]).filter(([, d]) => !support || !d.private));
  return readTimeline(sources, db, keys, rest, support ? PERSON_CELLS : []);
}
