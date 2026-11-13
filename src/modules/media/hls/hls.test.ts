import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { MediaError } from '../core/media.errors.js';

import { buildHlsFfmpegArgs, buildMasterPlaylist, parseFfprobe, planLadder } from './hls.ladder.js';
import type { SourceInfo } from './hls.ladder.js';
import {
  assertSafePlaylistRef,
  assertWellFormedPlaylist,
  computePlaybackTtlSeconds,
  rewritePlaylist,
} from './hls.playlist.js';

const src = (w: number, h: number, over: Partial<SourceInfo> = {}): SourceInfo => ({
  width: w,
  height: h,
  fps: 30,
  hasAudio: true,
  durationSec: 60,
  ...over,
});
const labels = (s: SourceInfo): number[] => planLadder(s).map((r) => r.label);

describe('planLadder (never upscale)', () => {
  it('1080p → all four rungs', () => expect(labels(src(1920, 1080))).toEqual([240, 360, 480, 720]));

  it('720p → four, 480p → three, 360p → two, 240p → one', () => {
    expect(labels(src(1280, 720))).toEqual([240, 360, 480, 720]);
    expect(labels(src(854, 480))).toEqual([240, 360, 480]);
    expect(labels(src(640, 360))).toEqual([240, 360]);
    expect(labels(src(426, 240))).toEqual([240]);
  });

  it('sub-240p source yields one capped rendition at source size', () => {
    const rungs = planLadder(src(320, 180));
    expect(rungs).toHaveLength(1);
    expect(rungs[0]).toMatchObject({ sourceCapped: true, outWidth: 320, outHeight: 180 });
    expect(rungs[0]!.videoKbps).toBeLessThan(400);
  });

  it('uses the short side for portrait phone video', () => {
    const rungs = planLadder(src(720, 1280));
    expect(rungs.map((r) => r.label)).toEqual([240, 360, 480, 720]);
    const r720 = rungs.find((r) => r.label === 720)!;
    expect([r720.outWidth, r720.outHeight]).toEqual([720, 1280]);
    const r360 = rungs.find((r) => r.label === 360)!;
    expect([r360.outWidth, r360.outHeight]).toEqual([360, 640]);
  });

  it('always produces even dimensions', () => {
    for (const r of planLadder(src(1918, 1078))) {
      expect(r.outWidth % 2).toBe(0);
      expect(r.outHeight % 2).toBe(0);
    }
  });

  it('throws on missing dimensions', () => expect(() => planLadder(src(0, 0))).toThrow());
});

describe('buildHlsFfmpegArgs', () => {
  const rung = planLadder(src(854, 480)).find((r) => r.label === 360)!;

  it('produces H.264 + AAC, 4 s MPEG-TS VOD segments as an args array', () => {
    const a = buildHlsFfmpegArgs({ inputPath: '/t/in.mp4', outDir: '/t/360p', rung, hasAudio: true, sourceFps: 30 });
    const s = a.join(' ');
    expect(s).toContain('-c:v libx264');
    expect(s).toContain('-c:a aac');
    expect(s).toContain('-hls_time 4');
    expect(s).toContain('-hls_playlist_type vod');
    expect(s).toContain('-hls_segment_type mpegts');
    expect(s).toContain('scale=640:360');
    expect(a).toContain('/t/360p/seg_%05d.ts');
    expect(a.at(-1)).toBe('/t/360p/index.m3u8');
  });

  it('drops audio mapping for silent video and caps fps', () => {
    const a = buildHlsFfmpegArgs({ inputPath: 'i', outDir: 'o', rung, hasAudio: false, sourceFps: 60 });
    expect(a).toContain('-an');
    expect(a).not.toContain('0:a:0');
    expect(a.join(' ')).toContain('fps=30');
  });
});

describe('master playlist', () => {
  it('lists variants ascending with relative URIs and codec info', () => {
    const rungs = planLadder(src(1280, 720));
    const text = buildMasterPlaylist(
      [...rungs].reverse().map((r) => ({
        label: r.label,
        width: r.outWidth,
        height: r.outHeight,
        videoKbps: r.videoKbps,
        audioKbps: r.audioKbps,
        hasAudio: true,
        fps: 30,
      }))
    );
    const uris = text.split('\n').filter((l) => l.endsWith('.m3u8'));
    expect(uris).toEqual(['240p/index.m3u8', '360p/index.m3u8', '480p/index.m3u8', '720p/index.m3u8']);
    expect(text).toContain('RESOLUTION=1280x720');
    expect(text).toContain('CODECS="avc1.4d401f,mp4a.40.2"');
    expect(() => assertWellFormedPlaylist(text, 'master')).not.toThrow();
  });
});

describe('parseFfprobe', () => {
  it('applies rotation metadata (portrait phone clips)', () => {
    const p = parseFfprobe({
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          avg_frame_rate: '30000/1001',
          side_data_list: [{ rotation: -90 }],
        },
        { codec_type: 'audio', codec_name: 'aac' },
      ],
      format: { duration: '12.5', size: '1000' },
    });
    expect([p.width, p.height]).toEqual([1080, 1920]);
    expect(p.fps).toBeCloseTo(29.97, 2);
    expect(p).toMatchObject({ hasAudio: true, videoCodec: 'h264', audioCodec: 'aac', durationSec: 12.5, sizeBytes: 1000 });
  });

  it('rejects files without video', () => {
    expect(() => parseFfprobe({ streams: [{ codec_type: 'audio' }] })).toThrow();
  });
});

describe('playlist delivery', () => {
  it('TTL scales with duration inside bounds (not a fixed 5 minutes)', () => {
    expect(computePlaybackTtlSeconds(30)).toBe(15 * 60);
    expect(computePlaybackTtlSeconds(3600)).toBe(3600 * 1.5 + 300);
    expect(computePlaybackTtlSeconds(10 * 3600)).toBe(6 * 3600);
    expect(computePlaybackTtlSeconds(Number.NaN)).toBe(15 * 60);
  });

  it('rewrites variant and segment lines and URI attributes through the resolver', () => {
    const text = ['#EXTM3U', '#EXT-X-MAP:URI="init.mp4"', '#EXTINF:4.0,', 'seg_00000.ts', '#EXT-X-ENDLIST', ''].join('\n');
    const out = rewritePlaylist(text, ({ ref, isPlaylist }) => `https://x/${isPlaylist ? 'p' : 's'}/${ref}?sig=1`);
    expect(out).toContain('https://x/s/seg_00000.ts?sig=1');
    expect(out).toContain('URI="https://x/s/init.mp4?sig=1"');
    expect(out).toContain('#EXTINF:4.0,');
    expect(
      rewritePlaylist('#EXTM3U\n360p/index.m3u8\n', ({ ref, isPlaylist }) => `${String(isPlaylist)}:${ref}`)
    ).toContain('true:360p/index.m3u8');
  });

  it('refuses tampered playlists (traversal, absolute URLs, backslashes)', () => {
    for (const bad of ['../secret.ts', 'http://evil/x.ts', '/etc/passwd', 'a\\b.ts', 'a/../b.ts', 'seg 1.ts']) {
      expect(() => assertSafePlaylistRef(bad), bad).toThrow(MediaError);
      expect(() => rewritePlaylist(`#EXTM3U\n${bad}\n`, () => 'x'), bad).toThrow(MediaError);
    }
  });

  it('flags incomplete media playlists', () => {
    expect(() => assertWellFormedPlaylist('#EXTM3U\n#EXTINF:4,\nseg.ts\n', 'media')).toThrow(MediaError);
    expect(() => assertWellFormedPlaylist('nope', 'master')).toThrow(MediaError);
  });
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;

describe.skipIf(!hasFfmpeg)('real FFmpeg HLS output', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hls-test-'));
  const input = path.join(dir, 'in.mp4');
  const gen = spawnSync('ffmpeg', [
    '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440',
    '-t', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', input,
  ]);

  it('fixture generated', () => expect(gen.status).toBe(0));

  it('transcodes a 480p source to 240/360/480 only, with H.264+AAC and 4 s segments', () => {
    const probeOut = spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', input]);
    const probe = parseFfprobe(JSON.parse(probeOut.stdout.toString()));
    const rungs = planLadder(probe);
    expect(rungs.map((r) => r.label)).toEqual([240, 360, 480]);

    for (const r of rungs) {
      const out = path.join(dir, `${r.label}p`);
      mkdirSync(out, { recursive: true });
      const res = spawnSync(
        'ffmpeg',
        buildHlsFfmpegArgs({ inputPath: input, outDir: out, rung: r, hasAudio: probe.hasAudio, sourceFps: probe.fps })
      );
      expect(res.status, res.stderr.toString()).toBe(0);

      const playlist = readFileSync(path.join(out, 'index.m3u8'), 'utf8');
      assertWellFormedPlaylist(playlist, 'media');
      expect(playlist).toContain('#EXT-X-PLAYLIST-TYPE:VOD');
      expect(playlist).toContain('#EXT-X-TARGETDURATION:4');

      const segs = readdirSync(out).filter((f) => f.endsWith('.ts'));
      expect(segs.length).toBeGreaterThanOrEqual(3);
      const info = JSON.parse(
        spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', path.join(out, segs[0]!)]).stdout.toString()
      ) as { streams: Array<{ codec_name: string; codec_type: string; height?: number }> };
      expect(info.streams.map((s) => s.codec_name).sort()).toEqual(['aac', 'h264']);
      expect(info.streams.find((s) => s.codec_type === 'video')!.height).toBe(r.outHeight);
    }

    const master = buildMasterPlaylist(
      rungs.map((r) => ({
        label: r.label,
        width: r.outWidth,
        height: r.outHeight,
        videoKbps: r.videoKbps,
        audioKbps: r.audioKbps,
        hasAudio: true,
        fps: probe.fps,
      }))
    );
    writeFileSync(path.join(dir, 'master.m3u8'), master);
    expect(master).not.toContain('720p');
  }, 120_000);
});
