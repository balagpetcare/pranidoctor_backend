/**
 * Owner-facing vaccination GUIDELINE: the authorized plan arranged the way a vet would walk the owner through it
 * (what is overdue, what to do now, what comes next, what is done), with the animal's state-driven notices.
 *
 * It only re-arranges data the engine and the vet already produced: no clinical number or advice is written here.
 * Instructions per vaccine come from the rule text. A vet-authorized plan is shown as is; otherwise the system's own release
 * (only plain schedule items, one at a time, and only while the animal is reported well) is shown, labelled as not vet-reviewed.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { ok, type FlowResult } from '../service-flow/result.js';

import { toBnDigits } from '../care-plan/checkin.rules.js';

import type { CourseView } from './course.rules.js';
import { diffDays, todayKey } from './flock-age.rules.js';
import { loadSubject } from './history.service.js';
import { getOwnerPlan } from './plan.service.js';
import type { OwnerItemView } from './plan.rules.js';
import type { SubjectKind } from './subject.adapter.js';

export type GuidelineStatus = 'SETUP_NEEDED' | 'NOT_STARTED' | 'PENDING_REVIEW' | 'AUTHORIZED';

export interface GuidelineItem {
  id: string;
  diseaseCode: string;
  diseaseNameBn: string;
  doseNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  /** Negative = overdue. */
  daysFromToday: number;
  state: OwnerItemView['state'];
  instructionsBn: string | null;
  vetNoteBn: string | null;
  /** Vet-chosen product, otherwise the first (brand-first) suggestion. Names only; never sponsorship data. */
  productBrandBn: string | null;
  /** Where the shown product can be obtained; channels empty = not known. */
  availability: { channels: string[]; noteBn: string | null };
  productGenericBn: string | null;
  productCompanyBn: string | null;
  /** Pack photo (relative `/api/mobile/uploads/<id>`); null = none on file. */
  productImageUrl: string | null;
  otherProductCount: number;
  /** The one to do first; the rest wait their turn. */
  isNext: boolean;
  /** Animal's age (days) on the planned date; null = age unknown. */
  ageAtDueDays: number | null;
  /** What follows this dose: later doses, the booster, and how often it repeats (estimates from the rule). */
  course: CourseView;
}

export interface GuidelineNotice {
  code: 'SYSTEM_PLAN' | 'HEALTH_REPORT_NEEDED' | 'HEALTH_NOT_WELL' | 'HELD_FOR_VET' | 'PREGNANCY_UNKNOWN' | 'LACTATION_UNKNOWN' | 'AGE_UNKNOWN' | 'HISTORY_MISSING' | 'GROUP_MISSING' | 'SCHEDULE_UNAVAILABLE';
  textBn: string;
}

export interface OwnerGuideline {
  status: GuidelineStatus;
  subject: {
    kind: SubjectKind;
    id: string;
    name: string;
    groupNameBn: string | null;
    ageDays: number | null;
    sex: 'MALE' | 'FEMALE' | 'UNKNOWN';
    reproductiveState: string;
    lactationState: string;
  };
  /** What the owner can do right now to move things forward. */
  needs: { history: boolean; group: boolean; lactation: boolean; pregnancy: boolean };
  notices: GuidelineNotice[];
  /** True when a vet authorized this plan; false for the system's own release. */
  vetApproved: boolean;
  /** System release while the animal is not reported well: show the schedule, give nothing yet. */
  releaseHeld: boolean;
  authorizedAt: Date | null;
  vetNoteBn: string | null;
  overdue: GuidelineItem[];
  dueNow: GuidelineItem[];
  upcoming: GuidelineItem[];
  later: GuidelineItem[];
  done: GuidelineItem[];
  /** Horizon (days) that separates "upcoming" from "later". */
  upcomingHorizonDays: number;
}

const UPCOMING_HORIZON_DAYS = 60;

export async function getOwnerGuideline(customerId: string, kind: SubjectKind, subjectId: string, now: Date = new Date()): Promise<FlowResult<OwnerGuideline>> {
  const loaded = await loadSubject(customerId, kind, subjectId, now);
  if (!loaded.ok) return loaded;
  const subject = loaded.data.subject;
  const planRes = await getOwnerPlan(customerId, kind, subjectId, now);
  if (!planRes.ok) return planRes;
  const plan = planRes.data;
  const prisma = getPrisma();
  const today = todayKey(now);

  const [named, group] = await Promise.all([
    kind === 'ANIMAL' ? prisma.animal.findUnique({ where: { id: subjectId }, select: { name: true } }) : prisma.flock.findUnique({ where: { id: subjectId }, select: { name: true } }),
    subject.groupCode ? prisma.vaccinationGroup.findUnique({ where: { code: subject.groupCode }, select: { nameBn: true } }) : null,
  ]);

  const needs = { history: plan.needsHistoryAnswer, group: plan.needsGroupSelection, lactation: plan.needsLactationAnswer, pregnancy: plan.needsPregnancyAnswer };
  const notices: GuidelineNotice[] = [];
  if (subject.groupResolution === 'SCHEDULE_UNAVAILABLE') notices.push({ code: 'SCHEDULE_UNAVAILABLE', textBn: 'এই প্রাণীর জন্য টিকার সময়সূচি এখনো তৈরি হয়নি।' });
  if (needs.group) notices.push({ code: 'GROUP_MISSING', textBn: 'প্রাণীটি কোন উদ্দেশ্যে পালন করছেন তা জানালে সঠিক সূচি তৈরি করা যাবে।' });
  if (subject.ageDays === null) notices.push({ code: 'AGE_UNKNOWN', textBn: 'জন্মতারিখ বা আনুমানিক বয়স না থাকলে টিকার সময় নির্ধারণ করা যায় না।' });
  if (needs.history) notices.push({ code: 'HISTORY_MISSING', textBn: 'আগে কোন টিকা দেওয়া হয়েছে তা জানান; না জানা থাকলে "জানি না" বেছে নিন।' });
  if (needs.pregnancy) {
    notices.push({ code: 'PREGNANCY_UNKNOWN', textBn: 'প্রাণীটি এখন গর্ভবতী কি না জানান। না জানালে কিছু টিকা ডাক্তারের মূল্যায়নের জন্য আটকে থাকবে।' });
  }
  if (needs.lactation) notices.push({ code: 'LACTATION_UNKNOWN', textBn: 'প্রাণীটি এখন দুধ দিচ্ছে কি না জানান।' });

  const toItem = (i: OwnerItemView): GuidelineItem => {
    const first = i.chosenProduct ?? i.suggestedProducts[0] ?? null;
    return {
      id: i.id,
      diseaseCode: i.diseaseCode,
      diseaseNameBn: i.diseaseNameBn,
      doseNo: i.doseNo,
      plannedOnKey: i.plannedOnKey,
      windowEndKey: i.windowEndKey,
      daysFromToday: diffDays(today, i.plannedOnKey) ?? 0,
      state: i.state,
      instructionsBn: i.instructionsBn,
      vetNoteBn: i.vetNoteBn,
      productBrandBn: first?.primaryName.bn ?? null,
      productGenericBn: first?.genericName.bn ?? null,
      productCompanyBn: first?.companyNameBn ?? null,
      productImageUrl: first?.imageUrl ?? null,
      availability: first?.availability ?? { channels: [], noteBn: null },
      otherProductCount: i.chosenProduct ? 0 : Math.max(i.suggestedProducts.length - 1, 0),
      isNext: i.isNext,
      ageAtDueDays: i.ageAtDueDays,
      course: i.course,
    };
  };
  const items = plan.items.map(toItem);
  if (plan.available && !plan.vetApproved) {
    notices.unshift({ code: 'SYSTEM_PLAN', textBn: 'এই সূচি সিস্টেম তৈরি করেছে; ডাক্তার এখনো পর্যালোচনা করেননি। টিকা দেওয়ার আগে ডাক্তারের পরামর্শ নেওয়া ভালো।' });
    if (plan.releaseHeld && plan.healthGate === 'UNKNOWN') notices.push({ code: 'HEALTH_REPORT_NEEDED', textBn: 'আজকের অবস্থা জানান: প্রাণীটি সুস্থ আছে কি না। সুস্থ জানালে তবেই টিকা দেওয়ার নির্দেশনা চালু হবে।' });
    if (plan.releaseHeld && (plan.healthGate === 'WATCH' || plan.healthGate === 'SICK')) notices.push({ code: 'HEALTH_NOT_WELL', textBn: 'প্রাণীটি সুস্থ নেই বলে জানানো হয়েছে। সুস্থ না হওয়া পর্যন্ত টিকা দেবেন না; প্রয়োজনে ডাক্তার দেখান।' });
    if (plan.heldForVetCount > 0) notices.push({ code: 'HELD_FOR_VET', textBn: `${toBnDigits(plan.heldForVetCount)}টি টিকা ডাক্তারের মূল্যায়নের জন্য রাখা হয়েছে (যেমন গর্ভাবস্থা বা অজানা ইতিহাসের কারণে)।` });
  }

  let status: GuidelineStatus;
  if (plan.available) status = 'AUTHORIZED';
  else if (plan.reviewPending) status = 'PENDING_REVIEW';
  else if (needs.group || needs.history || subject.groupResolution === 'SCHEDULE_UNAVAILABLE') status = 'SETUP_NEEDED';
  else status = 'NOT_STARTED';

  return ok({
    status,
    subject: {
      kind,
      id: subjectId,
      name: named?.name ?? '',
      groupNameBn: group?.nameBn ?? null,
      ageDays: subject.ageDays,
      sex: subject.sex,
      reproductiveState: subject.reproductiveState,
      lactationState: subject.lactationState,
    },
    needs,
    notices,
    vetApproved: plan.vetApproved,
    releaseHeld: plan.releaseHeld,
    authorizedAt: plan.authorizedAt,
    vetNoteBn: plan.vetNoteBn,
    overdue: items.filter((i) => i.state === 'OVERDUE').sort((a, b) => a.plannedOnKey.localeCompare(b.plannedOnKey)),
    dueNow: items.filter((i) => i.state === 'DUE'),
    upcoming: items.filter((i) => i.state === 'UPCOMING' && i.daysFromToday <= UPCOMING_HORIZON_DAYS),
    later: items.filter((i) => i.state === 'UPCOMING' && i.daysFromToday > UPCOMING_HORIZON_DAYS),
    done: items.filter((i) => i.state === 'DONE').sort((a, b) => b.plannedOnKey.localeCompare(a.plannedOnKey)),
    upcomingHorizonDays: UPCOMING_HORIZON_DAYS,
  });
}
