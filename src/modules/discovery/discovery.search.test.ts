import { describe, expect, it } from 'vitest';

import { distanceBand, likePattern, searchStatement, type SearchArgs } from './discovery.search.js';
import { providerSearchQuerySchema } from './discovery.validator.js';

const args: SearchArgs = {
  kinds: ['DOCTOR'],
  area: null,
  origin: null,
  useLivePositions: false,
  sort: 'recommended',
  page: 1,
  limit: 20,
};

describe('provider search query', () => {
  it('defaults to doctors and coerces the filters', () => {
    const parsed = providerSearchQuerySchema.parse({
      q: '  rahman ',
      lat: '23.8',
      lng: '90.4',
      radiusKm: '50',
      homeVisit: 'true',
      minRating: '4.5',
    });
    expect(parsed.kinds).toEqual(['DOCTOR']);
    expect(parsed).toMatchObject({ q: 'rahman', radiusKm: 50, homeVisit: true, minRating: 4.5 });
  });

  it('accepts a list of kinds and a zero limit for counting', () => {
    const parsed = providerSearchQuerySchema.parse({
      kinds: 'DOCTOR,AI_TECHNICIAN,HEALTH_WORKER',
      kind: 'AI_TECHNICIAN',
      limit: '0',
    });
    expect(parsed.kinds).toHaveLength(3);
    expect(parsed.limit).toBe(0);
  });

  it('rejects unsafe or contradictory input', () => {
    for (const bad of [
      { kinds: 'ADMIN' },
      { kinds: 'DOCTOR', kind: 'HEALTH_WORKER' },
      { lat: '23.8' },
      { radiusKm: '50' },
      { lat: '23.8', lng: '90.4', radiusKm: '7' },
      { limit: '500' },
      { sort: 'id; DROP TABLE' },
      { unknown: '1' },
    ]) {
      expect(providerSearchQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('provider search statement', () => {
  it('binds what the customer typed and escapes wildcards', () => {
    const statement = searchStatement({ ...args, q: "50%_'; DROP" }, 90);
    expect(statement.sql).not.toContain('DROP');
    expect(statement.values).toContain("%50\\%\\_'; DROP%");
    expect(likePattern('a_b')).toBe('%a\\_b%');
  });

  it('reads live positions only when allowed', () => {
    const origin = { lat: 23.8, lng: 90.4 };
    const off = searchStatement({ ...args, origin }, 90).sql;
    const on = searchStatement({ ...args, origin, useLivePositions: true }, 90).sql;
    expect(off).not.toContain('locationSharingConsentAt');
    expect(on).toContain('locationSharingConsentAt');
  });

  it('gives a band, never the distance, for a private service base', () => {
    expect(distanceBand(3.2)).toBe(5);
    expect(distanceBand(30)).toBe(30);
    expect(distanceBand(31)).toBe(50);
    expect(distanceBand(null)).toBeNull();
  });

  it('sorts recommended by online first, then ranking score (design 3.4)', () => {
    const stmt = searchStatement({ ...args }, 90).sql;
    // online strictly before the composite score; score then area rank
    expect(stmt).toContain('m.is_online DESC, m.ranking_score DESC NULLS LAST, m.match_rank ASC');
    // the ranking lateral is part of the statement
    expect(stmt).toContain('ProviderPresenceLog');
    expect(stmt).toContain('ranking_parts');
  });

  it('keeps non-recommended sorts without the ranking score', () => {
    const stmt = searchStatement({ ...args, sort: 'rating' }, 90).sql;
    expect(stmt).toContain('m.rating_avg DESC, m.rating_count DESC');
    expect(stmt).not.toContain('ranking_score DESC');
  });
});
