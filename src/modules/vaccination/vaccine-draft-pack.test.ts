import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseRulePack } from './rule.rules.js';

// Guards the shipped DRAFT vaccine pack: structural validity + the owner-specified cat schedule.
const root = process.cwd();
const raw = JSON.parse(readFileSync(resolve(root, 'prisma/seed-data/vaccine-draft-pack.json'), 'utf8')) as {
  catalog: { groups: Array<{ code: string }>; diseases: Array<{ code: string }>; links: Array<{ groupCode: string; diseaseCode: string }> };
};
const parsed = parseRulePack(raw);
const byCode = new Map(parsed.entries.map((e) => [e.ruleCode, e]));

describe('vaccine-draft-pack.json', () => {
  it('parses with no structural errors and every rule passes validation', () => {
    expect(parsed.errors).toEqual([]);
    for (const e of parsed.entries) expect(e.contentIssues, e.ruleCode).toEqual([]);
  });
  it('every rule references catalogued groups and diseases', () => {
    const groups = new Set(raw.catalog.groups.map((g) => g.code));
    const diseases = new Set(raw.catalog.diseases.map((d) => d.code));
    for (const e of parsed.entries) {
      expect(diseases.has(e.diseaseCode), `${e.ruleCode}:${e.diseaseCode}`).toBe(true);
      for (const g of e.content.groupCodes) expect(groups.has(g), `${e.ruleCode}:${g}`).toBe(true);
    }
  });
  it('every rule has a catalog link for each of its groups', () => {
    const links = new Set(raw.catalog.links.map((l) => `${l.groupCode}|${l.diseaseCode}`));
    for (const e of parsed.entries) for (const g of e.content.groupCodes) expect(links.has(`${g}|${e.diseaseCode}`), `${e.ruleCode}:${g}`).toBe(true);
  });
  it('cat core vaccine follows the owner schedule: 8 weeks, then two more 21 days apart', () => {
    const c = byCode.get('R_CAT_CORE')?.content;
    expect(c?.minAgeDays).toBe(56);
    expect(c?.doses.slice(0, 3).map((d) => d.offsetDays)).toEqual([null, 21, 21]);
  });
  it('cat rabies follows the owner schedule: 3 months, booster 1 month later', () => {
    const c = byCode.get('R_CAT_RABIES')?.content;
    expect(c?.minAgeDays).toBe(90);
    expect(c?.doses.slice(0, 2).map((d) => d.offsetDays)).toEqual([null, 30]);
  });
  it('goat and sheep rules exist and are scoped to goat/sheep groups only', () => {
    const small = [...byCode.values()].filter((e) => e.content.groupCodes.some((g) => g === 'GOAT' || g === 'SHEEP'));
    expect(small.length).toBeGreaterThanOrEqual(7);
    for (const e of small) expect(e.content.groupCodes.every((g) => g === 'GOAT' || g === 'SHEEP'), e.ruleCode).toBe(true);
    expect(byCode.get('R_GOAT_POX')?.content.groupCodes).toEqual(['GOAT']);
    expect(byCode.get('R_SHEEP_POX')?.content.groupCodes).toEqual(['SHEEP']);
  });
});
