# Media & upload operations (Prani Doctor)

Scope: Prani Doctor only. Never point this project at another project's MinIO/S3, Redis or database.

## 1. The 503 on `POST /api/mobile/partner/services/:id/images` (root cause)

Request path: `service-gallery.adapter.handleAddImage` -> `requirePartnerUser` -> `addOfferingImage` ->
`uploadFile` (storage-module) -> `ingestMobileUpload` -> S3 `PutObject` + `UploadedFile` row.

The 503 is produced by `uploadFile`'s storage gates, **before any file is touched**:

1. `.env` pointed `S3_ENDPOINT` / `MINIO_*` at `192.168.10.111:9000`. On the developer machine that port is
   published by a **different project's** MinIO container (`wpa-minio`), which rejects Prani's access key
   (`InvalidAccessKeyId`, HeadBucket 403).
2. The startup health probe failed, so `degradeStorageRuntime()` set `STORAGE_RUNTIME_DEGRADED=true`.
3. `getStorageEnv()` then returns `driver: 'disabled'`, so `uploadFile` answered `STORAGE_DISABLED` -> HTTP 503
   with the misleading text "uploads are disabled in this environment".
4. The degraded flag was **sticky** (only a restart cleared it) and exceptions in `uploadFile` were swallowed
   (`catch {}` -> generic `UPLOAD_FAILED`), so nothing in the logs said why.

The application code path itself was correct: with valid storage the same request returns 201 (see section 6).

### Code fixes
- `storage-recovery.ts`: degraded storage is re-probed (rate limited, 15 s) on upload and on `/health`, and the
  flag is lifted automatically when the bucket answers again (`recoverStorageRuntime()` in `storage.factory.ts`).
- `storage-module.ts`: real exceptions are logged (name/code/message only, never credentials) and classified:
  `STORAGE_AUTH_FAILED` (credentials rejected), `STORAGE_UNREACHABLE` (network/timeouts/5xx), `UPLOAD_FAILED`
  (anything else, e.g. DB). A boot-time degrade is reported with its real reason, not "uploads disabled".
- Health errors now carry the HTTP status (`... HTTP 403: access denied - check storage credentials`).
- Error maps in the gallery/partner-document services and `mobile-upload-handler` know the new codes.
- `GET /api/mobile/uploads/:id`: NID front/back are **no longer public**; private files are served to the owner
  (any partner-capable role, not only AI-technician module users) or an admin-panel session. Non-owners get 404.

## 2. Required configuration (you must do this - credentials are not touched by the code)

Prani needs **its own** MinIO/S3. In `.env`:

```
STORAGE_DRIVER=minio              # or s3
S3_ENDPOINT=http://<prani-minio-host>:<port>
S3_BUCKET=<bucket>                # created automatically on boot if the key may create buckets
S3_ACCESS_KEY / S3_SECRET_KEY     # + S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY / MINIO_ACCESS_KEY / MINIO_SECRET_KEY
S3_FORCE_PATH_STYLE=true
S3_PUBLIC_ENDPOINT=http://<address the PHONE can reach>   # signed URLs are handed to devices
MEDIA_STORAGE=s3                  # fail fast at boot when storage is unusable (recommended outside dev)
```

Start Prani's MinIO without colliding with anything already on 9000:

```
MINIO_ROOT_USER=<user> MINIO_ROOT_PASSWORD=<password> MINIO_HOST_PORT=19000 MINIO_CONSOLE_HOST_PORT=19001 \
  docker compose up -d --no-deps minio
```
(`minio-init` needs the `minio/mc` image; if it cannot be pulled the API creates the bucket itself on boot.)

## 3. Services

| Service | Command |
|---|---|
| Postgres + Redis + MinIO | `docker compose up -d postgres redis minio` |
| API (dev) | `npm run dev`  (prod: `npm run build && npm start`) |
| Worker (BullMQ: video/HLS, image jobs) | `npm run worker`  (prod: `docker compose up -d worker`) |
| Partner app | `cd pranidoctor_mobile && flutter run` |
| Customer app | `cd pranidoctor_user && flutter run` |

The worker needs Redis (`REDIS_ENABLED=true`) and `ffmpeg`/`ffprobe` on PATH (installed in `docker/Dockerfile`).

## 4. Proxy / limits
`deploy/nginx/pranidoctor.conf.example` now has an upload location (`client_max_body_size 100m`, request
buffering off, 180 s timeouts) for `/api/mobile/uploads*`, partner service images, partner documents, support
upload, profile, `/api/admin/uploads` and `/api/media`. nginx's default (1 MB) would reject every real camera photo.
Application limits: `UPLOAD_MAX_IMAGE_MB` (5), `UPLOAD_MAX_DOCUMENT_MB`, `UPLOAD_MAX_VIDEO_MB`.

## 5. Two upload paths (both persist to the same `UploadedFile` table)
- **Legacy multipart** `POST /api/mobile/partner/services/:id/images` (`file` field) - small images.
- **Central Media System** `/api/media/uploads` (init -> presigned PUT / multipart -> complete) then
  `POST /api/mobile/partner/services/:id/images` with JSON `{"uploadedFileId": "..."}` to attach it. Use
  purpose `SERVICE_OFFERING_IMAGE` (or `PARTNER_DOCUMENT`). `/api/media` now accepts the normal mobile JWT
  (previously only Redis-session foundation tokens, which the apps do not hold).

## 6. How this was verified (isolated; no shared infrastructure)
Disposable Postgres (pgvector), Redis and MinIO containers with generated credentials:

```
npx tsx scripts/dev/verify-storage-upload.ts          # bucket bootstrap + upload + DB row + object exists
npx tsx scripts/dev/e2e-partner-service-image.ts      # HTTP: auth, upload, retrieve, replace, remove, validation, NID privacy
npx tsx scripts/dev/e2e-central-media.ts              # HTTP: init/PUT/complete/link/retrieve/authorization/delete
npx tsx scripts/dev/e2e-storage-outage.ts             # run with MinIO stopped, then started
MEDIA_TEST_DATABASE_URL=<throwaway db whose name contains "test"> npx vitest run src/modules/media
```
Run them with `DATABASE_URL`, `S3_*`, `MINIO_*`, `REDIS_*` overridden to the disposable instances.
The integration suite TRUNCATEs tables and refuses to run unless the database name contains `test`.

## 7. Known gaps / not verified
- Real camera capture and permission prompts need a physical Android/iOS device (none available in the test run).
- Partner service replace needs a free slot (upload new first, then delete old) - at 6/6 the user must remove one first.
- Audio, PDF and video *previews in the apps* are only in the customer app's existing widgets; the partner app has
  the new image flow only.
