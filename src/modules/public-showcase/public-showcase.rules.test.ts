import { describe, expect, it } from 'vitest';

import {
  blockerArraySql,
  blockerMessages,
  guideRules,
  passAllRulesSql,
  rulesFor,
  showcaseTypes,
  sourceBlockerArraySql,
  type BlockerCode,
} from './public-showcase.rules.js';

/** `Prisma.Sql` carries its fragments in `values`; that is where the codes land. */
const fragments = (sql: unknown): unknown[] => (sql as { values: unknown[] }).values;

const codesOf = (type: (typeof showcaseTypes)[number], locale: 'bn' | 'en' = 'bn'): BlockerCode[] =>
  rulesFor(type, locale).map((rule) => rule.code);

describe('publication rules', () => {
  it('uses a unique code per rule within each type', () => {
    for (const type of showcaseTypes) {
      const codes = codesOf(type);
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it('explains every code and files it under exactly one group', () => {
    const used = new Set(showcaseTypes.flatMap((type) => codesOf(type)));
    for (const type of showcaseTypes) {
      for (const rule of rulesFor(type, 'bn')) {
        expect(blockerMessages[rule.code]).toBeTruthy();
        expect(['listing', 'source']).toContain(rule.group);
      }
    }
    // A message nobody can trigger is dead copy; a trigger without copy is a blank cell.
    expect([...used].sort()).toEqual(Object.keys(blockerMessages).sort());
  });

  it('keeps the publish-action codes apart from the record codes', () => {
    for (const type of showcaseTypes) {
      const source = rulesFor(type, 'bn').filter((rule) => rule.group === 'source').map((rule) => rule.code);
      const all = rulesFor(type, 'bn').map((rule) => rule.code);
      expect(all.length).toBeGreaterThan(source.length);
      // Publishing always has something to fix in the listing row, otherwise the
      // publish button would be pointless.
      expect(all.length - source.length).toBeGreaterThan(0);
    }
  });

  it('lists the failing codes in the blocker array and only record codes in the source array', () => {
    for (const type of showcaseTypes) {
      const rules = rulesFor(type, 'bn');
      const blockers = fragments(blockerArraySql(rules));
      const sourceBlockers = fragments(sourceBlockerArraySql(rules));
      for (const rule of rules) {
        expect(blockers).toContain(rule.code);
      }
      for (const rule of rules.filter((r) => r.group === 'source')) {
        expect(sourceBlockers).toContain(rule.code);
      }
      for (const rule of rules.filter((r) => r.group === 'listing')) {
        expect(sourceBlockers).not.toContain(rule.code);
      }
    }
  });

  it('builds the public predicate from the same rules the blocker array negates', () => {
    for (const type of showcaseTypes) {
      const rules = rulesFor(type, 'bn');
      const predicate = fragments(passAllRulesSql(rules));
      // No codes in the WHERE clause: it carries only the rule parameters.
      for (const rule of rules) {
        expect(predicate).not.toContain(rule.code);
      }
      const parameterCount = rules.reduce((total, rule) => total + fragments(rule.sql).length, 0);
      expect(predicate).toHaveLength(parameterCount);
    }
  });

  it('scopes the guide edition rule to the requested locale', () => {
    const bn = guideRules('bn');
    expect(fragments(bn.find((rule) => rule.code === 'GUIDE_LISTING_LOCALE_MISMATCH')!.sql)).toEqual(['bn']);
    const en = guideRules('en');
    expect(fragments(en.find((rule) => rule.code === 'GUIDE_LISTING_LOCALE_MISMATCH')!.sql)).toEqual(['en']);
  });

  it('does not report an unreviewed guide as edited since review', () => {
    // With no publication row the review date is NULL; a plain `updatedAt <= reviewedAt`
    // would evaluate to NULL and mark every new guide as a source blocker.
    const rule = guideRules('bn').find((r) => r.code === 'POST_UPDATED_SINCE_REVIEW')!;
    const text = (rule.sql as unknown as { strings: string[] }).strings.join('?');
    expect(text).toContain('l.id IS NULL OR');
  });
});
