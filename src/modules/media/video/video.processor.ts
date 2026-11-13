import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readdirSync, rmSync, statSync, createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { checkVideoDuration, serviceVideoMaxSeconds } from '../../partner-auth/service-catalog.rules.js';
import { hlsMasterKey, hlsSegmentKey, hlsVariantPlaylistKey, posterKey } from '../core/media.keys.js';
import { buildHlsFfmpegArgs, buildMasterPlaylist, parseFfprobe, planLadder } from '../hls/hls.ladder.js';
import type { PlannedRung, ProbeJson } from '../hls/hls.ladder.js';
import type { MediaReadStore } from '../media.read.store.js';
import type { MultipartCapableStorage } from '../storage/interfaces/multipart-storage.interface.js';

export interface VideoProcessorDeps {
  storage: MultipartCapableStorage;
  reads: MediaReadStore;
  ffmpegPath: string;
  ffprobePath: string;
  /** Hard ceiling for one FFmpeg invocation. */
  ffmpegTimeoutMs: number;
  workRoot?: string;
}

export interface VideoJobData {
  assetId: string;
  attempt?: number;
  /** Set when BullMQ will not retry any more; the asset is then marked FAILED. */
  final?: boolean;
}

const HLS_PLAYLIST_TYPE = 'application/vnd.apple.mpegurl';
const SEGMENT_TYPE = 'video/mp2t';

function run(bin: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // argv array only; no shell, so no injection through file names
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => {
      // keep only the tail; FFmpeg is chatty
      stderr = (stderr + d.toString()).slice(-4000);
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${bin} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${bin} exited ${code}: ${stderr.slice(-800)}`));
    });
  });
}

async function downloadTo(storage: MultipartCapableStorage, key: string, path: string): Promise<void> {
  const src = await storage.getObjectStream(key);
  await pipeline(src, createWriteStream(path));
}

function listFiles(dir: string): string[] {
  return readdirSync(dir).filter((f) => !f.startsWith('.'));
}

async function uploadFile(storage: MultipartCapableStorage, key: string, path: string, contentType: string): Promise<void> {
  const size = statSync(path).size;
  await storage.putObjectStream({
    key,
    body: createReadStream(path),
    contentType,
    contentLength: size,
    cacheControl: key.endsWith('.m3u8') ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
}

/**
 * Processes one uploaded video: probe, HLS ladder (240/360/480/720, never upscaled), poster,
 * upload of derived objects, and a READY transition. The original object is never modified.
 */
export async function processVideoAsset(data: VideoJobData, deps: VideoProcessorDeps): Promise<{ rungs: number[] }> {
  const asset = await deps.reads.getAsset(data.assetId);
  if (!asset || asset.deletedAt) return { rungs: [] };
  if (asset.kind !== 'VIDEO') throw new Error('Asset is not a video');
  if (asset.status === 'READY') return { rungs: [] };

  await deps.reads.setProcessing(asset.id, 'PROCESSING', { progress: 0, error: null });

  const root = join(deps.workRoot ?? tmpdir(), `media-${asset.id}-${Date.now()}`);
  mkdirSync(root, { recursive: true });
  try {
    const ext = asset.originalKey.split('.').pop() ?? 'bin';
    const source = join(root, `source.${ext}`);
    await downloadTo(deps.storage, asset.originalKey, source);

    const probe = await run(
      deps.ffprobePath,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', source],
      60_000,
    );
    const info = parseFfprobe(JSON.parse(probe.stdout) as ProbeJson);
    if (asset.purpose === 'SERVICE_OFFERING_VIDEO') {
      // Reject over-long clips before spending CPU on transcoding. Not retried: the file itself is the problem.
      const bad = checkVideoDuration(info.durationSec, serviceVideoMaxSeconds());
      if (bad) {
        await deps.reads.setProcessing(asset.id, 'FAILED', {
          error: bad,
          progress: 0,
          durationMs: Number.isFinite(info.durationSec) ? Math.round(info.durationSec * 1000) : null,
        });
        return { rungs: [] };
      }
    }
    const rungs: PlannedRung[] = planLadder(info);
    await deps.reads.setProcessing(asset.id, 'PROCESSING', { progress: 10 });

    const hlsRoot = join(root, 'hls');
    const variants: Array<{ label: number; width: number; height: number; videoKbps: number; audioKbps: number; hasAudio: boolean; fps: number }> = [];

    for (const [i, rung] of rungs.entries()) {
      const outDir = join(hlsRoot, `${rung.label}p`);
      mkdirSync(outDir, { recursive: true });
      const args = buildHlsFfmpegArgs({
        inputPath: source,
        outDir,
        rung,
        hasAudio: info.hasAudio,
        sourceFps: info.fps,
      });
      await run(deps.ffmpegPath, args, deps.ffmpegTimeoutMs);

      let segmentCount = 0;
      for (const f of listFiles(outDir)) {
        if (f === 'index.m3u8') {
          await uploadFile(deps.storage, hlsVariantPlaylistKey(asset.id, rung.label), join(outDir, f), HLS_PLAYLIST_TYPE);
        } else if (/^seg_\d{5}\.ts$/.test(f)) {
          segmentCount += 1;
          await uploadFile(deps.storage, hlsSegmentKey(asset.id, rung.label, f), join(outDir, f), SEGMENT_TYPE);
        }
      }
      const bytes = listFiles(outDir).reduce((a, f) => a + statSync(join(outDir, f)).size, 0);
      await deps.reads.upsertVariant(asset.id, {
        kind: 'HLS_RENDITION',
        label: `${rung.label}p`,
        key: hlsVariantPlaylistKey(asset.id, rung.label),
        width: rung.outWidth,
        height: rung.outHeight,
        bitrateKbps: rung.videoKbps,
        sizeBytes: bytes,
        segmentCount,
      });
      variants.push({
        label: rung.label,
        width: rung.outWidth,
        height: rung.outHeight,
        videoKbps: rung.videoKbps,
        audioKbps: rung.audioKbps,
        hasAudio: info.hasAudio,
        fps: info.fps,
      });
      await deps.reads.setProcessing(asset.id, 'PROCESSING', { progress: 10 + Math.round(((i + 1) / rungs.length) * 75) });
    }

    await deps.storage.putObjectStream({
      key: hlsMasterKey(asset.id),
      body: Buffer.from(buildMasterPlaylist(variants), 'utf8'),
      contentType: HLS_PLAYLIST_TYPE,
      contentLength: Buffer.byteLength(buildMasterPlaylist(variants), 'utf8'),
      cacheControl: 'no-cache',
    });

    // Poster frame at 1 s (or 0 s for very short clips); never upscaled, capped at 720 wide.
    const posterPath = join(root, 'poster.jpg');
    const seek = info.durationSec > 2 ? '1' : '0';
    await run(
      deps.ffmpegPath,
      ['-hide_banner', '-nostdin', '-y', '-ss', seek, '-i', source, '-frames:v', '1', '-vf', 'scale=min(720\\,iw):-2', '-q:v', '4', posterPath],
      60_000,
    );
    await uploadFile(deps.storage, posterKey(asset.id), posterPath, 'image/jpeg');
    await deps.reads.upsertVariant(asset.id, { kind: 'POSTER', label: 'poster', key: posterKey(asset.id) });

    await deps.reads.setProcessing(asset.id, 'READY', {
      progress: 100,
      error: null,
      hlsMasterKey: hlsMasterKey(asset.id),
      posterKey: posterKey(asset.id),
      durationMs: Math.round(info.durationSec * 1000),
      width: info.width,
      height: info.height,
    });
    return { rungs: rungs.map((r) => r.label) };
  } catch (err) {
    if (data.final) {
      const msg = err instanceof Error ? err.message : 'processing failed';
      await deps.reads.setProcessing(asset.id, 'FAILED', { error: msg.slice(0, 900) });
    }
    throw err;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
