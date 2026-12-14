/**
 * Care plan service — builds the owner's "করণীয়" view for one animal.
 *
 * Read-only: it calls the existing owner views of the vaccination and deworming engines and the feed engine's active
 * plan, and the animal's measurements. It writes nothing and owns no clinical data.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { createPrismaWeightStore, requireCurrentWeight } from '../animal-weight/index.js';
import { linesOutsideLibrary, loadFarmLibrary } from '../feed-formulation/service/farm-library.js';
import { getActivePlan } from '../feed-formulation/service/feed-store.prisma.js';
import { ownerBrandsForItem } from '../deworming/owner-products.service.js';
import { getOwnerPlan as getDewormOwnerPlan } from '../deworming/plan.service.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { getOwnerPlan as getVaccineOwnerPlan } from '../vaccination/plan.service.js';
import { coordinatorFactsFromStage } from '../farm-ops/stage.rules.js';
import { coordinate, type AnimalContext, type Proposal } from '../care-coordinator/coordinator.rules.js';
import { diffDays, keyFromDbDate, keyFromInstant, todayKey } from '../vaccination/flock-age.rules.js';

import { DEFAULT_CHECKIN_POLICY, healthSignalFrom } from './checkin.rules.js';
import { applyNewAnimalPolicy, type NewAnimalNotice } from './new-animal.rules.js';
import { loadNewAnimalPolicy } from './new-animal.service.js';
import { loadEngineEvents as loadDewormEvents } from '../deworming/history.service.js';
import { toCheckinView, type CheckinView } from './checkin.service.js';

import {
  buildBuckets,
  dewormTask,
  feedEngineSetup,
  feedTasks,
  planEngineSetup,
  vaccineTask,
  weighTask,
  type CareBucket,
  type CareTask,
  type EngineSetupCard,
} from './care-plan.rules.js';

/** The vet-chosen vaccine, else the available brands — brand first, generic below. */
function vaccineProductsOf(i: { chosenProduct: { primaryName: { bn: string; en: string }; genericName: { bn: string; en: string }; companyNameBn: string | null; imageUrl: string | null } | null; suggestedProducts: { primaryName: { bn: string; en: string }; genericName: { bn: string; en: string }; companyNameBn: string | null; imageUrl: string | null }[] }): CareTask['vaccineProducts'] {
  const list = i.chosenProduct ? [i.chosenProduct] : i.suggestedProducts;
  return { chosen: i.chosenProduct !== null, items: list.map((p) => ({ brandBn: p.primaryName.bn || p.primaryName.en, genericBn: p.genericName.bn || p.genericName.en, companyBn: p.companyNameBn, imageUrl: p.imageUrl })) };
}

export interface CarePlanView {
  animalId: string;
  /** Today's calendar key on the Asia/Dhaka calendar; the client groups nothing itself. */
  todayKey: string;
  /** Setup cards in display order: vaccination, deworming, feed. */
  setup: EngineSetupCard[];
  buckets: CareBucket[];
  /** Counts for the header badge (tasks that need attention now). */
  counts: { overdue: number; today: number };
  /** Today's check-in; null when the owner has not reported yet. */
  checkin: CheckinView | null;
  /** Health tasks held back because the owner reported the animal sick or off-feed. */
  heldForUnwell: number;
  /** Vaccine tasks kept back only because no fresh daily report says the animal is well. */
  heldForNoReport: number;
  /** New animal: why the dewormer / vaccine is not shown yet (admin sets the days). null = nothing held. */
  newAnimalNotice: NewAnimalNotice | null;
}

export async function getAnimalCarePlan(customerId: string, animalId: string, now: Date = new Date()): Promise<FlowResult<CarePlanView>> {
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({ where: { id: animalId, ownerId: customerId, deletedAt: null }, select: { id: true, createdAt: true, dateOfBirth: true, sex: true, status: true, stage: true, species: { select: { code: true } } } });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');

  const today = todayKey(now);
  const weightStore = createPrismaWeightStore();
  const [vaccine, deworm, feedPlan, lastWeightPoint, weightGate, requirementSet, latestCheckin] = await Promise.all([
    getVaccineOwnerPlan(customerId, 'ANIMAL', animalId, now),
    getDewormOwnerPlan(customerId, 'ANIMAL', animalId, now),
    getActivePlan(customerId, animalId),
    weightStore.listConfirmed(animalId, 1).then((r) => r[0] ?? null),
    requireCurrentWeight(weightStore, animalId, 'GENERAL', now),
    prisma.feedRequirementSet.findFirst({ where: { status: 'ACTIVE' }, select: { id: true } }),
    prisma.animalDailyCheckin.findFirst({ where: { animalId }, orderBy: { dayKey: 'desc' }, select: { dayKey: true, status: true, signs: true } }),
  ]);

  const setup: EngineSetupCard[] = [];
  const tasks: CareTask[] = [];

  // Vaccination + deworming: an engine error (for example a species with no schedule) is shown as "unavailable",
  // never as an empty plan.
  if (vaccine.ok) {
    setup.push(planEngineSetup('VACCINE', vaccine.data));
    for (const i of vaccine.data.items) {
      tasks.push(vaccineTask({ id: i.id, diseaseNameBn: i.diseaseNameBn, doseNo: i.doseNo, plannedOnKey: i.plannedOnKey, windowEndKey: i.windowEndKey, state: i.state, instructionsBn: i.instructionsBn, approved: vaccine.data.vetApproved, vaccineProducts: vaccineProductsOf(i) }));
    }
  } else {
    setup.push({ engine: 'VACCINE', status: 'UNAVAILABLE', titleBn: 'টিকা পরিকল্পনা', missingBn: [], missing: [], hintBn: 'এই প্রাণীর জন্য টিকার সময়সূচি এখনো পাওয়া যায়নি।' });
  }
  if (deworm.ok) {
    setup.push(planEngineSetup('DEWORM', deworm.data));
    for (const i of deworm.data.items) {
      tasks.push(
        dewormTask({
          id: i.id,
          targetNameBn: i.targetNameBn,
          treatmentNo: i.treatmentNo,
          plannedOnKey: i.plannedOnKey,
          windowEndKey: i.windowEndKey,
          state: i.state,
          instructionsBn: i.instructionsBn,
          needsWeight: i.needsWeight,
          labelChecksBn: i.labelChecksBn,
          approved: deworm.data.vetApproved,
        }),
      );
    }
  } else {
    setup.push({ engine: 'DEWORM', status: 'UNAVAILABLE', titleBn: 'কৃমিনাশক পরিকল্পনা', missingBn: [], missing: [], hintBn: 'এই প্রাণীর জন্য কৃমিনাশকের সময়সূচি এখনো পাওয়া যায়নি।' });
  }

  setup.push(feedEngineSetup({ hasActivePlan: feedPlan !== null, hasWeight: weightGate.ok, requirementSetActive: requirementSet !== null }));
  if (feedPlan) {
    // A feed taken out of the farm's library suspends this ration: no daily feed task until it is worked out again.
    const gone = linesOutsideLibrary(((feedPlan.ration as { lines?: { code?: string; nameBn?: string }[] } | null)?.lines ?? []), await loadFarmLibrary(customerId));
    if (gone.length > 0) {
      tasks.push({
        id: `FEED:${feedPlan.id}:SUSPENDED`,
        kind: 'FEED',
        titleBn: 'রেশন স্থগিত — নতুন করে হিসাব করুন',
        detailBn: `ভাণ্ডার থেকে বাদ দেওয়া খাবার এই রেশনে আছে: ${gone.map((l) => l.nameBn ?? l.code).join(', ')}। নতুন রেশন হিসাব না করা পর্যন্ত এই রেশন চলবে না।`,
        noteBn: [],
        dueKey: today,
        windowEndKey: null,
        state: 'DUE',
        approved: false,
        action: 'OPEN_FEED_PLAN',
      });
    } else {
      tasks.push(...feedTasks({ id: feedPlan.id, costBdtPerDay: feedPlan.costBdtPerDay, ration: feedPlan.ration, validFromKey: keyFromInstant(new Date(feedPlan.validFrom)) }, today));
    }
  }

  tasks.push(weighTask(animalId, lastWeightPoint ? keyFromInstant(lastWeightPoint.measuredAt) : null, today));

  // New animal: dewormer first (after a short wait), vaccine a few days after it. The days are the admin's setting.
  const [newAnimalPolicy, dewormEvents] = await Promise.all([loadNewAnimalPolicy(), loadDewormEvents('ANIMAL', animalId)]);
  const gated = applyNewAnimalPolicy({
    tasks,
    today,
    registeredKey: keyFromInstant(animal.createdAt),
    dewormGivenKeys: dewormEvents.filter((e) => e.verification !== 'REJECTED').map((e) => e.administeredOnKey),
    dewormApplicable: deworm.ok,
    policy: newAnimalPolicy,
  });
  tasks.splice(0, tasks.length, ...gated.tasks);

  // One weight for every engine: with no confirmed weight (or one that is too old) no engine task can be completed.
  // The tasks stay visible, but each one sends the owner to the weight page first.
  if (!weightGate.ok) {
    for (let i = 0; i < tasks.length; i += 1) {
      const t = tasks[i]!;
      if (t.kind === 'WEIGH' || t.state === 'DONE') continue;
      tasks[i] = { ...t, action: 'OPEN_MEASURE', detailBn: weightGate.messageBn };
    }
  }

  // Coordinator: engines only propose; what the farmer sees is decided here (gates, daily cap, spacing).
  const stageFacts = coordinatorFactsFromStage(animal.stage);
  const ctx: AnimalContext = {
    speciesCode: animal.species.code,
    ageDays: animal.dateOfBirth ? diffDays(keyFromDbDate(animal.dateOfBirth), today) : null,
    sex: animal.sex === 'MALE' || animal.sex === 'FEMALE' ? animal.sex : 'UNKNOWN',
    pregnant: stageFacts.pregnant,
    lactating: stageFacts.lactating,
    // An animal the owner has put in "অসুস্থ/আলাদা" is sick for care planning even without a fresh check-in.
    healthStatus: stageFacts.sick ? 'SICK' : healthSignalFrom(latestCheckin, today, DEFAULT_CHECKIN_POLICY),
  };
  const proposals: Proposal[] = tasks.map((t) => ({
    id: t.id,
    engine: t.kind,
    category: t.kind === 'VACCINE' || t.kind === 'DEWORM' ? 'HEALTH' : 'RISK_FREE',
    dueKey: t.dueKey,
    windowEndKey: t.windowEndKey,
    vetAuthorized: t.approved,
  }));
  const decisions = new Map(coordinate(proposals, ctx, today).map((d) => [d.proposalId, d]));
  const shown: CareTask[] = [];
  for (const t of tasks) {
    const d = decisions.get(t.id);
    if (!d || d.verdict !== 'PUBLISH' || d.publishDueKey === null) continue;
    shown.push(d.publishDueKey === t.dueKey ? t : { ...t, dueKey: d.publishDueKey });
  }

  // Deworming: name the medicine suggested for each shown dose (same engine as the dose page; first eligible brand).
  // Bounded work per request: only the 3 nearest not-done doses get a hint (each hint is one catalog lookup).
  const hintIds = new Set(shown.filter((t) => t.kind === 'DEWORM' && t.state !== 'DONE' && t.action === 'OPEN_DEWORM_DOSE').slice(0, 3).map((t) => t.id));
  const hinted = await Promise.all(shown.map(async (t) => {
    if (!hintIds.has(t.id)) return t;
    const r = await ownerBrandsForItem(customerId, 'ANIMAL', animalId, t.id.slice('DEWORM:'.length), [], null, now);
    const b = r.ok ? r.data.brands[0] : undefined;
    if (!b) return t;
    const route = b.routeBn ?? (b.dosageForm === 'INJECTION' ? 'ইনজেকশন' : b.dosageForm === 'POUR_ON' ? 'গায়ের ওপর ঢেলে দিন' : 'মুখে খাওয়াতে হবে');
    return {
      ...t,
      productHintBn: `${b.brandNameEn}${b.companyNameBn ? ` — ${b.companyNameBn}` : ''}`,
      doseCard: { nameEn: b.brandNameEn, companyBn: b.companyNameBn, amountBn: b.dose && b.dose.ok ? b.dose.amountBn : null, weightKg: r.ok ? r.data.weightKg : null, routeBn: route },
    };
  }));
  const buckets = buildBuckets(hinted, today);
  const count = (key: string): number => buckets.find((b) => b.key === key)?.tasks.length ?? 0;
  const heldForUnwell = [...decisions.values()].filter((d) => d.verdict === 'HOLD' && d.reasons.some((r) => r === 'SICK_ANIMAL' || r === 'WATCH_ANIMAL')).length;
  const heldForNoReport = [...decisions.values()].filter((d) => d.verdict === 'HOLD' && d.reasons.includes('NOT_CONFIRMED_WELL')).length;
  const checkin = latestCheckin && latestCheckin.dayKey === today ? toCheckinView(latestCheckin) : null;
  return ok({ animalId, todayKey: today, setup, buckets, counts: { overdue: count('OVERDUE'), today: count('TODAY') }, checkin, heldForUnwell, heldForNoReport, newAnimalNotice: gated.notice });
}
