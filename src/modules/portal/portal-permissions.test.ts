import { describe, expect, it } from 'vitest';

import {
  ORG_PRESETS,
  PORTAL_PERMISSIONS,
  SEMEN_PERMISSIONS,
  applyPreset,
  effectivePermissions,
  isPreset,
  listPresets,
  memberCan,
  needsStepUp,
} from './portal-permissions.js';

describe('portal permissions', () => {
  it('gives role defaults', () => {
    expect(memberCan({ orgType: 'MEDICINE_COMPANY', orgRole: 'ORG_VIEWER', extraPermissions: [], deniedPermissions: [] }, 'usage.view')).toBe(true);
    expect(memberCan({ orgType: 'MEDICINE_COMPANY', orgRole: 'ORG_VIEWER', extraPermissions: [], deniedPermissions: [] }, 'usage.export')).toBe(false);
  });

  it('viewer and analyst cannot write portal submissions or export', () => {
    for (const orgRole of ['ORG_VIEWER', 'ORG_ANALYST'] as const) {
      const p = { orgType: 'MEDICINE_COMPANY' as const, orgRole, extraPermissions: [], deniedPermissions: [] };
      expect(memberCan(p, 'portal.write')).toBe(false);
      expect(memberCan(p, 'usage.export')).toBe(false);
      expect(memberCan(p, 'members.manage')).toBe(false);
    }
  });
  it('applies extra and denied lists', () => {
    const p = effectivePermissions({ orgType: 'MEDICINE_COMPANY', orgRole: 'ORG_VIEWER', extraPermissions: ['usage.export'], deniedPermissions: ['usage.view', 'bogus'] });
    expect(p).toContain('usage.export');
    expect(p).not.toContain('usage.view');
  });

  it('never lets a company hold case access, even if added explicitly', () => {
    const p = effectivePermissions({ orgType: 'SEMEN_COMPANY', orgRole: 'ORG_ADMIN', extraPermissions: ['cases.view', 'cases.recommend'], deniedPermissions: [] });
    expect(p).not.toContain('cases.view');
    expect(p).not.toContain('cases.recommend');
  });

  it('only the regulator can recommend', () => {
    const reg = effectivePermissions({ orgType: 'REGULATOR', orgRole: 'ORG_ADMIN', extraPermissions: [], deniedPermissions: [] });
    const gov = effectivePermissions({ orgType: 'GOVT_AUTHORITY', orgRole: 'ORG_ADMIN', extraPermissions: ['cases.recommend'], deniedPermissions: [] });
    expect(reg).toContain('cases.recommend');
    expect(gov).not.toContain('cases.recommend');
  });

  it('exports and case opens need step-up', () => {
    expect(needsStepUp('usage.export')).toBe(true);
    expect(needsStepUp('cases.view')).toBe(true);
    expect(needsStepUp('usage.view')).toBe(false);
  });
});

describe('semen company permissions', () => {
  const semen = { orgType: 'SEMEN_COMPANY' as const, orgRole: 'ORG_ADMIN' as const, extraPermissions: [], deniedPermissions: [] };

  it('leaves existing semen-company owners with the whole semen surface, with no data backfill', () => {
    const p = effectivePermissions(semen);
    for (const permission of SEMEN_PERMISSIONS) expect(p, `${permission} missing for ORG_ADMIN`).toContain(permission);
    // …and still nothing that belongs to the regulator.
    expect(p).not.toContain('cases.view');
    expect(p).not.toContain('cases.recommend');
    expect(p).not.toContain('registry.view');
  });

  it('never hands a semen permission to another organisation type', () => {
    for (const orgType of ['MEDICINE_COMPANY', 'REGULATOR', 'GOVT_AUTHORITY'] as const) {
      const p = effectivePermissions({
        orgType,
        orgRole: 'ORG_ADMIN',
        extraPermissions: [...SEMEN_PERMISSIONS],
        deniedPermissions: [],
      });
      for (const permission of SEMEN_PERMISSIONS) expect(p, `${orgType} received ${permission}`).not.toContain(permission);
    }
  });

  it('makes every preset exact inside the semen domain', () => {
    // A preset is expanded at write time, so the stored member row alone decides access.
    for (const { key } of listPresets()) {
      const applied = applyPreset(key);
      const stored = {
        orgType: 'SEMEN_COMPANY' as const,
        orgRole: applied.orgRole,
        extraPermissions: applied.extraPermissions,
        deniedPermissions: applied.deniedPermissions,
      };
      const held = effectivePermissions(stored).filter((p) => SEMEN_PERMISSIONS.includes(p)).sort();
      const wanted = ORG_PRESETS[key].permissions.includes('*')
        ? [...SEMEN_PERMISSIONS].sort()
        : SEMEN_PERMISSIONS.filter((p) => ORG_PRESETS[key].permissions.includes(p)).sort();
      expect(held, `preset ${key} does not expand to its own permission list`).toEqual(wanted);
    }
  });

  it('grants the owner preset everything and the viewer preset only read access', () => {
    const owner = applyPreset('OWNER');
    expect(owner.deniedPermissions).toEqual([]);
    expect(effectivePermissions({ ...semen, ...owner })).toContain('semen.stock.manage');

    const viewer = applyPreset('VIEWER');
    const held = effectivePermissions({ ...semen, ...viewer });
    expect(held).toContain('semen.bulls.view');
    expect(held).toContain('semen.usage.view');
    expect(held).not.toContain('semen.stock.manage');
    expect(held).not.toContain('semen.bulls.edit');
    expect(held).not.toContain('semen.dispatch');
  });

  it('lets a store manager write stock without letting them reach live usage', () => {
    const held = effectivePermissions({ ...semen, ...applyPreset('STORE_MANAGER') });
    expect(held).toContain('semen.stock.manage');
    expect(held).toContain('semen.batches.manage');
    expect(held).not.toContain('semen.usage.view');
    expect(held).not.toContain('semen.technicians.manage');
  });

  it('applies the super-admin ceiling last, after extras and denials', () => {
    const ceiling = ['dashboard.view', 'semen.bulls.view'];
    const p = effectivePermissions({ ...semen, extraPermissions: ['semen.stock.manage'], deniedPermissions: [], ceiling });
    expect(p.sort()).toEqual([...ceiling].sort());
    // A denied permission cannot come back through the ceiling either.
    const both = effectivePermissions({ ...semen, ceiling });
    expect(both).not.toContain('semen.stock.manage');
  });

  it('treats an empty ceiling as no ceiling', () => {
    expect(effectivePermissions({ ...semen, ceiling: [] })).toEqual(effectivePermissions(semen));
  });

  it('only recognises real presets and real permissions', () => {
    expect(isPreset('OWNER')).toBe(true);
    expect(isPreset('owner')).toBe(false);
    expect(isPreset('ADMIN')).toBe(false);
    expect(listPresets().map((p) => p.key)).toEqual(['OWNER', 'STORE_MANAGER', 'FIELD_SUPERVISOR', 'DATA_ENTRY', 'VIEWER']);
    // Every preset permission is a permission that exists.
    for (const key of Object.keys(ORG_PRESETS) as (keyof typeof ORG_PRESETS)[]) {
      for (const permission of ORG_PRESETS[key].permissions) {
        if (permission === '*') continue;
        expect(PORTAL_PERMISSIONS, `preset ${key} names unknown permission ${permission}`).toContain(permission);
      }
    }
  });

  it('asks for a code before a company can hand technicians to someone', () => {
    expect(needsStepUp('semen.technicians.manage')).toBe(true);
    expect(needsStepUp('semen.stock.manage')).toBe(false);
  });
});
