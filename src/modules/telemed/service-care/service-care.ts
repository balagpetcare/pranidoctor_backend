/**
 * Doctor-side care tools inside a consultation chat: prescription (draft -> submit -> versions),
 * question forms, finishing the service, and the chat window that follows.
 * Business rules only; HTTP is in service-care.routes.ts.
 */
import { randomBytes } from 'node:crypto';

import type { Prisma } from '../../../generated/prisma/index.js';
import { logError } from '../../../shared/logger/logger.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import type { ConsultationLookup } from '../calls/calls.routes.js';
import type { ChatService } from '../chat/chat-service.js';
import { resolveDisputeWindowHours } from '../config/telemed-settings.js';
import {
  MAX_DATA_BYTES,
  clampChatWindowHours,
  describePrescriptionIssues,
  jsonSize,
  prescriptionDraftSchema,
  prescriptionSubmitSchema,
  questionnaireInputSchema,
  resolveFollowUpDays,
  validateAnswers,
  type Question,
} from './prescription-data.js';
import { enrichPrescription, loadLookups, recordUnmatched, verifyTerms } from './prescription-terms.js';
import { matchCatalogSpecies, readAnimalCatalog } from './question-bank.js';
import { isWellFormedToken, newDoctorPublicId, newVerifyToken } from './prescription-verify.js';

export class CareError extends Error {
  constructor(public readonly code: string, message: string, public readonly details?: unknown) {
    super(message);
    this.name = 'CareError';
  }
}

export const CARE_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_PARTICIPANT: 403,
  NOT_DOCTOR: 403,
  NOT_PATIENT: 403,
  INVALID_BODY: 400,
  INVALID_STATE: 409,
  NO_DRAFT: 409,
  ALREADY_ANSWERED: 409,
  TOO_LARGE: 413,
};

type Ref = { id: string; status: string; patientUserId: string; doctorUserId: string };

/** Short RX serial like RX-261213-A1B2C3. Random suffix; the unique index guards the rare clash. */
export function newSerial(now: Date): string {
  const d = now.toISOString().slice(2, 10).replace(/-/g, '');
  return `RX-${d}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

export class ServiceCareService {
  constructor(
    private readonly consultations: ConsultationLookup,
    private readonly chat: ChatService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async ref(consultationId: string, userId: string): Promise<{ ref: Ref; role: 'DOCTOR' | 'PATIENT' }> {
    const ref = await this.consultations.get(consultationId);
    if (!ref) throw new CareError('NOT_FOUND', 'পরামর্শ পাওয়া যায়নি');
    if (userId === ref.doctorUserId) return { ref, role: 'DOCTOR' };
    if (userId === ref.patientUserId) return { ref, role: 'PATIENT' };
    throw new CareError('NOT_PARTICIPANT', 'এই পরামর্শের অংশগ্রহণকারী নন');
  }

  private async doctorRef(consultationId: string, userId: string): Promise<Ref> {
    const { ref, role } = await this.ref(consultationId, userId);
    if (role !== 'DOCTOR') throw new CareError('NOT_DOCTOR', 'শুধু ডাক্তার এটি করতে পারেন');
    return ref;
  }

  /**
   * Roles that may read any prescription, in addition to its own two participants. Kept to the two
   * administrative roles: support staff answer questions about an account, they do not read clinical
   * records.
   */
  private async isPrivilegedViewer(userId: string): Promise<boolean> {
    const user = await getPrisma().user.findUnique({ where: { id: userId }, select: { role: true } });
    return user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';
  }

  /**
   * The doctor's printable identifier (R10): a short Crockford-base32 code such as `PD-D-7K3M9Q`.
   *
   * The internal `User.id` is a cuid and must never appear on a sheet a stranger may read, so a
   * profile without one is given one here on first use. A collision is retried, and the unique index
   * is the final guard.
   */
  private async doctorPublicId(userId: string): Promise<string | null> {
    const prisma = getPrisma();
    const profile = await prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true, publicId: true } });
    if (!profile) return null;
    if (profile.publicId) return profile.publicId;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const updated = await prisma.doctorProfile.update({
          where: { id: profile.id },
          data: { publicId: newDoctorPublicId() },
          select: { publicId: true },
        });
        return updated.publicId;
      } catch (err) {
        if (!isUniqueViolation(err) || attempt === 2) throw err;
      }
    }
    return null;
  }

  /**
   * The token the printed QR carries. Issued when a prescription is submitted; a row that predates
   * R10 is given one the first time it is read, without racing another reader into overwriting it.
   */
  private async ensureVerifyToken(row: { id: string; status: string; verifyToken: string | null }): Promise<string | null> {
    if (row.verifyToken) return row.verifyToken;
    if (row.status === 'DRAFT') return null;
    const prisma = getPrisma();
    const token = newVerifyToken();
    const claimed = await prisma.telemedPrescription.updateMany({
      where: { id: row.id, verifyToken: null },
      data: { verifyToken: token },
    });
    if (claimed.count === 1) return token;
    const current = await prisma.telemedPrescription.findUnique({ where: { id: row.id }, select: { verifyToken: true } });
    return current?.verifyToken ?? null;
  }

  /**
   * After "সেবা সম্পন্ন" the doctor may still correct the prescription (for example change a medicine) while the
   * chat window is open. The correction is written as a new version; the old one stays stored as SUPERSEDED.
   */
  private async canRevise(consultationId: string, ref: Ref): Promise<boolean> {
    if (ref.status === 'IN_PROGRESS') return false;
    const prisma = getPrisma();
    const [conv, latest] = await Promise.all([
      prisma.telemedConversation.findUnique({ where: { serviceRequestId: consultationId }, select: { closesAt: true } }),
      prisma.telemedPrescription.count({ where: { consultationId, status: 'SUBMITTED' } }),
    ]);
    return latest > 0 && conv?.closesAt != null && conv.closesAt.getTime() > this.now().getTime();
  }

  /** Starts (or returns) the draft of a correction, pre-filled from the latest submitted version. */
  async reviseDraft(consultationId: string, userId: string) {
    const ref = await this.doctorRef(consultationId, userId);
    const existing = await this.getDraft(consultationId, userId);
    if (existing) return existing;
    if (!(await this.canRevise(consultationId, ref)) && ref.status !== 'IN_PROGRESS') throw new CareError('INVALID_STATE', 'এখন প্রেসক্রিপশন সংশোধন করা যাবে না');
    const prisma = getPrisma();
    const latest = await prisma.telemedPrescription.findFirst({ where: { consultationId, status: 'SUBMITTED' }, orderBy: { version: 'desc' } });
    if (!latest) throw new CareError('NO_DRAFT', 'সংশোধনের মতো প্রেসক্রিপশন নেই');
    const max = await prisma.telemedPrescription.aggregate({ where: { consultationId }, _max: { version: true } });
    await prisma.telemedPrescription
      .create({
        data: {
          consultationId,
          doctorUserId: userId,
          patientUserId: ref.patientUserId,
          status: 'DRAFT',
          version: (max._max.version ?? 0) + 1,
          data: latest.data as Prisma.InputJsonValue,
          followUpDays: latest.followUpDays,
          chatWindowHours: latest.chatWindowHours,
        },
      })
      .catch((err: unknown) => {
        if (!isUniqueViolation(err)) throw err; // a parallel call created it first: read it below
      });
    const draft = await this.getDraft(consultationId, userId);
    if (!draft) throw new CareError('INVALID_STATE', 'সংশোধনের খসড়া তৈরি করা যায়নি');
    return draft;
  }

  /** One call for the chat screen: role, status, chat window, draft and latest prescription. */
  async state(consultationId: string, userId: string) {
    const { ref, role } = await this.ref(consultationId, userId);
    const prisma = getPrisma();
    const conv = await prisma.telemedConversation.findUnique({ where: { serviceRequestId: consultationId }, select: { closesAt: true } });
    const closesAt = conv?.closesAt ?? null;
    const [latest, draft, tc] = await Promise.all([
      prisma.telemedPrescription.findFirst({
        where: { consultationId, status: 'SUBMITTED' },
        orderBy: { version: 'desc' },
        select: { id: true, serial: true, version: true, submittedAt: true, followUpAt: true },
      }),
      role === 'DOCTOR'
        ? prisma.telemedPrescription.findFirst({ where: { consultationId, doctorUserId: userId, status: 'DRAFT' }, select: { id: true, updatedAt: true } })
        : Promise.resolve(null),
      prisma.telemedConsultation.findUnique({ where: { id: consultationId }, select: { intakeProblem: true, intakeAnimalType: true } }),
    ]);
    const now = this.now();
    const closed = closesAt !== null && closesAt.getTime() <= now.getTime();
    return {
      role,
      consultationStatus: ref.status,
      closesAt: closesAt ? closesAt.toISOString() : null,
      closed,
      canComplete: role === 'DOCTOR' && ref.status === 'IN_PROGRESS',
      canRevise: role === 'DOCTOR' && closesAt !== null && !closed && latest !== null && ref.status !== 'IN_PROGRESS',
      hasDraft: draft !== null,
      draftUpdatedAt: draft ? draft.updatedAt.toISOString() : null,
      latestPrescription: latest
        ? { id: latest.id, serial: latest.serial, version: latest.version, submittedAt: latest.submittedAt?.toISOString() ?? null, followUpAt: latest.followUpAt?.toISOString() ?? null }
        : null,
      intake: tc ? { problem: tc.intakeProblem, animalType: tc.intakeAnimalType } : null,
    };
  }

  async getDraft(consultationId: string, userId: string) {
    await this.doctorRef(consultationId, userId);
    const row = await getPrisma().telemedPrescription.findFirst({
      where: { consultationId, doctorUserId: userId, status: 'DRAFT' },
      select: { id: true, data: true, followUpDays: true, chatWindowHours: true, updatedAt: true },
    });
    return row ? { id: row.id, data: row.data, followUpDays: row.followUpDays, chatWindowHours: row.chatWindowHours, updatedAt: row.updatedAt.toISOString() } : null;
  }

  /** Autosave. One draft per doctor per consultation; partial data is fine. */
  async saveDraft(consultationId: string, userId: string, body: { data: unknown; followUpDays?: unknown; chatWindowHours?: unknown }) {
    const ref = await this.doctorRef(consultationId, userId);
    if (ref.status !== 'IN_PROGRESS' && !(await this.canRevise(consultationId, ref))) throw new CareError('INVALID_STATE', 'এই পরামর্শে এখন প্রেসক্রিপশন লেখা যাবে না');
    if (jsonSize(body.data) > MAX_DATA_BYTES) throw new CareError('TOO_LARGE', 'প্রেসক্রিপশনের তথ্য খুব বড়');
    const parsed = prescriptionDraftSchema.safeParse(body.data);
    if (!parsed.success) {
      const described = describePrescriptionIssues(parsed.error);
      throw new CareError('INVALID_BODY', described.message, { ...parsed.error.flatten(), fields: described.fields });
    }
    let followUpDays: number | null = null;
    let chatWindowHours: number | null = null;
    try {
      followUpDays = resolveFollowUpDays(body.followUpDays);
      chatWindowHours = body.chatWindowHours == null ? null : clampChatWindowHours(body.chatWindowHours);
    } catch (e) {
      throw new CareError('INVALID_BODY', (e as Error).message);
    }
    const prisma = getPrisma();
    const existing = await prisma.telemedPrescription.findFirst({ where: { consultationId, doctorUserId: userId, status: 'DRAFT' }, select: { id: true } });
    const data = parsed.data as Prisma.InputJsonValue;
    if (existing) {
      const row = await prisma.telemedPrescription.update({ where: { id: existing.id }, data: { data, followUpDays, chatWindowHours }, select: { id: true, updatedAt: true } });
      return { id: row.id, updatedAt: row.updatedAt.toISOString() };
    }
    const last = await prisma.telemedPrescription.aggregate({ where: { consultationId }, _max: { version: true } });
    const row = await prisma.telemedPrescription.create({
      data: {
        consultationId,
        doctorUserId: userId,
        patientUserId: ref.patientUserId,
        status: 'DRAFT',
        version: (last._max.version ?? 0) + 1,
        data,
        followUpDays,
        chatWindowHours,
      },
      select: { id: true, updatedAt: true },
    }).catch(async (err: unknown) => {
      // Two autosaves raced to create the first draft: keep the one that won.
      if (!isUniqueViolation(err)) throw err;
      const won = await prisma.telemedPrescription.findFirst({ where: { consultationId, doctorUserId: userId, status: 'DRAFT' }, select: { id: true, updatedAt: true } });
      if (!won) throw err;
      return won;
    });
    return { id: row.id, updatedAt: row.updatedAt.toISOString() };
  }

  async discardDraft(consultationId: string, userId: string): Promise<void> {
    await this.doctorRef(consultationId, userId);
    await getPrisma().telemedPrescription.deleteMany({ where: { consultationId, doctorUserId: userId, status: 'DRAFT' } });
  }

  /**
   * Turns the draft into the submitted prescription, supersedes any older submitted version, opens the chat
   * window and (optionally) completes the service. Safe to repeat: a second call returns the same prescription.
   */
  async submit(consultationId: string, userId: string, body: { chatWindowHours?: unknown; followUpDays?: unknown; completeService?: unknown }) {
    const ref = await this.doctorRef(consultationId, userId);
    const prisma = getPrisma();
    const draft = await prisma.telemedPrescription.findFirst({ where: { consultationId, doctorUserId: userId, status: 'DRAFT' } });
    if (!draft) {
      const done = await prisma.telemedPrescription.findFirst({ where: { consultationId, doctorUserId: userId, status: 'SUBMITTED' }, orderBy: { version: 'desc' } });
      if (done) return this.submittedView(done);
      throw new CareError('NO_DRAFT', 'জমা দেওয়ার মতো খসড়া নেই');
    }
    const revising = ref.status !== 'IN_PROGRESS';
    if (revising && !(await this.canRevise(consultationId, ref))) throw new CareError('INVALID_STATE', 'এই পরামর্শ এখন সক্রিয় নয়');
    const checked = prescriptionSubmitSchema.safeParse(draft.data);
    if (!checked.success) {
      const described = describePrescriptionIssues(checked.error);
      throw new CareError('INVALID_BODY', described.message, { ...checked.error.flatten(), fields: described.fields });
    }
    const lookups = await loadLookups(checked.data);
    const enriched = enrichPrescription(checked.data, lookups.diseaseByName, lookups.medicineByName);
    const verified = await verifyTerms(enriched);
    if (!verified.ok) throw new CareError('INVALID_BODY', verified.message);
    if (jsonSize(enriched) <= MAX_DATA_BYTES) {
      await prisma.telemedPrescription.update({ where: { id: draft.id }, data: { data: enriched as object } });
    }
    let windowHours: number;
    let followUpDays: number | null;
    try {
      windowHours = clampChatWindowHours(body.chatWindowHours ?? draft.chatWindowHours ?? undefined);
      followUpDays = resolveFollowUpDays(body.followUpDays ?? draft.followUpDays ?? undefined);
    } catch (e) {
      throw new CareError('INVALID_BODY', (e as Error).message);
    }
    const complete = body.completeService !== false;
    const now = this.now();
    const followUpAt = followUpDays ? new Date(now.getTime() + followUpDays * 86_400_000) : null;

    let saved: Awaited<ReturnType<typeof prisma.telemedPrescription.update>> | null = null;
    for (let attempt = 0; attempt < 3 && !saved; attempt++) {
      try {
        saved = await prisma.$transaction(async (tx) => {
          const latest = await tx.telemedPrescription.aggregate({ where: { consultationId, status: { not: 'DRAFT' } }, _max: { version: true } });
          await tx.telemedPrescription.updateMany({ where: { consultationId, status: 'SUBMITTED' }, data: { status: 'SUPERSEDED' } });
          const claimed = await tx.telemedPrescription.updateMany({
            where: { id: draft.id, status: 'DRAFT' },
            data: {
              status: 'SUBMITTED',
              version: (latest._max.version ?? 0) + 1,
              serial: newSerial(now),
              verifyToken: newVerifyToken(),
              submittedAt: now,
              followUpDays,
              followUpAt,
              chatWindowHours: windowHours,
            },
          });
          if (claimed.count !== 1) throw new CareError('INVALID_STATE', 'খসড়া ইতিমধ্যে জমা হয়েছে');
          return tx.telemedPrescription.findUniqueOrThrow({ where: { id: draft.id } });
        });
      } catch (err) {
        if (!isUniqueViolation(err) || attempt === 2) throw err;
      }
    }
    if (!saved) throw new CareError('INVALID_STATE', 'জমা দেওয়া যায়নি, আবার চেষ্টা করুন');
    await recordUnmatched(verified.terms);

    if (complete && !revising) await this.completeInternal(consultationId, userId, windowHours);
    await this.chat.postSystemMessage({
      consultationId,
      senderUserId: userId,
      type: 'RX',
      clientMsgId: `rx_${saved.id}`,
      text: JSON.stringify({ prescriptionId: saved.id, serial: saved.serial, version: saved.version }),
    });
    return this.submittedView(saved);
  }

  private submittedView(p: { id: string; serial: string | null; version: number; submittedAt: Date | null; followUpAt: Date | null; chatWindowHours: number | null }) {
    return {
      id: p.id,
      serial: p.serial,
      version: p.version,
      submittedAt: p.submittedAt?.toISOString() ?? null,
      followUpAt: p.followUpAt?.toISOString() ?? null,
      chatWindowHours: p.chatWindowHours,
    };
  }

  /**
   * Finishes the service without a prescription (the doctor confirms). Needs a submitted prescription otherwise.
   */
  async complete(consultationId: string, userId: string, body: { chatWindowHours?: unknown; withoutPrescription?: unknown }) {
    const ref = await this.doctorRef(consultationId, userId);
    if (ref.status !== 'IN_PROGRESS') throw new CareError('INVALID_STATE', 'এই পরামর্শ ইতিমধ্যে শেষ বা সক্রিয় নয়');
    const has = await getPrisma().telemedPrescription.count({ where: { consultationId, status: 'SUBMITTED' } });
    if (has === 0 && body.withoutPrescription !== true) {
      throw new CareError('INVALID_STATE', 'প্রেসক্রিপশন ছাড়া শেষ করতে নিশ্চিত করুন');
    }
    let hours: number;
    try {
      hours = clampChatWindowHours(body.chatWindowHours);
    } catch (e) {
      throw new CareError('INVALID_BODY', (e as Error).message);
    }
    await this.completeInternal(consultationId, userId, hours);
    return this.state(consultationId, userId);
  }

  /** Opens the post-service chat window and, for a telemedicine consultation, moves it to COMPLETED (guarded). */
  private async completeInternal(consultationId: string, doctorUserId: string, windowHours: number): Promise<void> {
    const prisma = getPrisma();
    const now = this.now();
    const closesAt = new Date(now.getTime() + windowHours * 3_600_000);
    // Make sure the conversation exists, then set when it becomes read-only.
    await this.chat.conversationFor(consultationId, doctorUserId);
    await prisma.telemedConversation.updateMany({ where: { serviceRequestId: consultationId, closesAt: null }, data: { closesAt } });
    const setting = await prisma.setting.findUnique({ where: { key: 'telemed.disputeWindowHours' } });
    let disputeHours = 72;
    try {
      disputeHours = resolveDisputeWindowHours(setting?.valueJson);
    } catch {
      // Out-of-range stored value: fall back to the default.
    }
    await prisma.$transaction(async tx => {
      const moved = await tx.telemedConsultation.updateMany({
        where: { id: consultationId, doctorUserId, status: 'IN_PROGRESS' },
        data: { status: 'COMPLETED', completedAt: now, disputeWindowEndsAt: new Date(now.getTime() + disputeHours * 3_600_000) },
      });
      if (moved.count === 1) {
        await tx.providerPresence.updateMany({
          where: { kind: 'DOCTOR', activeEmergencyRequestId: `telemed:${consultationId}` },
          data: { activeEmergencyRequestId: null },
        });
        await tx.telemedConsultationEvent.create({
          data: { consultationId, fromStatus: 'IN_PROGRESS', toStatus: 'COMPLETED', actorUserId: doctorUserId, reason: 'service completed by doctor' },
        });
      }
    });
  }

  async listForConsultation(consultationId: string, userId: string) {
    await this.ref(consultationId, userId);
    const rows = await getPrisma().telemedPrescription.findMany({
      where: { consultationId, status: { in: ['SUBMITTED', 'SUPERSEDED'] } },
      orderBy: { version: 'desc' },
      take: 20,
      select: { id: true, serial: true, version: true, status: true, submittedAt: true },
    });
    return rows.map((r) => ({ id: r.id, serial: r.serial, version: r.version, status: r.status, submittedAt: r.submittedAt?.toISOString() ?? null }));
  }

  /** The patient's own prescriptions across all consultations, newest first, paged by submittedAt. */
  async listMine(userId: string, cursor: string | null, limit: number) {
    const take = Math.min(Math.max(limit, 1), 50);
    const before = cursor ? new Date(cursor) : null;
    const rows = await getPrisma().telemedPrescription.findMany({
      where: { patientUserId: userId, status: 'SUBMITTED', ...(before && !Number.isNaN(before.getTime()) ? { submittedAt: { lt: before } } : {}) },
      orderBy: { submittedAt: 'desc' },
      take: take + 1,
      select: { id: true, serial: true, version: true, submittedAt: true, followUpAt: true, doctorUserId: true, data: true },
    });
    const page = rows.slice(0, take);
    return {
      items: page.map((r) => {
        const d = (r.data ?? {}) as { patient?: { animalName?: string; species?: string }; diagnosis?: { confirmed?: string[]; tentative?: string[] } };
        return {
          id: r.id,
          serial: r.serial,
          version: r.version,
          submittedAt: r.submittedAt?.toISOString() ?? null,
          followUpAt: r.followUpAt?.toISOString() ?? null,
          doctorUserId: r.doctorUserId,
          animalName: d.patient?.animalName ?? null,
          species: d.patient?.species ?? null,
          diagnosis: (d.diagnosis?.confirmed?.[0] ?? d.diagnosis?.tentative?.[0]) ?? null,
        };
      }),
      nextCursor: rows.length > take ? (page[page.length - 1]!.submittedAt?.toISOString() ?? null) : null,
    };
  }

  /** Full prescription for either participant, or an administrator. Drafts are visible to the doctor only. */
  async get(id: string, userId: string) {
    const prisma = getPrisma();
    const row = await prisma.telemedPrescription.findUnique({ where: { id } });
    if (!row) throw new CareError('NOT_FOUND', 'প্রেসক্রিপশন পাওয়া যায়নি');
    const participant = userId === row.doctorUserId || userId === row.patientUserId;
    if (!participant && !(await this.isPrivilegedViewer(userId))) throw new CareError('NOT_PARTICIPANT', 'অনুমতি নেই');
    if (row.status === 'DRAFT' && userId !== row.doctorUserId) throw new CareError('NOT_FOUND', 'প্রেসক্রিপশন পাওয়া যায়নি');
    const [doctor, verifyToken] = await Promise.all([
      prisma.doctorProfile.findUnique({
        where: { userId: row.doctorUserId },
        select: { displayName: true, degree: true, specialization: true, licenseNumber: true, publicId: true },
      }),
      this.ensureVerifyToken(row),
    ]);
    return {
      id: row.id,
      consultationId: row.consultationId,
      serial: row.serial,
      version: row.version,
      status: row.status,
      data: row.data,
      followUpDays: row.followUpDays,
      followUpAt: row.followUpAt?.toISOString() ?? null,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      doctorName: doctor?.displayName ?? null,
      /** Printed on the prescription sheet (R6): credentials the doctor already has on their profile. */
      doctorDegree: doctor?.degree ?? null,
      doctorSpecialization: doctor?.specialization ?? null,
      doctorLicense: doctor?.licenseNumber ?? null,
      /** The printed doctor ID (R10). Never the internal user id. */
      doctorPublicId: doctor?.publicId ?? (await this.doctorPublicId(row.doctorUserId)),
      /** Payload input for the QR code; the app prepends the format prefix (R10). */
      verifyToken,
    };
  }

  /**
   * Looks a prescription up from the QR token or the printed serial (R10).
   *
   * What comes back is deliberately thin: whether the sheet is genuine, when it was issued, who issued
   * it, its version and whether a newer version exists. No patient, animal, medicine or diagnosis ever
   * leaves this method. The row id is returned only to a caller who may already open the full record —
   * the patient, the issuing doctor, or an administrator — so the app can offer "open" without ever
   * being the thing that decides access.
   */
  async verify(requesterUserId: string, input: { token?: unknown; serial?: unknown }) {
    const prisma = getPrisma();
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    const serial = typeof input.serial === 'string' ? input.serial.trim().toUpperCase() : '';
    if (!token && !serial) throw new CareError('INVALID_BODY', 'কিউআর কোড বা প্রেসক্রিপশন নম্বর দিন');
    if (token && !isWellFormedToken(token)) {
      // A malformed token is not a database lookup: answer "not valid" instead of walking an index.
      return { valid: false as const, reason: 'MALFORMED' as const };
    }
    const row = token
      ? await prisma.telemedPrescription.findUnique({ where: { verifyToken: token } })
      : await prisma.telemedPrescription.findUnique({ where: { serial } });
    if (!row || row.status === 'DRAFT') return { valid: false as const, reason: 'NOT_FOUND' as const };

    const [doctor, newer] = await Promise.all([
      prisma.doctorProfile.findUnique({
        where: { userId: row.doctorUserId },
        select: { displayName: true, publicId: true },
      }),
      prisma.telemedPrescription.findFirst({
        where: { consultationId: row.consultationId, status: 'SUBMITTED', version: { gt: row.version } },
        select: { version: true },
      }),
    ]);
    const mayOpen = row.patientUserId === requesterUserId || row.doctorUserId === requesterUserId || (await this.isPrivilegedViewer(requesterUserId));
    return {
      valid: true as const,
      serial: row.serial,
      version: row.version,
      status: row.status,
      superseded: row.status === 'SUPERSEDED',
      submittedAt: row.submittedAt?.toISOString() ?? null,
      doctorName: doctor?.displayName ?? null,
      doctorPublicId: doctor?.publicId ?? (await this.doctorPublicId(row.doctorUserId)),
      newerVersionExists: newer != null,
      newerVersion: newer?.version ?? null,
      canOpenFull: mayOpen,
      prescriptionId: mayOpen ? row.id : null,
    };
  }

  /** Earlier prescriptions from this doctor for this patient, to help the doctor on the patient screen. */
  async patientSummary(consultationId: string, userId: string) {
    const ref = await this.doctorRef(consultationId, userId);
    const prisma = getPrisma();
    const [customer, previous, tc, forms] = await Promise.all([
      prisma.customerProfile.findUnique({ where: { userId: ref.patientUserId }, select: { displayName: true } }),
      prisma.telemedPrescription.findMany({
        where: { patientUserId: ref.patientUserId, doctorUserId: userId, status: 'SUBMITTED', consultationId: { not: consultationId } },
        orderBy: { submittedAt: 'desc' },
        take: 10,
        select: { id: true, serial: true, submittedAt: true, data: true },
      }),
      prisma.telemedConsultation.findUnique({ where: { id: consultationId }, select: { intakeProblem: true, intakeAnimalType: true, intakeAnimalId: true } }),
      prisma.telemedQuestionnaire.findMany({
        where: { consultationId, status: 'ANSWERED' },
        orderBy: { answeredAt: 'asc' },
        take: 10,
        select: { title: true, questions: true, answers: true, answeredAt: true },
      }),
    ]);
    // Only return the animal attached to this consultation and owned by its patient.
    const animal = tc?.intakeAnimalId && ['IN_PROGRESS', 'COMPLETED', 'SETTLEMENT_ELIGIBLE', 'SETTLED'].includes(ref.status) ? await prisma.animal.findFirst({
      where: { id: tc.intakeAnimalId, owner: { userId: ref.patientUserId }, deletedAt: null },
      select: {
        name: true, sex: true, dateOfBirth: true, breedNote: true, tagNumber: true,
        species: { select: { code: true, labelBn: true, labelEn: true } },
        breed: { select: { code: true, labelBn: true, labelEn: true } },
        weightRecords: { orderBy: { recordedAt: 'desc' }, take: 1, select: { weightKg: true, recordedAt: true } },
        vaccineRecords: { where: { status: 'COMPLETED', administeredDate: { not: null } },
          orderBy: { administeredDate: 'desc' }, take: 1, select: { vaccineName: true, administeredDate: true } },
      },
    }) : null;
    // Answers to questions that carry a stable key (animal_name, weight_kg ...); newer forms win.
    const answers: Record<string, string | number | string[]> = {};
    for (const f of forms) {
      const given = (f.answers ?? {}) as Record<string, unknown>;
      for (const q of (Array.isArray(f.questions) ? f.questions : []) as Array<{ id?: string; key?: string }>) {
        const v = q.id ? given[q.id] : undefined;
        if (q.key && (typeof v === 'string' || typeof v === 'number' || Array.isArray(v))) answers[q.key] = v as string | number | string[];
      }
    }
    // Every answered form as readable question / answer rows, shown to the doctor while writing the prescription.
    const forms2 = forms.map((f) => {
      const given = (f.answers ?? {}) as Record<string, unknown>;
      const items = ((Array.isArray(f.questions) ? f.questions : []) as Array<{ id?: string; text?: string }>)
        .map((q) => {
          const v = q.id ? given[q.id] : undefined;
          const a = Array.isArray(v) ? v.join(', ') : v === undefined || v === null ? '' : String(v);
          return { q: q.text ?? '', a };
        })
        .filter((x) => x.q && x.a);
      return { title: f.title, answeredAt: f.answeredAt?.toISOString() ?? null, items };
    });
    return {
      answers,
      forms: forms2,
      patientUserId: ref.patientUserId,
      ownerName: customer?.displayName ?? null,
      animal: animal ? {
        name: animal.name, sex: animal.sex, dateOfBirth: animal.dateOfBirth?.toISOString() ?? null,
        species: animal.species, breed: animal.breed, breedNote: animal.breedNote, tagNumber: animal.tagNumber,
        weightKg: animal.weightRecords[0]?.weightKg.toString() ?? null,
        lastVaccination: animal.vaccineRecords[0] ? {
          name: animal.vaccineRecords[0].vaccineName,
          date: animal.vaccineRecords[0].administeredDate?.toISOString() ?? null,
        } : null,
      } : null,
      intake: tc ? { problem: tc.intakeProblem, animalType: tc.intakeAnimalType } : null,
      previous: previous.map((r) => {
        const d = (r.data ?? {}) as { patient?: { animalName?: string }; diagnosis?: { confirmed?: string[]; tentative?: string[] } };
        return { id: r.id, serial: r.serial, submittedAt: r.submittedAt?.toISOString() ?? null, animalName: d.patient?.animalName ?? null, diagnosis: d.diagnosis?.confirmed?.[0] ?? d.diagnosis?.tentative?.[0] ?? null };
      }),
    };
  }

  // ---- question forms ----

  async sendQuestionnaire(consultationId: string, userId: string, body: unknown) {
    const ref = await this.doctorRef(consultationId, userId);
    if (ref.status !== 'IN_PROGRESS') throw new CareError('INVALID_STATE', 'এই পরামর্শ এখন সক্রিয় নয়');
    const parsed = questionnaireInputSchema.safeParse(body);
    if (!parsed.success) throw new CareError('INVALID_BODY', 'প্রশ্নপত্র সঠিক নয়', parsed.error.flatten());
    const ids = new Set(parsed.data.questions.map((q) => q.id));
    if (ids.size !== parsed.data.questions.length) throw new CareError('INVALID_BODY', 'প্রশ্নের আইডি আলাদা হতে হবে');
    const conv = await this.chat.conversationFor(consultationId, userId);
    const row = await getPrisma().telemedQuestionnaire.create({
      data: {
        consultationId,
        conversationId: conv.id,
        doctorUserId: userId,
        patientUserId: ref.patientUserId,
        title: parsed.data.title,
        questions: parsed.data.questions as Prisma.InputJsonValue,
      },
      select: { id: true, title: true },
    });
    await this.chat.postSystemMessage({
      consultationId,
      senderUserId: userId,
      type: 'FORM',
      clientMsgId: `form_${row.id}`,
      text: JSON.stringify({ questionnaireId: row.id, title: row.title, count: parsed.data.questions.length,
        ...(parsed.data.note ? { note: parsed.data.note } : {}) }),
    });
    return { id: row.id };
  }

  /**
   * Doctor corrects the species the patient (or an earlier guess) picked, before or while sending
   * question forms. The consultation keeps every change in an append-only log; nothing is deleted.
   * Already-sent questionnaires keep their own copy of the questions and are not touched.
   */
  async changeSpecies(consultationId: string, userId: string, body: unknown) {
    await this.doctorRef(consultationId, userId);
    const input = body as { species?: unknown };
    const raw = typeof input.species === 'string' ? input.species.trim() : '';
    const catalog = await readAnimalCatalog();
    // Case-insensitive: the apps send lower-case codes, the catalog stores them upper case.
    const match = matchCatalogSpecies(catalog.species, raw);
    if (!match) throw new CareError('INVALID_BODY', 'এই প্রজাতি পাওয়া যায়নি');
    const species = match.code;
    const prisma = getPrisma();
    const current = await prisma.telemedConsultation.findUnique({ where: { id: consultationId }, select: { intakeSpeciesCode: true, speciesChangeLog: true } });
    if (!current) throw new CareError('NOT_FOUND', 'পরামর্শ পাওয়া যায়নি');
    const fromCode = current.intakeSpeciesCode;
    if (fromCode === species) return { species, group: match.group };
    const log = Array.isArray(current.speciesChangeLog) ? current.speciesChangeLog : [];
    const entry = { at: this.now().toISOString(), fromCode, toCode: species, byUserId: userId };
    await prisma.telemedConsultation.update({
      where: { id: consultationId },
      data: { intakeSpeciesCode: species, speciesChangeLog: [...log, entry] as Prisma.InputJsonValue },
    });
    try {
      await this.chat.postSystemMessage({
        consultationId,
        senderUserId: userId,
        type: 'TEXT',
        clientMsgId: `species_${entry.at}`,
        text: `ডাক্তার প্রাণীর প্রজাতি ঠিক করেছেন: ${match.label}। নতুন প্রশ্ন এই অনুযায়ী আসবে।`,
      });
    } catch (err) {
      logError('Could not post the species-change notice', err);
    }
    return { species, group: match.group };
  }

  async getQuestionnaire(id: string, userId: string) {
    const row = await getPrisma().telemedQuestionnaire.findUnique({ where: { id } });
    if (!row) throw new CareError('NOT_FOUND', 'প্রশ্নপত্র পাওয়া যায়নি');
    if (userId !== row.doctorUserId && userId !== row.patientUserId) throw new CareError('NOT_PARTICIPANT', 'অনুমতি নেই');
    return {
      id: row.id,
      title: row.title,
      questions: row.questions,
      answers: row.answers,
      status: row.status,
      answeredAt: row.answeredAt?.toISOString() ?? null,
      role: userId === row.doctorUserId ? 'DOCTOR' : 'PATIENT',
    };
  }

  async answerQuestionnaire(id: string, userId: string, rawAnswers: unknown) {
    const prisma = getPrisma();
    const row = await prisma.telemedQuestionnaire.findUnique({ where: { id } });
    if (!row) throw new CareError('NOT_FOUND', 'প্রশ্নপত্র পাওয়া যায়নি');
    if (userId !== row.patientUserId) throw new CareError('NOT_PATIENT', 'শুধু রোগীর পক্ষ উত্তর দিতে পারেন');
    if (row.status === 'ANSWERED') throw new CareError('ALREADY_ANSWERED', 'ইতিমধ্যে উত্তর দেওয়া হয়েছে');
    const checked = validateAnswers(row.questions as Question[], rawAnswers);
    if (!checked.ok) throw new CareError('INVALID_BODY', checked.message);
    const done = await prisma.telemedQuestionnaire.updateMany({
      where: { id, status: 'SENT' },
      data: { answers: checked.answers as Prisma.InputJsonValue, status: 'ANSWERED', answeredAt: this.now() },
    });
    if (done.count !== 1) throw new CareError('ALREADY_ANSWERED', 'ইতিমধ্যে উত্তর দেওয়া হয়েছে');
    // Tell the doctor in the chat (and by phone alert) that the answers are in, with the time.
    try {
      await this.chat.postSystemMessage({
        consultationId: row.consultationId,
        senderUserId: userId,
        type: 'FORM',
        clientMsgId: `formans_${id}`,
        text: JSON.stringify({ kind: 'ANSWER', questionnaireId: id, title: row.title, count: Array.isArray(row.questions) ? row.questions.length : 0, answeredAt: this.now().toISOString() }),
      });
    } catch (err) {
      logError('Could not post the answered-form notice', err);
    }
    return { ok: true };
  }
}
