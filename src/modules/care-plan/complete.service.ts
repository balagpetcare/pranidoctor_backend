/**
 * "হয়েছে" on a care task — the owner says a task was done today.
 *
 * Only deworming is completed this way. A vaccination needs the product / pregnancy checks of its own record
 * form, so vaccine tasks keep opening that form. Everything goes through the engine's own record function, so
 * history, the plan and the reminders stay in step; nothing here edits clinical data directly.
 *
 * Safe by default: a sick or off-feed animal (owner's own check-in) cannot be marked as dewormed from here.
 *
 * Proof (owner decision 2026-11-15): a dose is completed only with a photo of the medicine given (UploadedFile of purpose
 * DEWORM_DOSE_PROOF, uploaded by the same user) and the medicine named — a catalog product (re-checked against the animal)
 * or a typed name for a medicine that is not in the list.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { createPrismaWeightStore, requireCurrentWeight } from '../animal-weight/index.js';
import { dewormDedupeKey } from '../deworming/history.service.js';
import { generatePlan, recordEventAndSync } from '../deworming/plan.service.js';
import { assertProductUsable, type AnimalRepro } from '../deworming/product.service.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { todayKey } from '../vaccination/flock-age.rules.js';

import { DEFAULT_CHECKIN_POLICY, healthSignalFrom } from './checkin.rules.js';

export interface CompleteTaskView {
  taskId: string;
  completed: true;
}

export interface DoseProofInput {
  /** UploadedFile id (purpose DEWORM_DOSE_PROOF). */
  proofUploadId: string;
  /** A product from the suggestion list. */
  productId?: string | null;
  /** A medicine that is not in the list. One of productId / typedName is required. */
  typedName?: string | null;
  /** Ignored: the dose is recorded against the animal's confirmed weight from the weight system. */
  weightKg?: number | null;
}

const reproOf = (v: unknown, allowed: readonly string[]): string => (typeof v === 'string' && allowed.includes(v) ? v : 'UNKNOWN');

export async function completeCareTask(customerId: string, userId: string, animalId: string, taskId: string, proof: DoseProofInput | null, now: Date = new Date()): Promise<FlowResult<CompleteTaskView>> {
  const [kind, itemId, extra] = taskId.split(':');
  if (kind !== 'DEWORM' || !itemId || extra !== undefined) return fail(400, 'TASK_NOT_COMPLETABLE', 'এই কাজ এখান থেকে সম্পন্ন করা যায় না।');

  const prisma = getPrisma();
  const today = todayKey(now);
  const item = await prisma.dewormPlanItem.findFirst({
    where: { id: itemId, plan: { customerId, subjectKind: 'ANIMAL', subjectId: animalId } },
    select: { id: true, status: true, targetId: true, target: { select: { code: true } }, plan: { select: { status: true, createdByUserId: true, vetNoteBn: true, snapshotJson: true } } },
  });
  if (!item) return fail(404, 'TASK_NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
  if (item.status !== 'PLANNED') return ok({ taskId, completed: true }); // already done: a second tap is harmless

  // Proof + medicine first: nothing is recorded without them.
  if (!proof || !proof.proofUploadId) return fail(422, 'PROOF_REQUIRED', 'খাওয়ানোর প্রমাণ হিসেবে ওষুধের ছবি তুলুন।');
  const photo = await prisma.uploadedFile.findFirst({ where: { id: proof.proofUploadId, ownerUserId: userId, fileCategory: 'DEWORM_DOSE_PROOF', status: 'ACTIVE' }, select: { id: true } });
  if (!photo) return fail(422, 'PROOF_INVALID', 'ছবিটি পাওয়া যায়নি। আবার ছবি তুলুন।');
  const typedName = proof.typedName?.trim() ? proof.typedName.trim().slice(0, 80) : null;
  if (!proof.productId && (!typedName || typedName.length < 2)) return fail(422, 'PRODUCT_REQUIRED', 'কোন ওষুধ খাওয়ালেন তা বাছুন বা নাম লিখুন।');
  const snap = (item.plan.snapshotJson ?? {}) as { subject?: { groupCode?: string | null; reproductiveState?: string; lactationState?: string }; weight?: { kg?: number } | null };
  if (proof.productId) {
    const animal = {
      reproductiveState: reproOf(snap.subject?.reproductiveState, ['PREGNANT', 'NOT_PREGNANT', 'NOT_APPLICABLE']),
      lactationState: reproOf(snap.subject?.lactationState, ['LACTATING', 'NOT_LACTATING', 'NOT_APPLICABLE']),
    } as AnimalRepro;
    const usable = await assertProductUsable(proof.productId, item.target.code, snap.subject?.groupCode ?? null, animal, now);
    if (!usable.ok) return usable;
  }
  // The dose is recorded against the animal's confirmed weight only (never a typed or plan-time number).
  const gate = await requireCurrentWeight(createPrismaWeightStore(), animalId, 'DEWORM', now);
  if (!gate.ok) return fail(409, gate.code, gate.messageBn);
  const weightKg = gate.kg;

  const latest = await prisma.animalDailyCheckin.findFirst({ where: { animalId }, orderBy: { dayKey: 'desc' }, select: { dayKey: true, status: true } });
  const signal = healthSignalFrom(latest, today, DEFAULT_CHECKIN_POLICY);
  if (signal === 'SICK' || signal === 'WATCH') {
    return fail(409, 'ANIMAL_UNWELL', 'গরুর অবস্থা ভালো না থাকায় এখন কৃমিনাশকের রেকর্ড করা যাবে না। ভালো আছে জানালে বা ডাক্তারের পরামর্শ নিয়ে তারপর করুন।');
  }

  const rec = await recordEventAndSync(
    customerId,
    'ANIMAL',
    animalId,
    { targetCode: item.target.code, administeredOnKey: today, datePrecision: 'EXACT', productId: proof.productId ?? null, ownerTypedName: proof.productId ? null : typedName, weightKg },
    { userId, role: 'OWNER' },
    now,
  );
  let eventId: string | null = null;
  if (rec.ok) {
    eventId = rec.data.id;
  } else if (rec.code === 'DUPLICATE_EVENT') {
    // Already recorded today (another tap, or the history page): use that record.
    const existing = await prisma.dewormEvent.findUnique({ where: { dedupeKey: dewormDedupeKey('ANIMAL', animalId, item.targetId, today) }, select: { id: true } });
    eventId = existing?.id ?? null;
  } else {
    return rec;
  }

  if (eventId) await prisma.dewormEvent.update({ where: { id: eventId }, data: { proofUploadIds: [photo.id] } });

  // A vet-authorized plan is completed by the engine's own sync. The system draft is not, so close its item here
  // and rebuild the draft so the next dose appears.
  if (item.plan.status === 'DRAFT') {
    await prisma.dewormPlanItem.update({ where: { id: item.id }, data: { status: 'COMPLETED', completedEventId: eventId } });
    if (item.plan.createdByUserId === null && item.plan.vetNoteBn === null) await generatePlan(customerId, 'ANIMAL', animalId, null, now);
  }
  return ok({ taskId, completed: true });
}
