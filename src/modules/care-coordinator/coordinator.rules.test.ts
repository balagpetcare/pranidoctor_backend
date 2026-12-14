import { describe, expect, it } from 'vitest';
import { coordinate, DEFAULT_POLICY, type AnimalContext, type Proposal } from './coordinator.rules.js';

const today = '2026-11-14';
const ctx: AnimalContext = { speciesCode: 'CATTLE', ageDays: 700, sex: 'FEMALE', pregnant: false, lactating: false, healthStatus: 'WELL' };
const hp = (id: string, engine: 'VACCINE' | 'DEWORM', dueKey: string, extra: Partial<Proposal> = {}): Proposal => ({ id, engine, category: 'HEALTH', dueKey, windowEndKey: null, vetAuthorized: true, ...extra });
const rf = (id: string, dueKey = today): Proposal => ({ id, engine: 'WEIGH', category: 'RISK_FREE', dueKey, windowEndKey: null, vetAuthorized: false });

describe('coordinate', () => {
  it('publishes risk-free tasks directly, even without vet authorization', () => {
    const [d] = coordinate([rf('w')], { ...ctx, healthStatus: 'SICK' }, today);
    expect(d?.verdict).toBe('PUBLISH');
  });
  it('holds health tasks that no vet authorized', () => {
    const [d] = coordinate([hp('v', 'VACCINE', today, { vetAuthorized: false })], ctx, today, { ...DEFAULT_POLICY, unapprovedPublishEngines: [] });
    expect(d).toMatchObject({ verdict: 'HOLD', reasons: ['NOT_VET_AUTHORIZED'] });
  });
  it('vaccines from the system draft are shown while the animal is reported well', () => {
    expect(coordinate([hp('v', 'VACCINE', today, { vetAuthorized: false })], ctx, today)[0]).toMatchObject({ verdict: 'PUBLISH' });
  });
  it('vaccines are held when there is no fresh daily report (never guessed well)', () => {
    expect(coordinate([hp('v', 'VACCINE', today, { vetAuthorized: false })], { ...ctx, healthStatus: 'UNKNOWN' }, today)[0]).toMatchObject({ verdict: 'HOLD', reasons: ['NOT_CONFIRMED_WELL'] });
  });
  it('deworming does not need the well report', () => {
    expect(coordinate([hp('w', 'DEWORM', today, { vetAuthorized: false })], { ...ctx, healthStatus: 'UNKNOWN' }, today)[0]).toMatchObject({ verdict: 'PUBLISH' });
  });

  it('deworming from the system draft is shown (vet-unapproved), but a vet block still holds it', () => {
    const [shown] = coordinate([hp('w', 'DEWORM', today, { vetAuthorized: false })], ctx, today);
    expect(shown).toMatchObject({ verdict: 'PUBLISH' });
    const [blocked] = coordinate([hp('w', 'DEWORM', today, { vetAuthorized: false, vetBlocked: true })], ctx, today);
    expect(blocked).toMatchObject({ verdict: 'HOLD', reasons: ['VET_BLOCK'] });
  });

  it('the unapproved list is policy data: removing deworming holds it again', () => {
    const [d] = coordinate([hp('w', 'DEWORM', today, { vetAuthorized: false })], ctx, today, { ...DEFAULT_POLICY, unapprovedPublishEngines: [] });
    expect(d).toMatchObject({ verdict: 'HOLD', reasons: ['NOT_VET_AUTHORIZED'] });
  });
  it('vet block always wins', () => {
    const [d] = coordinate([hp('v', 'VACCINE', today, { vetBlocked: true })], ctx, today);
    expect(d?.reasons).toContain('VET_BLOCK');
  });
  it('holds health tasks for sick or pregnant animals, but not for unknown pregnancy', () => {
    expect(coordinate([hp('v', 'VACCINE', today)], { ...ctx, healthStatus: 'SICK' }, today)[0]?.reasons).toEqual(['SICK_ANIMAL']);
    expect(coordinate([hp('v', 'VACCINE', today)], { ...ctx, pregnant: true }, today)[0]?.reasons).toEqual(['PREGNANT_ANIMAL']);
    expect(coordinate([hp('v', 'VACCINE', today)], { ...ctx, pregnant: null }, today)[0]?.verdict).toBe('PUBLISH');
  });
  it('young-animal rule is off until a vet sets the age', () => {
    const young = { ...ctx, ageDays: 20 };
    expect(coordinate([hp('v', 'VACCINE', today)], young, today)[0]?.verdict).toBe('PUBLISH');
    expect(coordinate([hp('v', 'VACCINE', today)], young, today, { ...DEFAULT_POLICY, specialStateMaxAgeDays: 90 })[0]?.reasons).toEqual(['YOUNG_ANIMAL']);
  });
  it('daily cap pushes the extra task to the next day (vaccine first)', () => {
    const ds = coordinate([hp('c', 'DEWORM', today), hp('a', 'VACCINE', today), hp('b', 'VACCINE', today)], ctx, today, { ...DEFAULT_POLICY, maxHealthTasksPerDay: 2, oneAtATimeEngines: [] });
    expect(ds.map((d) => d.publishDueKey)).toEqual(['2026-11-15', '2026-11-14', '2026-11-14']);
    expect(ds[0]?.deferred).toBe(true);
  });
  it('spacing rule keeps different engines apart', () => {
    const policy = { ...DEFAULT_POLICY, minGapDays: { 'VACCINE>DEWORM': 3 } as const };
    const ds = coordinate([hp('v', 'VACCINE', today), hp('d', 'DEWORM', today)], ctx, today, policy);
    expect(ds[0]?.publishDueKey).toBe('2026-11-14');
    expect(ds[1]?.publishDueKey).toBe('2026-11-17');
  });
  it('holds when the shifted day would pass the window end', () => {
    const ds = coordinate([hp('a', 'VACCINE', today), hp('b', 'VACCINE', today), hp('c', 'VACCINE', today, { windowEndKey: today })], ctx, today, { ...DEFAULT_POLICY, maxHealthTasksPerDay: 2, oneAtATimeEngines: [] });
    expect(ds[2]).toMatchObject({ verdict: 'HOLD', reasons: ['WINDOW_EXCEEDED'] });
  });
  it('vaccines due or overdue are shown one at a time, oldest first; later ones wait their turn', () => {
    const ds = coordinate([hp('b', 'VACCINE', '2026-09-17'), hp('a', 'VACCINE', '2026-08-21'), hp('c', 'VACCINE', today)], ctx, today);
    expect(ds[1]).toMatchObject({ verdict: 'PUBLISH', publishDueKey: '2026-08-21' });
    expect(ds[0]).toMatchObject({ verdict: 'HOLD', reasons: ['WAITING_TURN'] });
    expect(ds[2]).toMatchObject({ verdict: 'HOLD', reasons: ['WAITING_TURN'] });
  });
  it('future-dated vaccines are not held by the one-at-a-time rule', () => {
    const ds = coordinate([hp('a', 'VACCINE', '2026-11-01'), hp('f', 'VACCINE', '2026-11-20')], ctx, today);
    expect(ds[0]?.verdict).toBe('PUBLISH');
    expect(ds[1]?.verdict).toBe('PUBLISH');
  });
  it('overdue tasks are kept where they are', () => {
    const [d] = coordinate([hp('o', 'VACCINE', '2026-11-01')], ctx, today);
    expect(d).toMatchObject({ verdict: 'PUBLISH', publishDueKey: '2026-11-01', deferred: false });
  });

  it('holds health tasks while the owner reports a sick or off-feed animal, never risk-free ones', () => {
    const [sick] = coordinate([hp('w', 'DEWORM', today)], { ...ctx, healthStatus: 'SICK' }, today);
    expect(sick).toMatchObject({ verdict: 'HOLD', reasons: ['SICK_ANIMAL'] });
    const watch = coordinate([hp('w', 'DEWORM', today), rf('x')], { ...ctx, healthStatus: 'WATCH' }, today);
    expect(watch[0]).toMatchObject({ verdict: 'HOLD', reasons: ['WATCH_ANIMAL'] });
    expect(watch[1]?.verdict).toBe('PUBLISH');
  });
});
