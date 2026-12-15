import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const spec = JSON.parse(readFileSync(resolve(backendRoot, 'openapi.json'), 'utf8')) as { paths: Record<string, Record<string, unknown>> };
const mountedRouteFiles = ['src/modules/semen-stock/semen-stock.routes.ts'];

describe('semen stock OpenAPI coverage', () => {
  it('documents every mounted semen-stock route and method', () => {
    const source = mountedRouteFiles.map((file) => readFileSync(resolve(backendRoot, file), 'utf8')).join('\n');
    const expected = [
      ['/api/semen-stock/inventory/{inventoryId}/movements', 'post'],
      ['/api/semen-stock/inventory/{inventoryId}/movements', 'get'],
      ['/api/semen-stock/inventory/{inventoryId}', 'get'],
      ['/api/semen-stock/admin/inventory/{inventoryId}/corrections', 'post'],
    ] as const;
    for (const [path, method] of expected) {
      expect(source).toContain(path.endsWith('/movements') ? "'/inventory/:inventoryId/movements'" : path.includes('/admin/') ? "'/admin/inventory/:inventoryId/corrections'" : "'/inventory/:inventoryId'");
      expect(spec.paths[path]?.[method]).toBeDefined();
    }
  });
});
