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
