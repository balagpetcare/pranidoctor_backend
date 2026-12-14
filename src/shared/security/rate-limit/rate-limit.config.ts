export interface RateLimitConfig {
  points: number;
  duration: number;
  blockDuration?: number;
  keyPrefix: string;
}

export const RateLimitPresets = {
  GLOBAL: {
    points: 1000,
    duration: 60,
    blockDuration: 60,
    keyPrefix: 'rl:global:',
  },

  // One signed-in device alone can legitimately generate a lot of traffic here: the telemed
  // module alone runs several independent background polls at once (incoming calls, incoming
  // instant consults, the chat inbox, and — while a conversation is open — that chat's own
  // message poll every few seconds), on top of whatever screen the person is using. 100/min per
  // IP was tripping on that normal background traffic alone (see the 2026-12-13 "চ্যাট লোড করা
  // যায়নি" reports, which were really 429s from this limit, not a real network failure).
  // Raised to give real headroom; still well short of GLOBAL, and the stricter presets below
  // (AUTH_*, UPLOAD, AI_CHAT, SEARCH, EXPORT) are unaffected and keep their own tighter limits.
  API_STANDARD: {
    points: 300,
    duration: 60,
    blockDuration: 60,
    keyPrefix: 'rl:api:',
  },

  API_STRICT: {
    points: 30,
    duration: 60,
    blockDuration: 120,
    keyPrefix: 'rl:api:strict:',
  },

  AUTH_OTP_REQUEST: {
    points: 5,
    duration: 3600,
    blockDuration: 3600,
    keyPrefix: 'rl:otp:req:',
  },

  AUTH_OTP_VERIFY: {
    points: 5,
    duration: 300,
    blockDuration: 300,
    keyPrefix: 'rl:otp:verify:',
  },

  AUTH_LOGIN: {
    points: 10,
    duration: 900,
    blockDuration: 900,
    keyPrefix: 'rl:login:',
  },

  AUTH_REFRESH: {
    points: 30,
    duration: 60,
    blockDuration: 60,
    keyPrefix: 'rl:refresh:',
  },

  AI_CHAT: {
    points: 20,
    duration: 60,
    blockDuration: 60,
    keyPrefix: 'rl:ai:chat:',
  },

  AI_CHAT_DAILY: {
    points: 100,
    duration: 86400,
    blockDuration: 3600,
    keyPrefix: 'rl:ai:daily:',
  },

  UPLOAD: {
    points: 10,
    duration: 60,
    blockDuration: 120,
    keyPrefix: 'rl:upload:',
  },

  NOTIFICATION_SEND: {
    points: 50,
    duration: 60,
    blockDuration: 60,
    keyPrefix: 'rl:notify:',
  },

  SEARCH: {
    points: 30,
    duration: 60,
    blockDuration: 30,
    keyPrefix: 'rl:search:',
  },

  AI_ANALYTICS: {
    points: 60,
    duration: 60,
    blockDuration: 60,
    keyPrefix: 'rl:ai:analytics:',
  },

  EXPORT: {
    points: 5,
    duration: 3600,
    blockDuration: 3600,
    keyPrefix: 'rl:export:',
  },
} as const;

export type RateLimitPresetName = keyof typeof RateLimitPresets;
