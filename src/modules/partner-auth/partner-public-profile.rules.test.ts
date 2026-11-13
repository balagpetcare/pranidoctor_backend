import { describe, expect, it } from 'vitest';

import { checkLink, completeness, normalizeEducation, normalizeExperiences, normalizeTags, normalizeVisibility } from './partner-public-profile.rules.js';

describe('checkLink (private verification links)', () => {
  it('accepts each platform and forces https', () => {
    expect(checkLink('facebook', 'facebook.com/dr.rahim')).toEqual({ ok: true, value: 'https://facebook.com/dr.rahim' });
    expect(checkLink('youtube', 'http://youtu.be/abc')).toEqual({ ok: true, value: 'https://youtu.be/abc' });
    expect(checkLink('whatsapp', 'https://wa.me/8801700000000')).toMatchObject({ ok: true });
    expect(checkLink('instagram', 'https://www.instagram.com/x')).toMatchObject({ ok: true });
    expect(checkLink('website', 'https://clinic.example.com')).toMatchObject({ ok: true });
  });
  it('rejects wrong hosts and non-web schemes', () => {
    expect(checkLink('facebook', 'https://evil.com/x').ok).toBe(false);
    expect(checkLink('whatsapp', 'https://facebook.com/x').ok).toBe(false);
    expect(checkLink('youtube', 'javascript:alert(1)').ok).toBe(false);
    expect(checkLink('website', 'tel:01700000000').ok).toBe(false);
  });
  it('treats empty as null', () => {
    expect(checkLink('facebook', '  ')).toEqual({ ok: true, value: null });
  });
});

describe('list rules', () => {
  it('validates experiences', () => {
    expect(normalizeExperiences([{ title: 'ডাক্তার', organization: 'ক্লিনিক', from: '2020-01', to: '2019-01' }]).ok).toBe(false);
    expect(normalizeExperiences([{ title: 'ডাক্তার', organization: 'ক্লিনিক', from: '2020-01' }])).toMatchObject({ ok: true });
    expect(normalizeExperiences([{ title: '', organization: 'x' }]).ok).toBe(false);
  });
  it('validates education years', () => {
    expect(normalizeEducation([{ degree: 'DVM', institute: 'BAU', year: 1900 }]).ok).toBe(false);
    expect(normalizeEducation([{ degree: 'DVM', institute: 'BAU', year: 2015 }])).toMatchObject({ ok: true });
  });
  it('dedupes tags and keeps visibility defaults', () => {
    expect(normalizeTags(['বাংলা', 'বাংলা', ' English '])).toEqual(['বাংলা', 'English']);
    expect(normalizeVisibility({ address: false, bogus: false }).address).toBe(false);
    expect(normalizeVisibility(null).workplace).toBe(true);
  });
});

describe('completeness', () => {
  it('scores 100 when everything is filled and lists gaps otherwise', () => {
    const full = completeness({ hasPhoto: true, hasCover: true, displayName: 'ড. রহিম', bio: 'x'.repeat(40), experienceYears: 5, workplaceName: 'ক', addressFilled: true, experienceCount: 1, educationCount: 1, languageCount: 1, hasLink: true });
    expect(full.percent).toBe(100);
    const empty = completeness({ hasPhoto: false, hasCover: false, displayName: null, bio: null, experienceYears: null, workplaceName: null, addressFilled: false, experienceCount: 0, educationCount: 0, languageCount: 0, hasLink: false });
    expect(empty.percent).toBe(0);
    expect(empty.missing).toContain('প্রোফাইল ছবি');
  });
});
