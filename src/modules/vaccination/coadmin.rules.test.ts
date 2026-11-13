import { describe, expect, it } from 'vitest';

import { groupIntoVisits, pairState, type CoAdminRuleRow } from './coadmin.rules.js';

const rules: CoAdminRuleRow[] = [
  { diseaseCodeA: 'A', diseaseCodeB: 'B', groupCode: null, state: 'ALLOWED_SAME_VISIT', conditionsBn: null },
  { diseaseCodeA: 'A', diseaseCodeB: 'C', groupCode: null, state: 'ALLOWED_WITH_CONDITIONS', conditionsBn: 'আলাদা স্থানে' },
  { diseaseCodeA: 'B', diseaseCodeB: 'C', groupCode: null, state: 'SEPARATE_VISIT_REQUIRED', conditionsBn: null },
  { diseaseCodeA: 'A', diseaseCodeB: 'B', groupCode: 'G2', state: 'DO_NOT_COADMINISTER', conditionsBn: null },
];

describe('pairState', () => {
  it('is order independent, group-specific wins, unknown is EVIDENCE_INSUFFICIENT', () => {
    expect(pairState(rules, 'B', 'A', 'G1').state).toBe('ALLOWED_SAME_VISIT');
    expect(pairState(rules, 'A', 'B', 'G2').state).toBe('DO_NOT_COADMINISTER');
    expect(pairState(rules, 'A', 'Z', 'G1').state).toBe('EVIDENCE_INSUFFICIENT');
  });
});

describe('groupIntoVisits', () => {
  const day = '2026-11-09';
  it('merges only fully-allowed same-day items and collects conditions', () => {
    const v = groupIntoVisits(
      [
        { key: 'i1', diseaseCode: 'A', dueOnKey: day },
        { key: 'i2', diseaseCode: 'B', dueOnKey: day },
      ],
      rules,
      'G1',
    );
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ itemKeys: ['i1', 'i2'], needsScheduling: false });
  });
  it('splits when any pair is not allowed and flags scheduling', () => {
    const v = groupIntoVisits(
      [
        { key: 'i1', diseaseCode: 'A', dueOnKey: day },
        { key: 'i2', diseaseCode: 'B', dueOnKey: day },
        { key: 'i3', diseaseCode: 'C', dueOnKey: day },
      ],
      rules,
      'G1',
    );
    expect(v.map((x) => x.itemKeys)).toEqual([['i1', 'i2'], ['i3']]);
    expect(v[1]?.needsScheduling).toBe(true);
  });
  it('unknown pairs are never combined; different days never merge', () => {
    expect(groupIntoVisits([{ key: 'i1', diseaseCode: 'A', dueOnKey: day }, { key: 'i2', diseaseCode: 'Z', dueOnKey: day }], rules, 'G1')).toHaveLength(2);
    const v = groupIntoVisits([{ key: 'i1', diseaseCode: 'A', dueOnKey: day }, { key: 'i2', diseaseCode: 'B', dueOnKey: '2026-11-10' }], rules, 'G1');
    expect(v).toHaveLength(2);
    expect(v.every((x) => !x.needsScheduling)).toBe(true);
  });
  it('conditions from ALLOWED_WITH_CONDITIONS are carried', () => {
    const v = groupIntoVisits([{ key: 'i1', diseaseCode: 'A', dueOnKey: day }, { key: 'i2', diseaseCode: 'C', dueOnKey: day }], rules, 'G1');
    expect(v[0]?.conditionsBn).toEqual(['আলাদা স্থানে']);
  });
});
