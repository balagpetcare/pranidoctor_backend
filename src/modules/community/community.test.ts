import { describe, expect, it } from 'vitest';

import { decodeCursor, encodeCursor } from './community.shared.js';
import { splitAmount } from './courses.service.js';
import { interleave } from './home.service.js';
import { mediaToken, playbackTtlSeconds, verifyMediaToken } from './media.service.js';
import { isQuietHour, noticeText } from './notifications.service.js';
import { SETTING_DEFAULTS } from './settings.service.js';
import { tierFor, trimMaster } from './storage-tier.service.js';

const shape = (posts: number, sections: string[], rule = { everyN: 3, startAfter: 2 }, shown = 0, last = false): string =>
  interleave(Array.from({ length: posts }, () => 'p'), sections, rule, shown, last).map((x) => (x.type === 'post' ? '.' : x.section)).join('');

describe('home feed rhythm', () => {
  it('starts after the second post, then every third, in order and round again', () => {
    expect(shape(12, ['A', 'B', 'C'])).toBe('..A...B...C...A.');
  });
  it('keeps the rhythm across pages', () => {
    const whole = shape(12, ['A', 'B', 'C']);
    expect(shape(5, ['A', 'B', 'C']) + shape(7, ['A', 'B', 'C'], undefined, 5)).toBe(whole);
  });
  it('never repeats a lone section and shows every section on a quiet day', () => {
    expect(shape(9, ['A'])).toBe('..A.......');
    expect(shape(0, ['A', 'B'], undefined, 0, true)).toBe('AB');
    expect(shape(3, ['A', 'B', 'C'], undefined, 0, true)).toBe('..A.BC');
  });
});

describe('money', () => {
  it('splits what is left after the gateway fee and always adds up', () => {
    expect(splitAmount(500, 0, 60)).toEqual({ gatewayFeeBdt: 0, netBdt: 500, doctorShareBdt: 300, platformShareBdt: 200 });
    for (const amount of [1, 99, 333, 1999]) {
      const s = splitAmount(amount, 1.85, 60);
      expect(s.gatewayFeeBdt + s.doctorShareBdt + s.platformShareBdt).toBe(amount);
    }
  });
});

describe('media links', () => {
  const later = Math.floor(Date.now() / 1000) + 60;
  it('are bound to one file and expire', () => {
    const token = mediaToken('asset-one', later);
    expect(verifyMediaToken(token, 'asset-one')).toBe(true);
    expect(verifyMediaToken(token, 'asset-two')).toBe(false);
    expect(verifyMediaToken(`${token}x`, 'asset-one')).toBe(false);
    expect(verifyMediaToken(mediaToken('asset-one', later - 120), 'asset-one')).toBe(false);
  });
  it('last between 15 minutes and 6 hours', () => {
    expect([playbackTtlSeconds(30), playbackTtlSeconds(3600), playbackTtlSeconds(99_999)]).toEqual([900, 5400, 21_600]);
  });
});

describe('storage tiers', () => {
  const v = { recentViews: 0, likes: 0, lowWindowViews: 0, ageDays: 10 };
  it('follows the thresholds', () => {
    expect(tierFor({ ...v, recentViews: 500 }, SETTING_DEFAULTS)).toBe('HOT');
    expect(tierFor({ ...v, likes: 50, ageDays: 90 }, SETTING_DEFAULTS)).toBe('HOT');
    expect(tierFor(v, SETTING_DEFAULTS)).toBe('STANDARD');
    expect(tierFor({ ...v, ageDays: 60, lowWindowViews: 99 }, SETTING_DEFAULTS)).toBe('LOW');
    expect(tierFor({ ...v, ageDays: 60, lowWindowViews: 100 }, SETTING_DEFAULTS)).toBe('STANDARD');
  });
  it('removes only the high renditions from the playlist', () => {
    const master = ['#EXTM3U', ...[240, 360, 480, 720].flatMap((h) => [`#EXT-X-STREAM-INF:BANDWIDTH=${h}`, `${h}p/index.m3u8`]), ''].join('\n');
    expect(trimMaster(master)).toBe('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=240\n240p/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=360\n360p/index.m3u8\n');
  });
});

describe('notices', () => {
  it('group people in Bengali and stay quiet at night in Bangladesh', () => {
    expect(noticeText('POST_LIKE', 'রহিম', 13)).toBe('রহিম ও আরও ১২ জন আপনার পোস্টে লাইক দিয়েছেন।');
    expect(isQuietHour(new Date('2026-12-28T16:00:00Z'))).toBe(true); // 22:00
    expect(isQuietHour(new Date('2026-12-28T23:59:00Z'))).toBe(true); // 05:59
    expect(isQuietHour(new Date('2026-12-29T00:00:00Z'))).toBe(false); // 06:00
  });
});

it('cursor survives a round trip and rejects rubbish', () => {
  const c = { t: new Date('2026-12-28T10:00:00.123Z'), i: 'abc', n: 7 };
  expect(decodeCursor(encodeCursor(c))).toEqual(c);
  expect(decodeCursor('not-a-cursor')).toBeNull();
});
