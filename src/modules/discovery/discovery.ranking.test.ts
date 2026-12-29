import { describe, expect, it } from 'vitest';

import {
  bayesMean,
  clamp01,
  combineRank,
  rankLateralSql,
  rankPartsSql,
  rankScoreForRkSql,
  RANKING_CONFIG,
  responseScore,
  verifiedScore,
} from './discovery.ranking.js';

describe('ranking component rules (design 3.4)', () => {
  it('clamps component values into 0..1', () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0.5)).toBe(0.5);
    expect(clamp01(2)).toBe(1);
  });

  it('Bayesian mean pulls low-count ratings toward the prior', () => {
    // count=0 → prior; count large → sample mean.
    expect(bayesMean(0, 0, 4.2, 10)).toBeCloseTo(4.2, 5);
    expect(bayesMean(5, 100, 4.2, 10)).toBeCloseTo(4.927, 2);
    expect(bayesMean(3, 1, 4.2, 10)).toBeCloseTo((10 * 4.2 + 3) / 11, 5);
  });

  it('response score: no data is neutral, full accept is 1', () => {
    expect(responseScore({ accepted: 0, total: 0, avgSeconds: null })).toBe(0.5);
    expect(responseScore({ accepted: 10, total: 10, avgSeconds: 30 })).toBeCloseTo(0.7 + 0.3 * (1 - 30 / 300), 5);
    expect(responseScore({ accepted: 0, total: 4, avgSeconds: 600 })).toBeCloseTo(0.3 * 0, 5);
  });

  it('verified score rewards verified + complete profiles', () => {
    expect(verifiedScore(true, { photo: true, subtitle: true, exp: true, regNo: true })).toBe(1);
    expect(verifiedScore(false, { photo: false, subtitle: false, exp: false, regNo: false })).toBe(0);
    expect(verifiedScore(true, { photo: false, subtitle: false, exp: false, regNo: false })).toBe(0.5);
  });

  it('combines weighted components into 0..100', () => {
    const all = { rating: 1, online: 1, response: 1, species: 1, verified: 1, boost: 1 };
    expect(combineRank(all)).toBe(100);
    const none = { rating: 0, online: 0, response: 0, species: 0, verified: 0, boost: 0 };
    expect(combineRank(none)).toBe(0);
    // weights sum to 1
    const sum =
      RANKING_CONFIG.weightRating +
      RANKING_CONFIG.weightOnline +
      RANKING_CONFIG.weightResponse +
      RANKING_CONFIG.weightSpecies +
      RANKING_CONFIG.weightVerified +
      RANKING_CONFIG.weightNew;
    expect(sum).toBeCloseTo(1, 10);
    // a modest profile scores in the middle
    const mid = { rating: 0.8, online: 0.4, response: 0.6, species: 0.5, verified: 0.7, boost: 0 };
    const scored = combineRank(mid);
    expect(scored).toBeGreaterThan(30);
    expect(scored).toBeLessThan(80);
  });

  it('generates SQL that filters by species group members for the species component', () => {
    const sql = rankLateralSql('u', 'cattle_goat');
    expect(sql.sql).toContain('intakeSpeciesCode');
    expect(sql.sql).toContain('ProviderPresenceLog');
    expect(sql.sql).toContain('TelemedConsultation');
    expect(sql.sql).toContain('DoctorProfile');
    // group + members are bound as one text[] parameter (never concatenated)
    expect(sql.values).toEqual(
      expect.arrayContaining([expect.arrayContaining(['cattle_goat', 'cow', 'goat'])]),
    );
  });

  it('score/parts expressions are aligned with the lateral columns', () => {
    const score = rankScoreForRkSql().sql;
    const parts = rankPartsSql('m').sql;
    expect(score).toContain('rk.rating');
    expect(score).toContain('rk.online');
    expect(parts).toContain('m.ranking_rating');
    expect(parts).toContain('m.ranking_score');
  });
});
