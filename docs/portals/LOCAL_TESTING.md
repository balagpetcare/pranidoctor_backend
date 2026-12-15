# Phase 3 local testing

## Backend

From `pranidoctor-backend`:

```powershell
npm run typecheck
npm run typecheck:legacy-lib
npm test
npx prisma validate
npx prisma generate
npm run db:migrate:deploy
```

The migration command must use the local database URL from `.env`. Verify its host is `127.0.0.1` or `localhost` without printing the URL. Do not run this against production or staging.

## Web

From `pranidoctor-web`:

```powershell
npm run typecheck
npm run build
git checkout -- next-env.d.ts
```

Before testing, run the local doctor from `pranidoctor-backend`:

```powershell
npm run portal:doctor
```

It prints only non-secret PASS/FAIL facts and fixes. Secret equality is checked by SHA-256 hash without printing either value. If checks fail, apply the exact fix shown, then rerun the doctor.

The development seed is available from the backend repository:

```powershell
$env:NODE_ENV = "development"
$env:PORTAL_DEV_SEED_PASSWORD = "choose-a-local-password-of-10-plus-chars"
npm run portal:dev-seed
```

This creates or updates one local demo member, `portal-demo@pranidoctor.local`, in four DEMO organizations: Medicine, Semen, Council, and Authority. The same member can sign in to each portal using the chosen local password and complete the configured OTP step. Each organization receives an AGGREGATE grant for its portal dataset. The password is never printed. The command refuses non-development environments.

For local mail inspection, set `EMAIL_PROVIDER=dev-outbox` with `NODE_ENV=development`. The outbox is memory-only, keeps at most 50 messages for 60 minutes, and is available to SUPER_ADMIN at `/api/admin/portal/dev-mail-outbox`. It is disabled in production and staging.


- `/admin/portal-overview`
- `/admin/organizations`
- `/admin/organizations/[orgId]`
- `/admin/semen-batches`
- `/admin/portal-audit`
- `/admin/unmatched-terms`
- `/admin/medicine/verification`
- `/admin/medicine/quality-reports`

The External Portals group preserves the existing routes while adding the aggregate overview entry. ADMIN and SUPER_ADMIN manage portal organizations; SUPPORT access remains read-only where an existing route permits it.

## Safety

Do not print database URLs, passwords, reset tokens, or mail credentials. The development mail outbox is not enabled by this pass; when implemented it must be memory-only and disabled outside local development.
