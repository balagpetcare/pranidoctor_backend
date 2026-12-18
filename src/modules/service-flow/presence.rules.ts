/** Provider online/offline state. Toggle ON + a recent heartbeat = shown as "active". */

export type PresenceRow = {
  isOnline: boolean;
  adminOnlineAllowed?: boolean;
  lastSeenAt: Date;
  offlineUntil: Date | null;
};

export type PresenceState = {
  /** Toggle position after applying a finished "offline for N minutes" timer. */
  toggleOn: boolean;
  /** Can receive requests and pushes (toggle on). */
  reachable: boolean;
  /** Toggle on AND app heartbeat is fresh — the green dot customers see. */
  active: boolean;
  /** Temporarily paused until this time, if set and still in the future. */
  pausedUntil: Date | null;
};

export function presenceState(row: PresenceRow | null, now: Date, staleSec: number): PresenceState {
  if (!row || row.adminOnlineAllowed === false) return { toggleOn: false, reachable: false, active: false, pausedUntil: null };
  const timerDone = !row.isOnline && row.offlineUntil !== null && row.offlineUntil.getTime() <= now.getTime();
  const toggleOn = row.isOnline || timerDone;
  const pausedUntil =
    !row.isOnline && row.offlineUntil !== null && row.offlineUntil.getTime() > now.getTime() ? row.offlineUntil : null;
  const fresh = now.getTime() - row.lastSeenAt.getTime() <= staleSec * 1000;
  return { toggleOn, reachable: toggleOn, active: toggleOn && fresh, pausedUntil };
}

/** Values to store when the provider flips the toggle. */
export function toggleUpdate(
  online: boolean,
  offlineMinutes: number | null | undefined,
  now: Date,
  allowedMinutes: readonly number[],
): { ok: true; isOnline: boolean; offlineUntil: Date | null } | { ok: false; message: string } {
  if (online) return { ok: true, isOnline: true, offlineUntil: null };
  const m = offlineMinutes ?? 0;
  if (!allowedMinutes.includes(m)) return { ok: false, message: 'এই অফলাইন-সময়টি বেছে নেওয়া যাবে না।' };
  return { ok: true, isOnline: false, offlineUntil: m === 0 ? null : new Date(now.getTime() + m * 60_000) };
}
