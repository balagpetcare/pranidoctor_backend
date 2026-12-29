import { describe, expect, it } from 'vitest';

import { buildCoverageMatcher, indexRowsFor, matchGeographyIds } from './partner-coverage-index.js';

type Node = {
  id: string;
  type: string;
  parentId: string | null;
  isActive: boolean;
  name: string;
  nameBn: string | null;
};

const node = (id: string, type: string, parentId: string | null, name: string, nameBn: string | null): Node => ({
  id,
  type,
  parentId,
  isActive: true,
  name,
  nameBn,
});

/** Dhaka > Savar > two unions, plus a district with no upazila rows at all. */
const nodes = new Map<string, Node>([
  ['div1', node('div1', 'DIVISION', null, 'Dhaka', 'ঢাকা')],
  ['dis1', node('dis1', 'DISTRICT', 'div1', 'Dhaka', 'ঢাকা')],
  ['upa1', node('upa1', 'UPAZILA', 'dis1', 'Savar', 'সাভার')],
  ['upa2', node('upa2', 'UPAZILA', 'dis1', 'Dhamrai', 'ধামরাই')],
  ['un1', node('un1', 'UNION', 'upa1', 'Birulia', 'বিরুলিয়া')],
  ['un2', node('un2', 'UNION', 'upa1', 'Kaundia', 'কাউন্দিয়া')],
  ['dis2', node('dis2', 'DISTRICT', 'div1', 'Faridpur', 'ফরিদপুর')],
]);
const upazilaChildren = new Map<string, string[]>([
  ['dis1', ['upa1', 'upa2']],
]);

describe('coverage index rows', () => {
  it('expands a district pick into one row per upazila, because a district covers all of them', () => {
    const rows = indexRowsFor('tech1', ['dis1'], nodes, upazilaChildren);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.upazila).sort()).toEqual(['Dhamrai', 'Savar']);
    expect(rows.every((r) => r.districtId === 'dis1' && r.unionOrArea === null)).toBe(true);
  });

  it('keeps a union pick on its own union and carries the district and upazila it belongs to', () => {
    const rows = indexRowsFor('tech1', ['un1'], nodes, upazilaChildren);
    expect(rows).toEqual([
      {
        aiTechnicianId: 'tech1',
        district: 'Dhaka',
        upazila: 'Savar',
        unionOrArea: 'Birulia',
        districtId: 'dis1',
        upazilaId: 'upa1',
        unionId: 'un1',
      },
    ]);
  });

  it('writes the English area name into the text columns, which is what discovery matches on', () => {
    const rows = indexRowsFor('tech1', ['upa1'], nodes, upazilaChildren);
    expect(rows[0]?.district).toBe('Dhaka');
    expect(rows[0]?.upazila).toBe('Savar');
  });

  it('skips a district that has no upazila rows instead of inventing coverage', () => {
    expect(indexRowsFor('tech1', ['dis2'], nodes, upazilaChildren)).toEqual([]);
  });

  it('drops an area that no longer exists or is inactive', () => {
    expect(indexRowsFor('tech1', ['missing'], nodes, upazilaChildren)).toEqual([]);
    const inactive = new Map(nodes);
    inactive.set('upa9', { ...node('upa9', 'UPAZILA', 'dis1', 'X', null), isActive: false });
    expect(indexRowsFor('tech1', ['upa9'], inactive, upazilaChildren)).toEqual([]);
  });

  it('never emits the same district/upazila/union twice', () => {
    const rows = indexRowsFor('tech1', ['dis1', 'dis1', 'upa1'], nodes, upazilaChildren);
    expect(rows).toHaveLength(2);
  });
});

describe('coverage geography join', () => {
  const rows = indexRowsFor('tech1', ['dis1'], nodes, upazilaChildren);

  const district = { id: 'geo-dis1', name: 'Dhaka', nameBn: 'ঢাকা', nameEn: 'Dhaka' };
  const upazilas = [
    { id: 'geo-upa1', name: 'Savar', nameBn: 'সাভার', nameEn: 'Savar', districtId: 'geo-dis1' },
    { id: 'geo-upa2', name: 'Dhamrai', nameBn: 'ধামরাই', nameEn: 'Dhamrai', districtId: 'geo-dis1' },
  ];

  it('points the row at the normalized district and upazila, never at the Area ids', () => {
    const matched = matchGeographyIds(rows, [district], upazilas);
    expect(matched.get('dis1|upa1')).toEqual({ districtId: 'geo-dis1', upazilaId: 'geo-upa1' });
    expect(matched.get('dis1|upa2')).toEqual({ districtId: 'geo-dis1', upazilaId: 'geo-upa2' });
  });

  it('matches a Bengali area name against an English geography row', () => {
    const bengali = indexRowsFor('tech1', ['upa1'], nodes, upazilaChildren).map((row) => ({
      ...row,
      district: 'ঢাকা',
      upazila: 'সাভার',
    }));
    expect(matchGeographyIds(bengali, [district], upazilas).get('dis1|upa1')).toEqual({
      districtId: 'geo-dis1',
      upazilaId: 'geo-upa1',
    });
  });

  it('leaves both ids null when the geography tables have no such name', () => {
    expect(matchGeographyIds(rows, [], []).get('dis1|upa1')).toEqual({
      districtId: null,
      upazilaId: null,
    });
  });

  it('does not attach an upazila that belongs to another district', () => {
    const elsewhere = upazilas.map((u) => ({ ...u, districtId: 'geo-other' }));
    expect(matchGeographyIds(rows, [district], elsewhere).get('dis1|upa1')).toEqual({
      districtId: 'geo-dis1',
      upazilaId: null,
    });
  });
});

describe('coverage matcher', () => {
  const row = (o: Partial<Parameters<typeof buildCoverageMatcher>[0][number]>) => ({
    district: 'ঢাকা',
    upazila: 'সাভার',
    unionOrArea: null,
    bdDistrict: { name: 'Dhaka', nameBn: 'ঢাকা' },
    bdUpazila: { name: 'Savar', nameBn: 'সাভার' },
    bdUnion: null,
    ...o,
  });

  it('matches a Bengali request against a Bengali index row', () => {
    const covers = buildCoverageMatcher([row({})]);
    expect(covers('ঢাকা', 'সাভার', null)).toBe(true);
  });

  it('matches an English request against the same row, through the area FK', () => {
    const covers = buildCoverageMatcher([row({})]);
    expect(covers('Dhaka', 'Savar', null)).toBe(true);
  });

  it('ignores case and repeated spaces on both sides', () => {
    const covers = buildCoverageMatcher([row({ district: '  dhaka ', upazila: 'SAVAR' })]);
    expect(covers('Dhaka', 'savar', null)).toBe(true);
  });

  it('refuses a different upazila in the same district', () => {
    const covers = buildCoverageMatcher([row({})]);
    expect(covers('ঢাকা', 'ধামরাই', null)).toBe(false);
  });

  it('covers the whole upazila when the row carries no union', () => {
    const covers = buildCoverageMatcher([row({})]);
    expect(covers('ঢাকা', 'সাভার', 'বিরুলিয়া')).toBe(true);
  });

  it('narrows to the union when the row carries one', () => {
    const covers = buildCoverageMatcher([
      row({ unionOrArea: 'বিরুলিয়া', bdUnion: { name: 'Birulia', nameBn: 'বিরুলিয়া' } }),
    ]);
    expect(covers('ঢাকা', 'সাভার', 'বিরুলিয়া')).toBe(true);
    expect(covers('ঢাকা', 'সাভার', 'কাউন্দিয়া')).toBe(false);
  });

  it('matches every technician row in a multi-row index', () => {
    const covers = buildCoverageMatcher([
      row({ upazila: 'সাভার' }),
      row({ district: 'ফরিদপুর', upazila: 'ভাঙ্গা', bdDistrict: { name: 'Faridpur', nameBn: 'ফরিদপুর' }, bdUpazila: null }),
    ]);
    expect(covers('Faridpur', 'ভাঙ্গা', null)).toBe(true);
    expect(covers('Faridpur', 'সাভার', null)).toBe(false);
  });

  it('refuses everything for a technician with no coverage rows', () => {
    const covers = buildCoverageMatcher([]);
    expect(covers('ঢাকা', 'সাভার', null)).toBe(false);
  });

  it('refuses a request with a blank district or upazila rather than matching loosely', () => {
    const covers = buildCoverageMatcher([row({})]);
    expect(covers('', 'সাভার', null)).toBe(false);
    expect(covers('ঢাকা', '  ', null)).toBe(false);
  });
});
