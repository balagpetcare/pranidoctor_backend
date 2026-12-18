import { describe, expect, it } from 'vitest';

import { presenceState, toggleUpdate } from './presence.rules.js';

const now = new Date('2026-11-11T10:00:00Z');
const sec = (n: number): Date => new Date(now.getTime() - n * 1000);

describe('presenceState', () => {
  it('keeps revoked providers offline even after a timed pause ends', () => {
    const state = presenceState({
      isOnline: true, adminOnlineAllowed: false, lastSeenAt: now,
      offlineUntil: new Date(now.getTime() - 1000),
    }, now, 120);
    expect(state).toEqual({ toggleOn: false, reachable: false, active: false, pausedUntil: null });
  });

  it('toggle on + fresh heartbeat is active', () => {
    expect(presenceState({ isOnline: true, lastSeenAt: sec(30), offlineUntil: null }, now, 120)).toMatchObject({ active: true, reachable: true });
  });
  it('toggle on but stale heartbeat is reachable, not active', () => {
    expect(presenceState({ isOnline: true, lastSeenAt: sec(600), offlineUntil: null }, now, 120)).toMatchObject({ active: false, reachable: true });
  });
  it('toggle off receives nothing', () => {
    expect(presenceState({ isOnline: false, lastSeenAt: sec(1), offlineUntil: null }, now, 120)).toMatchObject({ active: false, reachable: false });
  });
  it('timed offline ends by itself', () => {
    const during = presenceState({ isOnline: false, lastSeenAt: sec(1), offlineUntil: new Date(now.getTime() + 600_000) }, now, 120);
    expect(during.reachable).toBe(false);
    expect(during.pausedUntil !== null).toBe(true);
    const after = presenceState({ isOnline: false, lastSeenAt: sec(1), offlineUntil: new Date(now.getTime() - 1000) }, now, 120);
    expect(after).toMatchObject({ toggleOn: true, reachable: true, active: true });
  });
  it('no row = offline', () => {
    expect(presenceState(null, now, 120).reachable).toBe(false);
  });
});

describe('toggleUpdate', () => {
  const allowed = [30, 60, 120, 0];
  it('on clears the timer', () => {
    expect(toggleUpdate(true, null, now, allowed)).toEqual({ ok: true, isOnline: true, offlineUntil: null });
  });
  it('off for N minutes', () => {
    const r = toggleUpdate(false, 60, now, allowed);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.offlineUntil!.getTime()).toBe(now.getTime() + 3_600_000);
  });
  it('off until switched on', () => {
    const r = toggleUpdate(false, 0, now, allowed);
    if (r.ok) expect(r.offlineUntil).toBeNull();
    expect(r.ok).toBe(true);
  });
  it('rejects a duration the admin did not allow', () => {
    expect(toggleUpdate(false, 45, now, allowed).ok).toBe(false);
  });
});
