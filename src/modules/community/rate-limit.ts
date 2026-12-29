import { CommunityError } from './community.shared.js';
import { getRedis, isRedisInitialized } from '../../infra/redis/redis.client.js';


const memory = new Map<string, { count: number; expiresAt: number }>();

/** Fixed window per user and action. Redis when it is running, else this process only. */
export async function assertRate(userId: string, action: string, limit: number, windowMs = 60_000): Promise<void> {
  const key = `community:rate:${action}:${userId}`;
  let count: number;
  if (isRedisInitialized()) {
    try {
      const redis = getRedis();
      count = await redis.incr(key);
      if (count === 1) await redis.pexpire(key, windowMs);
    } catch {
      return; // Redis being down must not stop people from posting.
    }
  } else {
    const now = Date.now();
    if (memory.size > 10_000) for (const [k, v] of memory) if (v.expiresAt <= now) memory.delete(k);
    const current = memory.get(key);
    count = current && current.expiresAt > now ? current.count + 1 : 1;
    memory.set(key, { count, expiresAt: current && current.expiresAt > now ? current.expiresAt : now + windowMs });
  }
  if (count > limit) throw new CommunityError(429, 'RATE_LIMITED', 'অল্প সময়ে অনেকবার চেষ্টা করেছেন। একটু পরে আবার করুন।');
}
