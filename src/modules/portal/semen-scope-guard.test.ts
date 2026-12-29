/**
 * Structural guard for the semen company portal.
 *
 * The tenant rule is only as good as its weakest file, so these checks fail on the shape of the code rather than
 * on a behaviour someone remembered to test:
 *
 *   1. anything in `src/modules/portal/` that touches a semen model must import the scoping helper — a new
 *      service cannot appear that queries semen rows without the tenant scope at hand;
 *   2. `.organizationId` / `.semenProviderId` never appear in a portal route file, because the organisation comes
 *      from the session, never from the URL, query string or body;
 *   3. route files stay thin enough that there is nowhere to put a query in the first place.
 *
 * The handful of files that predate this surface are listed in `LEGACY` with the reason each is exempt, and the
 * list is checked in both directions: a new offender fails, and so does an entry that no longer needs exempting.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORTAL_DIR = join(SRC, 'modules/portal');
const ROUTES_DIR = join(SRC, 'legacy/web/routes');

const SEMEN_MODEL_CALL =
  /\.(semenBull|semenBatch|companyBatchStock|companyStockMovement|companyTechnicianLink|stockIssue|semenChangeRequest|semenStockAlert)\.\w+\(/;

/** Files exempt from one or more checks, each with the reason. Anything not in here has to comply. */
const LEGACY: Record<string, string> = {
  'modules/portal/portal-data.service.ts':
    'pre-existing aggregate catalogue: reads APPROVED bulls filtered by the actor own semenProviderId, which is a provider scope rather than an organisation scope',
  'modules/portal/semen-admin.service.ts':
    'pre-existing admin plane (admin/semen/batches decision): the organisation is the target of an ADMIN-gated route, not a session',
  'legacy/web/routes/portal/semen/tickets/route.ts':
    'pre-existing route written before the thin-route rule: the handlers are one line each and call a service',
};

const read = (path: string): string => readFileSync(path, 'utf8');

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listFiles(full);
    return full.endsWith('.ts') ? [full] : [];
  });
}

const rel = (file: string): string => relative(SRC, file).replace(/\\/g, '/');

const portalFiles = listFiles(PORTAL_DIR).filter(
  (file) => !file.endsWith('.test.ts') && !file.endsWith('semen-portal.harness.ts'),
);
const portalRouteFiles = listFiles(join(ROUTES_DIR, 'portal/semen'));
const adminRouteFiles = listFiles(join(ROUTES_DIR, 'admin/semen-portal'));

const semenQueryFiles = portalFiles
  .filter((file) => !file.endsWith('semen-scope.ts'))
  .filter((file) => SEMEN_MODEL_CALL.test(read(file)))
  .map(rel);

describe('semen portal structural guard', () => {
  it('finds the files it is meant to check', () => {
    expect(portalFiles.length).toBeGreaterThan(10);
    expect(portalFiles.some((f) => f.endsWith('semen-scope.ts'))).toBe(true);
    expect(portalRouteFiles.length).toBeGreaterThan(20);
    expect(adminRouteFiles.length).toBeGreaterThan(10);
  });

  it('every portal file that touches a semen model imports the scoping helper', () => {
    const offenders = semenQueryFiles.filter(
      (file) => !LEGACY[file] && !/from '\.\/semen-scope\.js'/.test(read(join(SRC, file))),
    );
    expect(offenders, `these files query semen models without the tenant scope: ${offenders.join(', ')}`).toEqual([]);
  });

  it('keeps semen query code in semen-* services', () => {
    const offenders = semenQueryFiles.filter(
      (file) =>
        !LEGACY[file] &&
        !/semen-[a-z-]+\.service\.ts$/.test(file) &&
        !file.endsWith('semen-admin.service.ts'),
    );
    expect(offenders, `semen queries outside a semen service: ${offenders.join(', ')}`).toEqual([]);
  });

  it('never reads the organisation from a portal route file', () => {
    const offenders = portalRouteFiles
      .filter((file) => /organizationId|semenProviderId/.test(read(file)))
      .map(rel);
    expect(offenders, `route files must take the tenant from the session: ${offenders.join(', ')}`).toEqual([]);
  });

  it('keeps portal route files thin — no queries, no business logic', () => {
    const offenders = portalRouteFiles
      .concat(adminRouteFiles)
      .filter((file) => {
        const source = read(file);
        const lines = source.split('\n').filter((line) => line.trim().length > 0);
        return !LEGACY[rel(file)] && (lines.length > 4 || /getPrisma\(|prisma\./.test(source));
      })
      .map(rel);
    expect(offenders, `route files with logic in them: ${offenders.join(', ')}`).toEqual([]);
  });

  it('admin semen routes are namespaced away from the company plane', () => {
    for (const file of adminRouteFiles) {
      expect(read(file)).toMatch(/@auth\/compat\/admin-semen-portal\.adapter\.js/);
    }
  });

  it('keeps the legacy exemption list honest', () => {
    const offenders = new Set<string>([
      ...semenQueryFiles,
      ...portalRouteFiles.concat(adminRouteFiles).map(rel),
    ]);
    for (const file of Object.keys(LEGACY)) {
      expect(offenders.has(file), `${file} no longer needs its legacy exemption — remove it from LEGACY`).toBe(true);
      expect(statSync(join(SRC, file)).isFile(), `${file} is in LEGACY but does not exist`).toBe(true);
    }
    // Nothing pre-existing is exempt from the tenant rule except the two files named above.
    const exempt = Object.keys(LEGACY).filter((f) => f.startsWith('modules/'));
    expect(exempt.sort()).toEqual(['modules/portal/portal-data.service.ts', 'modules/portal/semen-admin.service.ts']);
  });
});
