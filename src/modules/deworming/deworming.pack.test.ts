import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseDewormRulePack } from './deworming.rules.js';

// Guards the shipped DRAFT pack: it must parse, pass validation and reference real groups.
const root = process.cwd();
const packPath = resolve(root, 'prisma/seed-data/deworming-draft-pack.json');
const catalogPath = resolve(root, 'prisma/seed-data/vaccination-catalog.json');

describe('deworming-draft-pack.json', () => {
  const raw = JSON.parse(readFileSync(packPath, 'utf8')) as { catalog: { targets: Array<{ code: string }> } };
  const parsed = parseDewormRulePack(raw);

  it('has no structural errors and every rule passes validation', () => {
    expect(parsed.errors).toEqual([]);
    expect(parsed.entries.length).toBeGreaterThan(0);
    for (const e of parsed.entries) expect(e.contentIssues, e.ruleCode).toEqual([]);
  });
  it('every rule targets a catalogued target and carries a source', () => {
    const targets = new Set(raw.catalog.targets.map((t) => t.code));
    for (const e of parsed.entries) {
      expect(targets.has(e.targetCode), e.ruleCode).toBe(true);
      expect(e.content.sourceNote?.length ?? 0, e.ruleCode).toBeGreaterThan(20);
    }
  });
  it.skipIf(!existsSync(catalogPath))('every group code exists in the vaccination catalog', () => {
    const cat = JSON.parse(readFileSync(catalogPath, 'utf8')) as { groups: Array<{ code: string }> };
    const groups = new Set(cat.groups.map((g) => g.code));
    for (const e of parsed.entries) for (const g of e.content.groupCodes) expect(groups.has(g), `${e.ruleCode}:${g}`).toBe(true);
  });
});
