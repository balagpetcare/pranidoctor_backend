import { describe, expect, it } from 'vitest';
import { readinessMissing } from './partner-readiness.service.js';

describe('partner online readiness', () => {
  const complete = {
    active: true, name: 'Partner', bio: 'A professional biography with enough detail.',
    years: 3, areaCount: 1, serviceCount: 1, unapprovedRequired: [],
  };
  it('allows a verified complete profile', () => {
    expect(readinessMissing(complete)).toEqual([]);
  });
  it('requires approval, profile, area, service and all required documents', () => {
    expect(readinessMissing({
      active: false, name: '', bio: '', years: null, areaCount: 0, serviceCount: 0,
      unapprovedRequired: ['NID_FRONT', 'SELFIE'],
    })).toEqual(['VERIFICATION', 'PROFILE', 'AREA', 'SERVICES', 'DOCUMENT:NID_FRONT', 'DOCUMENT:SELFIE']);
  });
});
