import type { AppConfig } from './config.schema.js';

export function shouldSkipStartupValidation(config: AppConfig): boolean {
  return config.skipStartupValidation;
}

export function isRedisEnabled(config: AppConfig): boolean {
  return config.redis.enabled;
}

/** Redis must pass health checks before boot (production default). */
export function isRedisRequired(config: AppConfig): boolean {
  if (!config.redis.enabled) return false;
  return config.nodeEnv === 'production' || config.nodeEnv === 'staging';
}

/** True when MEDIA_STORAGE=s3 — storage must be reachable at boot. */
export function isMediaStorageRequired(): boolean {
  return (process.env['MEDIA_STORAGE'] ?? '').trim().toLowerCase() === 's3';
}

/** Object storage must pass health checks before boot (production or MEDIA_STORAGE=s3). */
export function isStorageRequired(config: AppConfig): boolean {
  if (!config.storage.enabled) return false;
  if (config.storage.driver === 'disabled') return false;
  if (isMediaStorageRequired()) return true;
  return config.nodeEnv === 'production' || config.nodeEnv === 'staging';
}

export function isStrictStartupMode(config: AppConfig): boolean {
  return config.nodeEnv === 'production' || config.nodeEnv === 'staging';
}
export function isDiscoveryNearbyEnabled(): boolean {
  // ponytail: keep nearby discovery off until pilot approval; enable with explicit environment flag.
  return (process.env['DISCOVERY_NEARBY_ENABLED'] ?? 'false').trim().toLowerCase() === 'true';
}

function csvEnv(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export function discoveryNearbyPilot(): { only: boolean; areaIds: string[] } {
  return {
    only: (process.env['DISCOVERY_NEARBY_PILOT_ONLY'] ?? 'false').trim().toLowerCase() === 'true',
    areaIds: csvEnv('DISCOVERY_NEARBY_PILOT_AREA_IDS'),
  };
}

export function discoveryNearbyRateLimit(): {
  points: number;
  duration: number;
  blockDuration: number;
} {
  const points = Number(process.env['DISCOVERY_NEARBY_RATE_LIMIT_POINTS'] ?? 30);
  const duration = Number(process.env['DISCOVERY_NEARBY_RATE_LIMIT_SECONDS'] ?? 60);
  return {
    points: Number.isInteger(points) && points > 0 ? points : 30,
    duration: Number.isInteger(duration) && duration > 0 ? duration : 60,
    blockDuration: duration,
  };
}
