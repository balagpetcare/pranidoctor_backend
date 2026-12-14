import { describe, expect, it } from 'vitest';

import {
  blendRations,
  changeoverNeeded,
  buildBuckets,
  bucketOf,
  dewormTask,
  feedEngineSetup,
  feedTasks,
  splitDayIntoMeals,
  formatKgBn,
  planEngineSetup,
  rationSummaryBn,
  toBn,
  vaccineTask,
  weighTask,
  type CareTask,
} from './care-plan.rules.js';

const TODAY = '2026-11-14';

const task = (over: Partial<CareTask>): CareTask => ({
  id: 'T',
  kind: 'VACCINE',
  titleBn: 't',
  detailBn: null,
  noteBn: [],
  dueKey: TODAY,
  windowEndKey: null,
  state: 'DUE',
  approved: true,
  action: 'OPEN_VACCINE_PLAN',
  ...over,
});

describe('bengali text', () => {
  it('converts digits', () => {
    expect(toBn(280)).toBe('২৮০');
    expect(formatKgBn(2)).toBe('২');
    expect(formatKgBn(2.54)).toBe('২.৫');
    expect(formatKgBn(2.04)).toBe('২');
  });
});

describe('bucketOf', () => {
  it('places by distance from today', () => {
    expect(bucketOf(task({ dueKey: '2026-11-14' }), TODAY)).toBe('TODAY');
    expect(bucketOf(task({ dueKey: '2026-11-15' }), TODAY)).toBe('TOMORROW');
    expect(bucketOf(task({ dueKey: '2026-11-16' }), TODAY)).toBe('DAY_AFTER');
    expect(bucketOf(task({ dueKey: '2026-11-21' }), TODAY)).toBe('THIS_WEEK');
    expect(bucketOf(task({ dueKey: '2026-11-22' }), TODAY)).toBe('THIS_MONTH');
    expect(bucketOf(task({ dueKey: '2026-12-14' }), TODAY)).toBe('THIS_MONTH');
    expect(bucketOf(task({ dueKey: '2026-12-15' }), TODAY)).toBe('NEXT_3_MONTHS');
    expect(bucketOf(task({ dueKey: '2027-02-12' }), TODAY)).toBe('NEXT_3_MONTHS');
  });
  it('overdue goes first regardless of date; far future and done are dropped', () => {
    expect(bucketOf(task({ dueKey: '2026-11-01', state: 'OVERDUE' }), TODAY)).toBe('OVERDUE');
    expect(bucketOf(task({ dueKey: '2026-11-20', state: 'OVERDUE' }), TODAY)).toBe('OVERDUE');
    expect(bucketOf(task({ dueKey: '2027-06-01' }), TODAY)).toBeNull();
    expect(bucketOf(task({ state: 'DONE' }), TODAY)).toBeNull();
    expect(bucketOf(task({ dueKey: 'bad' }), TODAY)).toBeNull();
  });
});

describe('buildBuckets', () => {
  it('orders buckets, drops empty ones, sorts health tasks before routine ones', () => {
    const tasks = [
      task({ id: 'F', kind: 'FEED', dueKey: TODAY }),
      task({ id: 'V', kind: 'VACCINE', dueKey: TODAY }),
      task({ id: 'O', kind: 'DEWORM', dueKey: '2026-11-01', state: 'OVERDUE' }),
      task({ id: 'W', kind: 'WEIGH', dueKey: '2026-11-25' }),
    ];
    const b = buildBuckets(tasks, TODAY);
    expect(b.map((x) => x.key)).toEqual(['OVERDUE', 'TODAY', 'THIS_MONTH']);
    expect(b[1]?.tasks.map((t) => t.id)).toEqual(['V', 'F']);
  });
  it('returns an empty list when nothing is due', () => {
    expect(buildBuckets([], TODAY)).toEqual([]);
  });
});

describe('engine item mapping', () => {
  it('vaccine task', () => {
    const t = vaccineTask({ id: 'a1', diseaseNameBn: 'ক্ষুরা রোগ', doseNo: 2, plannedOnKey: '2026-11-20', windowEndKey: null, state: 'UPCOMING', instructionsBn: null });
    expect(t.titleBn).toBe('ক্ষুরা রোগ টিকা — ডোজ ২');
    expect(t.approved).toBe(true);
    expect(t.action).toBe('OPEN_VACCINE_PLAN');
  });
  it('deworm task asks for weight first when dose depends on it', () => {
    const t = dewormTask({ id: 'd1', targetNameBn: 'পেটের কৃমি', treatmentNo: 1, plannedOnKey: TODAY, windowEndKey: null, state: 'DUE', instructionsBn: 'ছাড়া', needsWeight: true, labelChecksBn: ['লেবেল দেখুন'] });
    expect(t.detailBn).toBe('ওষুধের মাত্রা ঠিক করতে আগে ওজন নিন।');
    expect(t.action).toBe('OPEN_MEASURE');
    expect(t.noteBn).toEqual(['লেবেল দেখুন']);
  });
});

describe('feed tasks', () => {
  const ration = { lines: [{ nameBn: 'ঘাস', asFedKg: 5 }, { nameBn: 'ভুসি', asFedKg: 2.5 }, { nameBn: 'শূন্য', asFedKg: 0 }, { nameBn: 3, asFedKg: 1 }] };
  it('summarises only valid lines', () => {
    expect(rationSummaryBn(ration)).toBe('ঘাস ৫ কেজি · ভুসি ২.৫ কেজি');
    expect(rationSummaryBn(null)).toBeNull();
    expect(rationSummaryBn({ lines: 'x' })).toBeNull();
  });
  it('makes one task per day for 3 days, never invents amounts', () => {
    const t = feedTasks({ id: 'p1', costBdtPerDay: 312.4, ration }, TODAY);
    expect(t.map((x) => x.dueKey)).toEqual(['2026-11-14', '2026-11-15', '2026-11-16']);
    expect(t[0]?.titleBn).toBe('আজকের খাবার');
    expect(t[0]?.detailBn).toContain('দৈনিক খরচ প্রায় ৳৩১২');
    const empty = feedTasks({ id: 'p2', costBdtPerDay: Number.NaN, ration: {} }, TODAY);
    expect(empty[0]?.detailBn).toBeNull();
  });
});

describe('weigh task', () => {
  it('never measured → due today', () => {
    const t = weighTask('a', null, TODAY);
    expect(t.state).toBe('DUE');
    expect(t.dueKey).toBe(TODAY);
  });
  it('15 days after the last measurement', () => {
    expect(weighTask('a', '2026-11-10', TODAY).dueKey).toBe('2026-11-25');
    expect(weighTask('a', '2026-11-10', TODAY).state).toBe('UPCOMING');
    expect(weighTask('a', '2026-10-30', TODAY).state).toBe('DUE');
    expect(weighTask('a', '2026-10-01', TODAY).state).toBe('OVERDUE');
  });
});

describe('engine setup cards', () => {
  const base = { available: false, reviewPending: false, needsHistoryAnswer: false, needsGroupSelection: false, needsLactationAnswer: false };
  it('lists what is missing', () => {
    const c = planEngineSetup('VACCINE', { ...base, needsHistoryAnswer: true, needsGroupSelection: true, needsLactationAnswer: true });
    expect(c.status).toBe('NEEDS_ANSWERS');
    expect(c.missingBn).toEqual(['গরুর ধরন (দুগ্ধ/মাংস)', 'আগের টিকার তথ্য', 'এখন দুধ দিচ্ছে কি না']);
    expect(c.missing).toEqual(['GROUP', 'HISTORY', 'LACTATION']);
    expect(planEngineSetup('DEWORM', { ...base, needsHistoryAnswer: true }).missingBn).toEqual(['আগের কৃমিনাশকের তথ্য']);
  });
  it('answers given but no authorized plan → waiting for vet, never "all fine"', () => {
    expect(planEngineSetup('VACCINE', base).status).toBe('WAITING_VET');
    expect(planEngineSetup('VACCINE', { ...base, reviewPending: true }).status).toBe('WAITING_VET');
    const draft = planEngineSetup('DEWORM', { ...base, available: true, vetApproved: false });
    expect(draft.status).toBe('ACTIVE');
    expect(draft.hintBn).toContain('অনুমোদন করেননি');
    expect(planEngineSetup('DEWORM', { ...base, available: true }).hintBn).toContain('ডাক্তার-অনুমোদিত');
  });
  it('authorized plan → active', () => {
    expect(planEngineSetup('DEWORM', { ...base, available: true }).status).toBe('ACTIVE');
  });
  it('feed: unavailable without an approved requirement set, then needs weight, then ready', () => {
    expect(feedEngineSetup({ hasActivePlan: false, hasWeight: true, requirementSetActive: false }).status).toBe('UNAVAILABLE');
    expect(feedEngineSetup({ hasActivePlan: false, hasWeight: false, requirementSetActive: true }).missing).toEqual(['WEIGHT']);
    expect(feedEngineSetup({ hasActivePlan: false, hasWeight: false, requirementSetActive: true }).status).toBe('NEEDS_ANSWERS');
    expect(feedEngineSetup({ hasActivePlan: false, hasWeight: true, requirementSetActive: true }).status).toBe('NOT_STARTED');
    expect(feedEngineSetup({ hasActivePlan: true, hasWeight: false, requirementSetActive: false }).status).toBe('ACTIVE');
  });
});

describe('feedTasks with a stored meal split', () => {
  const ration = {
    lines: [{ nameBn: 'ঘাস', asFedKg: 10 }],
    meals: {
      meals: [
        { key: 'MORNING', labelBn: 'সকাল', from: '06:00', to: '08:00', items: [{ nameBn: 'ঘাস', asFedKg: 4 }, { nameBn: 'ভুসি', asFedKg: 1 }], tipsBn: ['আগে ঘাস দিন'] },
        { key: 'NOON', labelBn: 'দুপুর', from: '12:00', to: '14:00', items: [{ nameBn: 'ঘাস', asFedKg: 2 }], tipsBn: [] },
        { key: 'EVENING', labelBn: 'সন্ধ্যা', from: '17:00', to: '19:00', items: [{ nameBn: 'ঘাস', asFedKg: 4 }], tipsBn: [] },
      ],
    },
  };
  it('emits one task per sitting per day, with the time window', () => {
    const t = feedTasks({ id: 'p9', costBdtPerDay: 100, ration }, TODAY);
    expect(t).toHaveLength(9);
    expect(t[0]!.titleBn).toContain('সকালের খাবার');
    expect(t[0]!.titleBn).toContain('৬:০০');
    expect(t[0]!.detailBn).toContain('ভুসি');
    expect(new Set(t.map((x) => x.id)).size).toBe(9);
  });
  it('falls back to one task per day for plans saved without meals', () => {
    expect(feedTasks({ id: 'p8', costBdtPerDay: 100, ration: { lines: [{ nameBn: 'ঘাস', asFedKg: 10 }] } }, TODAY)).toHaveLength(3);
  });
});

describe('gradual ration changeover', () => {
  const oldL = [{ code: 'A', nameBn: 'খড়', asFedKg: 7 }, { code: 'B', nameBn: 'ভুসি', asFedKg: 7 }];
  const newL = [{ code: 'A', nameBn: 'খড়', asFedKg: 0 + 7 }, { code: 'C', nameBn: 'খৈল', asFedKg: 7 }];
  it('moves from old to new in equal steps and ends at the new ration', () => {
    const d0 = blendRations(oldL, newL, 0);
    expect(d0.find((l) => l.code === 'C')!.asFedKg).toBeCloseTo(1, 5);
    expect(d0.find((l) => l.code === 'B')!.asFedKg).toBeCloseTo(6, 5);
    const d6 = blendRations(oldL, newL, 6);
    expect(d6.find((l) => l.code === 'B')).toBeUndefined();
    expect(d6.find((l) => l.code === 'C')!.asFedKg).toBeCloseTo(7, 5);
  });
  it('emits changeover tasks inside the window and normal tasks after it', () => {
    const ration = { lines: newL, previous: { lines: oldL } };
    const first = feedTasks({ id: 'p1', costBdtPerDay: 50, ration, validFromKey: TODAY }, TODAY);
    expect(first.every((t) => t.id.endsWith(':CHANGEOVER'))).toBe(true);
    expect(first[0]!.detailBn).toContain('নতুন ১৪%');
    const late = feedTasks({ id: 'p1', costBdtPerDay: 50, ration, validFromKey: '2026-11-01' }, TODAY);
    expect(late.some((t) => t.id.endsWith(':CHANGEOVER'))).toBe(false);
  });
});

describe('changeover only for what is new', () => {
  const same = [{ code: 'A', nameBn: 'খড়', asFedKg: 7 }, { code: 'B', nameBn: 'ভুসি', asFedKg: 3 }];
  it('needs no changeover when every feed is the same amount as before', () => {
    expect(changeoverNeeded(same, [{ code: 'A', nameBn: 'খড়', asFedKg: 7.3 }, { code: 'B', nameBn: 'ভুসি', asFedKg: 2.9 }])).toBe(false);
    const ration = { lines: same, previous: { lines: same } };
    const t = feedTasks({ id: 'p9', costBdtPerDay: 50, ration, validFromKey: TODAY }, TODAY);
    expect(t.some((x) => x.id.endsWith(':CHANGEOVER'))).toBe(false);
  });
  it('needs a changeover for a new feed, a clearly bigger amount, or a dropped feed', () => {
    expect(changeoverNeeded(same, [...same, { code: 'C', nameBn: 'খৈল', asFedKg: 1 }])).toBe(true);
    expect(changeoverNeeded(same, [{ code: 'A', nameBn: 'খড়', asFedKg: 7 }, { code: 'B', nameBn: 'ভুসি', asFedKg: 4.5 }])).toBe(true);
    expect(changeoverNeeded(same, [same[0]!])).toBe(true);
  });
  it('keeps unchanged feeds at full amount on day 1 and steps only the new one', () => {
    const next = [...same, { code: 'C', nameBn: 'খৈল', asFedKg: 2 }];
    const d0 = blendRations(same, next, 0);
    expect(d0.find((l) => l.code === 'A')!.asFedKg).toBeCloseTo(7, 5);
    expect(d0.find((l) => l.code === 'B')!.asFedKg).toBeCloseTo(3, 5);
    expect(d0.find((l) => l.code === 'C')!.asFedKg).toBeCloseTo(2 / 7, 5);
  });
});

describe('splitDayIntoMeals', () => {
  it('splits a day into three sittings, roughage first, amounts adding up', () => {
    const meals = splitDayIntoMeals([
      { nameBn: 'ঘাস', klass: 'GREEN_FODDER', asFedKg: 10 },
      { nameBn: 'ভুসি', klass: 'CONCENTRATE', asFedKg: 3 },
    ]);
    expect(meals.map((m) => m.key)).toEqual(['MORNING', 'NOON', 'EVENING']);
    expect(meals[0]!.items[0]!.nameBn).toBe('ঘাস');
    expect(meals[0]!.items[0]!.kgBn).toBe('৪');
    expect(meals[1]!.items[0]!.kgBn).toBe('২');
    expect(meals[0]!.items[1]!.kgBn).toBe('১');
  });
  it('splits evenly when the class is unknown', () => {
    const meals = splitDayIntoMeals([{ nameBn: 'ঘাস', asFedKg: 9 }]);
    expect(meals.every((m) => m.items[0]!.kgBn === '৩')).toBe(true);
  });
});
