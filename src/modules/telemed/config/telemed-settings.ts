/**
 * Bounded telemedicine settings. Values are admin-editable (stored in the Setting table) but must stay inside
 * these limits. Defaults are the only constants and are used when no setting exists yet.
 */

export const TELEMED_BOUNDS = {
  responseWindowSeconds: { min: 600, max: 900, default: 600 },
  callTokenTtlSeconds: { min: 60, max: 900, default: 600 },
  ringTimeoutSeconds: { min: 20, max: 120, default: 45 },
  disputeWindowHours: { min: 0, max: 720, default: 72 },
  minPayoutPoisha: { min: 0n, max: 10000000n, default: 50000n },
} as const;

export class TelemedSettingError extends Error {
  constructor(public readonly key: string, message: string) {
    super(message);
    this.name = 'TelemedSettingError';
  }
}

function boundedInt(key: keyof typeof TELEMED_BOUNDS, raw: unknown): number {
  const b = TELEMED_BOUNDS[key] as { min: number; max: number; default: number };
  if (raw === undefined || raw === null) return b.default;
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new TelemedSettingError(key, `${key} must be an integer`);
  }
  if (raw < b.min || raw > b.max) {
    throw new TelemedSettingError(key, `${key} must be between ${b.min} and ${b.max}`);
  }
  return raw;
}

/** Response window for an instant consultation request, in seconds (10–15 minutes). */
export function resolveResponseWindowSeconds(raw: unknown): number {
  return boundedInt('responseWindowSeconds', raw);
}

export function resolveCallTokenTtlSeconds(raw: unknown): number {
  return boundedInt('callTokenTtlSeconds', raw);
}

export function resolveRingTimeoutSeconds(raw: unknown): number {
  return boundedInt('ringTimeoutSeconds', raw);
}

export function resolveDisputeWindowHours(raw: unknown): number {
  return boundedInt('disputeWindowHours', raw);
}

export function resolveMinPayoutPoisha(raw: unknown): bigint {
  if (raw === undefined || raw === null) return TELEMED_BOUNDS.minPayoutPoisha.default;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new TelemedSettingError('minPayoutPoisha', 'minPayoutPoisha must be a whole-poisha string');
  }
  const v = BigInt(raw);
  if (v < TELEMED_BOUNDS.minPayoutPoisha.min || v > TELEMED_BOUNDS.minPayoutPoisha.max) {
    throw new TelemedSettingError('minPayoutPoisha', 'minPayoutPoisha is out of range');
  }
  return v;
}
