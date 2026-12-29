import { expect, it } from 'vitest';
import { compareLegacyRoutePaths } from './route-registry.js';

it('keeps notification settings and read-all ahead of notification ids', () => {
  const paths = ['/api/mobile/partner/notifications/:id', '/api/mobile/partner/notifications/read-all',
    '/api/mobile/notifications/settings', '/api/mobile/notifications/:id'];
  paths.sort(compareLegacyRoutePaths);
  expect(paths.indexOf('/api/mobile/partner/notifications/read-all'))
    .toBeLessThan(paths.indexOf('/api/mobile/partner/notifications/:id'));
  expect(paths.indexOf('/api/mobile/notifications/settings'))
    .toBeLessThan(paths.indexOf('/api/mobile/notifications/:id'));
});

/**
 * The bull register's provider/breed dropdown is `/semen-portal/bulls/options`, one segment shorter than the bull
 * detail route `/semen-portal/bulls/:bullId` and therefore sorted first. When it is not — a running process whose
 * route table predates the options file — `options` is answered by the detail handler, which 404s "Bull not found",
 * and the admin bull form reports that as the bull itself being missing. Pinned here so the ordering is a test and
 * not a property of when the server happened to boot.
 */
it('keeps the bull register options route ahead of the bull id route', () => {
  const paths = ['/api/admin/semen-portal/bulls/:bullId/dossier', '/api/admin/semen-portal/bulls/:bullId',
    '/api/admin/semen-portal/bulls/options'];
  paths.sort(compareLegacyRoutePaths);
  expect(paths.indexOf('/api/admin/semen-portal/bulls/options'))
    .toBeLessThan(paths.indexOf('/api/admin/semen-portal/bulls/:bullId'));
  // The deepest route is matched first so `:bullId/dossier` is never swallowed by `:bullId` either.
  expect(paths.indexOf('/api/admin/semen-portal/bulls/:bullId/dossier'))
    .toBeLessThan(paths.indexOf('/api/admin/semen-portal/bulls/:bullId'));
});
