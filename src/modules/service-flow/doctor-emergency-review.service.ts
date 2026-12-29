import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { approvedDoctorScopes } from './doctor-offering-permission.js';
import { DEFAULT_EMERGENCY_MINIMUM, EMERGENCY_SCOPES, emergencyCoverage, emergencyScopeCount,
  emergencyScopeOptions, validEmergencyScopes } from './doctor-emergency-review.rules.js';
import { notifyDoctorDecision, notifyDoctorSubmission, recordDoctorReview } from '../partner-auth/doctor-review-notifications.js';

const POLICY_KEY = 'doctor_emergency_minimum_scopes';
type Db = Pick<Prisma.TransactionClient, 'setting' | 'doctorEmergencyReview' | 'doctorTrack'>;
export class EmergencyReviewError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function emergencyMinimum(db: Db = getPrisma()): Promise<number> {
  const row = await db.setting.findUnique({ where: { key: POLICY_KEY }, select: { valueJson: true } });
  const value = row?.valueJson;
  const n = value && typeof value === 'object' && !Array.isArray(value) ? value.minimum : null;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= EMERGENCY_SCOPES.length
    ? n : DEFAULT_EMERGENCY_MINIMUM;
}

export async function emergencyReviewView(doctorId: string) {
  const db = getPrisma();
  const [practiceScopes, review, minimum] = await Promise.all([
    approvedDoctorScopes(doctorId), db.doctorEmergencyReview.findUnique({ where: { doctorProfileId: doctorId } }),
    emergencyMinimum(),
  ]);
  return { review, minimum, options: emergencyScopeOptions, practiceScopes: validEmergencyScopes(practiceScopes),
    coverage: emergencyCoverage(practiceScopes, review, minimum) };
}

export async function submitEmergencyReview(doctorId: string, requested: string[], note: string) {
  return getPrisma().$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "DoctorProfile" WHERE "id" = ${doctorId} FOR UPDATE`;
    const [doctor, practice, minimum, old] = await Promise.all([
      tx.doctorProfile.findUnique({ where: { id: doctorId }, select: { providerStatus: true } }),
      approvedDoctorScopes(doctorId, tx), emergencyMinimum(tx),
      tx.doctorEmergencyReview.findUnique({ where: { doctorProfileId: doctorId } }),
    ]);
    const scopes = validEmergencyScopes(requested);
    if (!doctor || doctor.providerStatus !== 'ACTIVE') throw new EmergencyReviewError(409, 'ডাক্তারের মূল অনুমোদন সক্রিয় নেই।');
    if (old?.status === 'APPROVED' || old?.status === 'PENDING') throw new EmergencyReviewError(409, 'আবেদন ইতিমধ্যে আছে।');
    if (scopes.length !== requested.length || scopes.some(s => !practice.includes(s)) || emergencyScopeCount(scopes) < minimum)
      throw new EmergencyReviewError(422, 'অনুমোদিত ক্ষেত্র থেকে প্রয়োজনীয় সংখ্যক ক্ষেত্র বাছুন।');
    if (note.trim().length < 20 || note.length > 2000) throw new EmergencyReviewError(422, 'অভিজ্ঞতার বিবরণ ২০ থেকে ২০০০ অক্ষরে লিখুন।');
    const data = { requestedScopes: scopes, approvedScopes: [], status: 'PENDING', applicationNote: note.trim(),
      reviewNote: null, reviewedBy: null, reviewedAt: null, submittedAt: new Date() };
    const review = await tx.doctorEmergencyReview.upsert({ where: { doctorProfileId: doctorId },
      create: { doctorProfileId: doctorId, ...data }, update: data });
    await notifyDoctorSubmission(tx, 'qualification', doctorId, { doctorProfileId: doctorId, reviewArea: 'emergency' });
    return review;
  });
}

export async function decideEmergencyReview(doctorId: string, actorId: string,
  action: 'APPROVE' | 'CHANGES_REQUESTED' | 'REJECT', approved: string[], note: string) {
  return getPrisma().$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "DoctorProfile" WHERE "id" = ${doctorId} FOR UPDATE`;
    const [doctor, review, practice, minimum] = await Promise.all([
      tx.doctorProfile.findUnique({ where: { id: doctorId }, select: { providerStatus: true, userId: true } }),
      tx.doctorEmergencyReview.findUnique({ where: { doctorProfileId: doctorId } }),
      approvedDoctorScopes(doctorId, tx), emergencyMinimum(tx),
    ]);
    if (!doctor || !review) throw new EmergencyReviewError(404, 'আবেদন পাওয়া যায়নি।');
    if (note.trim().length < 8 || note.length > 2000) throw new EmergencyReviewError(422, 'সিদ্ধান্তের কারণ লিখুন।');
    const scopes = validEmergencyScopes(approved);
    if (action === 'APPROVE' && (doctor.providerStatus !== 'ACTIVE' || scopes.length !== approved.length ||
      emergencyScopeCount(scopes) < minimum || scopes.some(s => !review.requestedScopes.includes(s) || !practice.includes(s))))
      throw new EmergencyReviewError(422, 'আবেদন ও অনুমোদিত প্র্যাকটিসের মধ্যে পর্যাপ্ত ক্ষেত্র বাছুন।');
    await recordDoctorReview(tx, actorId, 'qualification', `emergency:${doctorId}`, action);
    await notifyDoctorDecision(tx, doctor.userId, 'qualification',
      action === 'APPROVE' ? 'approve' : action === 'CHANGES_REQUESTED' ? 'request_changes' : 'reject', note);
    return tx.doctorEmergencyReview.update({ where: { doctorProfileId: doctorId }, data: {
      status: action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : 'CHANGES_REQUESTED',
      approvedScopes: action === 'APPROVE' ? scopes : [], reviewNote: note.trim(), reviewedBy: actorId, reviewedAt: new Date(),
    } });
  });
}

export async function saveEmergencyMinimum(minimum: number, actorId: string) {
  if (!Number.isInteger(minimum) || minimum < 1 || minimum > EMERGENCY_SCOPES.length)
    throw new EmergencyReviewError(422, 'ন্যূনতম ক্ষেত্রের সংখ্যা সঠিক নয়।');
  await getPrisma().$transaction(async tx => {
    await recordDoctorReview(tx, actorId, 'qualification', 'emergency_policy', `minimum:${minimum}`);
    const valueJson = { minimum, updatedBy: actorId, updatedAt: new Date().toISOString() };
    await tx.setting.upsert({ where: { key: POLICY_KEY }, create: { key: POLICY_KEY, valueJson }, update: { valueJson } });
  });
}

export async function checkDoctorEmergency(doctorId: string, species?: string) {
  const [practice, review, minimum] = await Promise.all([
    approvedDoctorScopes(doctorId), getPrisma().doctorEmergencyReview.findUnique({ where: { doctorProfileId: doctorId } }),
    emergencyMinimum(),
  ]);
  return emergencyCoverage(practice, review, minimum, species);
}
