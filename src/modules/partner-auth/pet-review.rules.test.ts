import { describe, expect, it } from 'vitest';
import { approvedPetSpecies, decidePetReview, petTrackStatus, readPetReviews, submitPetReviews } from './pet-review.rules.js';
import { canTreat, offeringCoversSpecies } from '../service-flow/policy.rules.js';

const evidence = { practiceName: 'Practice', practiceType: 'HOME_BASED', practiceAddress: 'Address',
  practiceLicenseNo: null, yearsPracticing: 3, monthlyCases: null };
const now = '2026-12-17T00:00:00.000Z';

describe('individual pet reviews', () => {
  it('keeps one species approved while another awaits a decision', () => {
    const first = submitPetReviews({}, ['cat', 'dog'], evidence, now);
    if (!first.ok) throw new Error(first.message);
    const approved = decidePetReview(first.reviews, 'cat', 'approve', undefined, now, 'admin-1');
    if (!approved.ok) throw new Error(approved.message);
    expect(approvedPetSpecies(approved.reviews)).toEqual(['cat']);
    expect(approved.reviews.dog?.status).toBe('PENDING_VERIFICATION');
    expect(approved.reviews.cat?.history).toEqual([{ action: 'approve', at: now, reviewerId: 'admin-1', note: null }]);
    expect(petTrackStatus(approved.reviews)).toBe('ACTIVE');
    expect(canTreat(['pet', ...approvedPetSpecies(approved.reviews)], 'dog')).toBe(false);
  });

  it('does not infer reptile approval from other pets', () => {
    const first = submitPetReviews({}, ['other_pet'], evidence, now);
    if (!first.ok) throw new Error(first.message);
    const approved = decidePetReview(first.reviews, 'other_pet', 'approve', undefined, now);
    if (!approved.ok) throw new Error(approved.message);
    expect(canTreat(['pet', ...approvedPetSpecies(approved.reviews)], 'reptile')).toBe(false);
    expect(offeringCoversSpecies(['pet', 'other_pet'], 'reptile')).toBe(false);
  });

  it('preserves other decisions when submitting or suspending a species', () => {
    const first = submitPetReviews({}, ['cat'], evidence, now);
    if (!first.ok) throw new Error(first.message);
    const approved = decidePetReview(first.reviews, 'cat', 'approve', undefined, now);
    if (!approved.ok) throw new Error(approved.message);
    const next = submitPetReviews(approved.reviews, ['reptile'], evidence, now);
    if (!next.ok) throw new Error(next.message);
    expect(approvedPetSpecies(next.reviews)).toEqual(['cat']);
    expect(submitPetReviews(next.reviews, ['cat'], evidence, now).ok).toBe(false);
    const suspended = decidePetReview(next.reviews, 'cat', 'suspend', 'Review', now);
    if (!suspended.ok) throw new Error(suspended.message);
    expect(approvedPetSpecies(suspended.reviews)).toEqual([]);
    expect(suspended.reviews.reptile?.status).toBe('PENDING_VERIFICATION');
  });

  it('requires reasons and ignores malformed stored reviews', () => {
    const first = submitPetReviews({}, ['bird'], evidence, now);
    if (!first.ok) throw new Error(first.message);
    expect(decidePetReview(first.reviews, 'bird', 'request_changes', '', now).ok).toBe(false);
    expect(readPetReviews({ cat: { status: 'ACTIVE' }, reptile: null, unknown: {} })).toEqual({});
  });

  it('returns only the selected active species for evidence review', () => {
    const first = submitPetReviews({}, ['cat', 'dog'], evidence, now);
    if (!first.ok) throw new Error(first.message);
    const cat = decidePetReview(first.reviews, 'cat', 'approve', undefined, now);
    if (!cat.ok) throw new Error(cat.message);
    const dog = decidePetReview(cat.reviews, 'dog', 'approve', undefined, now);
    if (!dog.ok) throw new Error(dog.message);
    expect(decidePetReview(dog.reviews, 'cat', 'request_changes', '', now).ok).toBe(false);
    const requested = decidePetReview(dog.reviews, 'cat', 'request_changes', 'Verify the certificate', now, 'admin');
    if (!requested.ok) throw new Error(requested.message);
    expect(approvedPetSpecies(requested.reviews)).toEqual(['dog']);
    expect(requested.reviews.cat).toMatchObject({ status: 'PENDING_VERIFICATION', reviewNote: 'Verify the certificate' });
    expect(submitPetReviews(requested.reviews, ['cat'], evidence, now).ok).toBe(true);
  });
});
