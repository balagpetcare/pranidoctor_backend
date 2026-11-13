/**
 * Adaptive-bitrate ladder planning + FFmpeg argument building (no shell, args array only).
 * Rung labels follow the SHORT side of the video so portrait phone clips get a sensible ladder.
 * Rungs larger than the source are never produced.
 */
export interface HlsRung {
  /** Short-side label, e.g. 360 → "360p". */
  label: number;
  videoKbps: number;
  audioKbps: number;
}

export const HLS_RUNGS: readonly HlsRung[] = [
  { label: 240, videoKbps: 400, audioKbps: 64 },
  { label: 360, videoKbps: 800, audioKbps: 96 },
  { label: 480, videoKbps: 1400, audioKbps: 128 },
  { label: 720, videoKbps: 2800, audioKbps: 128 },
];

export const HLS_SEGMENT_SECONDS = 4;
export const HLS_VIDEO_CODEC_TAG = 'avc1.4d401f'; // H.264 Main @ L3.1
export const HLS_AUDIO_CODEC_TAG = 'mp4a.40.2'; // AAC-LC
export const HLS_MAX_FPS = 30;

export interface SourceInfo {
  /** Display dimensions (rotation already applied). */
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  durationSec: number;
}

export interface PlannedRung extends HlsRung {
  outWidth: number;
  outHeight: number;
  /** True when the output is capped below the 240p rung because the source is smaller. */
  sourceCapped: boolean;
}

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

function dimsFor(src: SourceInfo, label: number): { w: number; h: number } {
  const portrait = src.height > src.width;
  const short = Math.min(src.width, src.height);
  if (label >= short) return { w: even(src.width), h: even(src.height) };
  return portrait
    ? { w: even(label), h: even((src.height * label) / src.width) }
    : { w: even((src.width * label) / src.height), h: even(label) };
}

export function planLadder(src: SourceInfo): PlannedRung[] {
  if (!(src.width > 0 && src.height > 0)) throw new Error('Source has no usable video dimensions');
  const short = Math.min(src.width, src.height);
  const rungs = HLS_RUNGS.filter((r) => r.label <= short);

  if (rungs.length === 0) {
    // Smaller than 240p: one rendition at source size, bitrate scaled down — never upscale.
    const base = HLS_RUNGS[0] as HlsRung;
    const ratio = (short * short) / (base.label * base.label);
    const d = dimsFor(src, short);
    return [
      {
        label: even(short),
        videoKbps: Math.max(100, Math.round(base.videoKbps * ratio)),
        audioKbps: 48,
        outWidth: d.w,
        outHeight: d.h,
        sourceCapped: true,
      },
    ];
  }
  return rungs.map((r) => {
    const d = dimsFor(src, r.label);
    return { ...r, outWidth: d.w, outHeight: d.h, sourceCapped: false };
  });
}

export interface FfmpegHlsArgsInput {
  inputPath: string;
  outDir: string;
  rung: PlannedRung;
  hasAudio: boolean;
  sourceFps: number;
  segmentSeconds?: number;
}

export function buildHlsFfmpegArgs(i: FfmpegHlsArgsInput): string[] {
  const seg = i.segmentSeconds ?? HLS_SEGMENT_SECONDS;
  const v = i.rung.videoKbps;
  const filters = [`scale=${i.rung.outWidth}:${i.rung.outHeight}:flags=bicubic`];
  if (i.sourceFps > HLS_MAX_FPS + 0.5) filters.push(`fps=${HLS_MAX_FPS}`);

  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i',
    i.inputPath,
    '-map',
    '0:v:0',
    ...(i.hasAudio ? ['-map', '0:a:0'] : []),
    '-vf',
    filters.join(','),
    '-c:v',
    'libx264',
    '-profile:v',
    'main',
    '-level',
    '3.1',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-b:v',
    `${v}k`,
    '-maxrate',
    `${Math.round(v * 1.1)}k`,
    '-bufsize',
    `${v * 2}k`,
    '-force_key_frames',
    `expr:gte(t,n_forced*${seg})`,
    '-sc_threshold',
    '0',
    ...(i.hasAudio
      ? ['-c:a', 'aac', '-b:a', `${i.rung.audioKbps}k`, '-ac', '2', '-ar', '44100']
      : ['-an']),
    '-f',
    'hls',
    '-hls_time',
    String(seg),
    '-hls_playlist_type',
    'vod',
    '-hls_segment_type',
    'mpegts',
    '-hls_flags',
    'independent_segments',
    '-hls_segment_filename',
    `${i.outDir}/seg_%05d.ts`,
    `${i.outDir}/index.m3u8`,
  ];
  return args;
}

export interface MasterVariant {
  label: number;
  width: number;
  height: number;
  videoKbps: number;
  audioKbps: number;
  hasAudio: boolean;
  fps: number;
}

/** Master playlist; variant URIs are relative (`360p/index.m3u8`) and rewritten at delivery time. */
export function buildMasterPlaylist(variants: readonly MasterVariant[]): string {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS'];
  [...variants]
    .sort((a, b) => a.videoKbps - b.videoKbps)
    .forEach((v) => {
      const audio = v.hasAudio ? v.audioKbps : 0;
      const peak = Math.round((v.videoKbps * 1.1 + audio) * 1000);
      const avg = Math.round((v.videoKbps + audio) * 1000);
      const codecs = v.hasAudio ? `${HLS_VIDEO_CODEC_TAG},${HLS_AUDIO_CODEC_TAG}` : HLS_VIDEO_CODEC_TAG;
      const fps = Math.min(HLS_MAX_FPS, Math.max(1, v.fps)).toFixed(3);
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${peak},AVERAGE-BANDWIDTH=${avg},RESOLUTION=${v.width}x${v.height},CODECS="${codecs}",FRAME-RATE=${fps}`,
        `${v.label}p/index.m3u8`
      );
    });
  return `${lines.join('\n')}\n`;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  tags?: { rotate?: string };
  side_data_list?: Array<{ rotation?: number }>;
}
export interface ProbeJson {
  streams?: ProbeStream[];
  format?: { duration?: string; size?: string; bit_rate?: string; format_name?: string };
}
export interface ProbedMedia extends SourceInfo {
  videoCodec: string | null;
  audioCodec: string | null;
  sizeBytes: number | null;
  bitRate: number | null;
}

function parseRate(raw: string | undefined): number {
  if (!raw) return 0;
  const [n, d] = raw.split('/').map(Number);
  if (!n || !d) return 0;
  return n / d;
}

export function parseFfprobe(json: ProbeJson): ProbedMedia {
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  if (!video || !video.width || !video.height) throw new Error('No video stream found');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const rot = Math.abs(
    Number(video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0)
  );
  const swap = rot === 90 || rot === 270;
  const duration = Number(json.format?.duration ?? video.duration ?? 0);
  const fps = parseRate(video.avg_frame_rate) || parseRate(video.r_frame_rate) || 30;
  return {
    width: swap ? video.height : video.width,
    height: swap ? video.width : video.height,
    fps,
    hasAudio: Boolean(audio),
    durationSec: Number.isFinite(duration) ? duration : 0,
    videoCodec: video.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    sizeBytes: json.format?.size ? Number(json.format.size) : null,
    bitRate: json.format?.bit_rate ? Number(json.format.bit_rate) : null,
  };
}
