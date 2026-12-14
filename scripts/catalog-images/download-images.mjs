// Step 2 (run on your PC): downloads every image in data/product-images/image-urls.csv into data/product-images/files/.
//   node scripts/catalog-images/download-images.mjs              # all
//   node scripts/catalog-images/download-images.mjs --limit 50   # test run first
//   node scripts/catalog-images/download-images.mjs --host petzonebd.com
// Re-runnable: files that already exist are skipped, so an interrupted run just continues.
// Polite: 4 parallel requests, a short pause per request, retries with backoff. Results go to download-report.csv.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IMAGE_DIR } from './image-lib.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const LIMIT = Number(opt('--limit') ?? Infinity);
const HOST = opt('--host');
const CONCURRENCY = 4;
const RETRIES = 3;
const UA = 'Mozilla/5.0 (compatible; PraniDoctorCatalogSync/1.0; internal review copy)';

const csvPath = resolve(IMAGE_DIR, 'image-urls.csv');
const rows = readFileSync(csvPath, 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).map((line) => {
  const cells = [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"'));
  return { urlHash: cells[0], host: cells[1], ext: cells[2], sourceUrl: cells[3], localPath: cells[4] };
});

const reportPath = resolve(IMAGE_DIR, 'download-report.csv');
if (!existsSync(reportPath)) writeFileSync(reportPath, '﻿url_hash,host,status,http,bytes,error\n', 'utf8');
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

let todo = rows.filter((r) => !HOST || r.host === HOST);
const counts = { ok: 0, exists: 0, failed: 0 };

async function fetchOnce(url) {
  const origin = new URL(url).origin;
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8', Referer: origin + '/' },
    redirect: 'follow',
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { http: res.status });
  const type = res.headers.get('content-type') ?? '';
  if (!/^image\//.test(type) && !/octet-stream/.test(type)) throw Object.assign(new Error(`not an image: ${type}`), { http: res.status });
  return { buf: Buffer.from(await res.arrayBuffer()), http: res.status };
}

async function one(r) {
  const dest = resolve(IMAGE_DIR, r.localPath);
  if (existsSync(dest) && statSync(dest).size > 0) {
    counts.exists++;
    return;
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const { buf, http } = await fetchOnce(r.sourceUrl);
      if (buf.length < 500) throw new Error(`too small (${buf.length} bytes)`);
      const tmp = dest + '.part';
      writeFileSync(tmp, buf);
      renameSync(tmp, dest);
      appendFileSync(reportPath, [r.urlHash, r.host, 'OK', http, buf.length, ''].map(csvCell).join(',') + '\n', 'utf8');
      counts.ok++;
      return;
    } catch (e) {
      lastErr = e;
      if (e.http === 404 || e.http === 410) break; // gone for good, do not retry
      await new Promise((s) => setTimeout(s, 1000 * attempt * attempt));
    }
  }
  counts.failed++;
  appendFileSync(reportPath, [r.urlHash, r.host, 'FAILED', lastErr?.http ?? '', 0, lastErr?.message ?? 'unknown'].map(csvCell).join(',') + '\n', 'utf8');
}

mkdirSync(resolve(IMAGE_DIR, 'files'), { recursive: true });
todo = todo.slice(0, LIMIT);
console.log(`downloading ${todo.length} images (${CONCURRENCY} at a time)…`);
const started = Date.now();
let next = 0;
let done = 0;
async function worker() {
  while (next < todo.length) {
    const r = todo[next++];
    await one(r);
    await new Promise((s) => setTimeout(s, 250));
    done++;
    if (done % 200 === 0 || done === todo.length) {
      const sec = Math.round((Date.now() - started) / 1000);
      console.log(`${done}/${todo.length}  ok ${counts.ok}  already ${counts.exists}  failed ${counts.failed}  ${sec}s`);
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`finished: ok ${counts.ok}, already there ${counts.exists}, failed ${counts.failed}. Failures are in download-report.csv; re-run to retry them.`);
