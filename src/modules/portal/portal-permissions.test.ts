import { describe, expect, it } from 'vitest';

import { effectivePermissions, memberCan, needsStepUp } from './portal-permissions.js';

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
