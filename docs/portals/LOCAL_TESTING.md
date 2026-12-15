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

## Portal admin routes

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
