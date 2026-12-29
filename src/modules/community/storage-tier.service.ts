import { DAY_MS, db } from './community.shared.js';
import { getSettings, type CommunitySettings } from './settings.service.js';
import { hlsMasterKey, originalKey } from '../media/core/media.keys.js';
import { getStorage } from '../media/storage/index.js';
import { isMultipartCapable, type MultipartCapableStorage } from '../media/storage/interfaces/multipart-storage.interface.js';


export type Tier = 'HOT' | 'STANDARD' | 'LOW';
export function tierFor(v: { recentViews: number; likes: number; lowWindowViews: number; ageDays: number }, s: CommunitySettings): Tier {
  if (v.recentViews >= s.popularViews || v.likes >= s.popularLikes) return 'HOT';
  if (v.ageDays >= s.lowTierDays && v.lowWindowViews < s.lowTierViews) return 'LOW';
  return 'STANDARD';
}
/** Drops the 480p/720p entries from a master playlist; 240p and 360p stay playable. */
export function trimMaster(master: string, keepMax = 360): string {
  const lines = master.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const next = lines[i + 1];
    if (lines[i]!.startsWith('#EXT-X-STREAM-INF') && next && Number.parseInt(next, 10) > keepMax) i += 1;
    else out.push(lines[i]!);
  }
  return out.join('\n');
}

async function read(storage: MultipartCapableStorage, key: string): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of await storage.getObjectStream(key)) chunks.push(Buffer.from(c as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Daily. Recomputes tiers always; deletes files only while `mediaTieringEnabled` is on, because a deleted
 * rendition or original cannot be brought back. Only videos the community itself registered are touched.
 */
export async function runStorageTiering(now = new Date(), storageOverride?: MultipartCapableStorage): Promise<{ demoted: number; originals: number }> {
  const settings = await getSettings();
  const raw = storageOverride ?? (settings.mediaTieringEnabled ? getStorage() : null);
  const storage = raw && settings.mediaTieringEnabled && isMultipartCapable(raw) ? raw : null;
  const since = (days: number): Date => new Date(now.getTime() - days * DAY_MS);
  const result = { demoted: 0, originals: 0 };
  let after = '';
  for (;;) {
    const rows = await db().communityMediaAsset.findMany({ where: { kind: 'VIDEO', status: 'READY', id: { gt: after } }, orderBy: { id: 'asc' }, take: 200 });
    if (!rows.length) return result;
    after = rows.at(-1)!.id;
    for (const a of rows) {
      const views = async (days: number): Promise<number> => (await db().communityMediaView.aggregate({ where: { mediaAssetId: a.id, day: { gte: since(days) } }, _sum: { views: true } }))._sum.views ?? 0;
      const likes = await db().communityReaction.count({ where: { post: { media: { some: { mediaAssetId: a.id } } } } });
      const recentViews = await views(settings.popularDays);
      const done = a.processedAt ?? a.createdAt;
      const wanted = tierFor({ recentViews, likes, lowWindowViews: await views(settings.lowTierDays), ageDays: (now.getTime() - done.getTime()) / DAY_MS }, settings);
      let tier: Tier = a.tier === 'LOW' ? 'LOW' : wanted === 'LOW' ? a.tier : wanted;
      if (storage && wanted === 'LOW' && a.tier !== 'LOW') {
        // The playlist is cut first: a viewer must never be pointed at a file that is already gone.
        const master = hlsMasterKey(a.id);
        const body = trimMaster(await read(storage, master));
        await storage.putObject({ key: master, body: Buffer.from(body), contentType: 'application/vnd.apple.mpegurl' });
        const high = (await storage.listKeys(`media/${a.id}/hls/`)).filter((k) => Number.parseInt(k.split('/hls/')[1] ?? '0', 10) > 360);
        if (high.length) await storage.deleteObjects(high);
        await db().mediaVariant.deleteMany({ where: { assetId: a.id, kind: 'HLS_RENDITION', label: { in: ['480p', '720p'] } } });
        tier = 'LOW';
        result.demoted += 1;
      }
      let sourceDeletedAt = a.sourceDeletedAt;
      if (storage && !sourceDeletedAt && done <= since(settings.originalRetentionDays)) {
        const prefix = originalKey(a.id, 'mp4').replace(/[^/]+$/, '');
        const keys = await storage.listKeys(prefix);
        if (keys.length) await storage.deleteObjects(keys);
        sourceDeletedAt = now;
        result.originals += 1;
      }
      await db().communityMediaAsset.update({ where: { id: a.id }, data: { tier, views30d: recentViews, likesTotal: likes, sourceDeletedAt } });
    }
  }
}
