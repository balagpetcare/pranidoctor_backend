import { getConfig } from '../../shared/config/config.loader.js';
import { getRedis, isRedisInitialized, prefixKey } from '../../infra/redis/redis.client.js';

/** Small key-value store with expiry. Redis when available; memory outside production only. */
export interface OtpKv {
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  get(key: string): Promise<string | null>;
  /** Reads and removes in one step: a grant can be spent only once. */
  take(key: string): Promise<string | null>;
  del(...keys: string[]): Promise<void>;
  /** Adds one to a counter; the expiry is set when the counter starts. */
  incr(key: string, ttlSeconds: number): Promise<number>;
  /** true when the key was free and is now taken. */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
}

class RedisKv implements OtpKv {
  private k(key: string): string {
    return prefixKey(getConfig(), `otp:${key}`);
  }
  async set(key: string, value: string, ttl: number): Promise<void> {
    await getRedis().set(this.k(key), value, 'EX', ttl);
  }
  async get(key: string): Promise<string | null> {
    return getRedis().get(this.k(key));
  }
  async take(key: string): Promise<string | null> {
    const res = await getRedis().multi().get(this.k(key)).del(this.k(key)).exec();
    const value = res?.[0]?.[1];
    return typeof value === 'string' ? value : null;
  }
  async del(...keys: string[]): Promise<void> {
    if (keys.length) await getRedis().del(...keys.map((x) => this.k(x)));
  }
  async incr(key: string, ttl: number): Promise<number> {
    const redis = getRedis();
    const n = await redis.incr(this.k(key));
    if (n === 1) await redis.expire(this.k(key), ttl);
    return n;
  }
  async claim(key: string, ttl: number): Promise<boolean> {
    return (await getRedis().set(this.k(key), '1', 'EX', ttl, 'NX')) !== null;
  }
}

class MemoryKv implements OtpKv {
  private readonly data = new Map<string, { value: string; expiresAt: number }>();
  async get(key: string): Promise<string | null> {
    const e = this.data.get(key);
    if (!e) return null;
    if (e.expiresAt <= Date.now()) {
      this.data.delete(key);
      return null;
    }
    return e.value;
  }
  async set(key: string, value: string, ttl: number): Promise<void> {
    this.data.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
  }
  async take(key: string): Promise<string | null> {
    const v = await this.get(key);
    this.data.delete(key);
    return v;
  }
  async del(...keys: string[]): Promise<void> {
    for (const k of keys) this.data.delete(k);
  }
  async incr(key: string, ttl: number): Promise<number> {
    const current = await this.get(key);
    const n = Number(current ?? '0') + 1;
    const existing = this.data.get(key);
    this.data.set(key, { value: String(n), expiresAt: existing ? existing.expiresAt : Date.now() + ttl * 1000 });
    return n;
  }
  async claim(key: string, ttl: number): Promise<boolean> {
    if ((await this.get(key)) !== null) return false;
    await this.set(key, '1', ttl);
    return true;
  }
}

let memory: MemoryKv | null = null;

/** null → no safe store (production without Redis). */
export function getOtpKv(): OtpKv | null {
  if (isRedisInitialized()) return new RedisKv();
  if (process.env['NODE_ENV'] === 'production') return null;
  memory ??= new MemoryKv();
  return memory;
}

/** Test seam: a fresh memory store. */
export function createMemoryOtpKv(): OtpKv {
  return new MemoryKv();
}
