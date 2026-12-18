import { describe, expect, it } from 'vitest';
import { chatMaySend } from './chat-follow-up-policy.js';

const now = new Date('2026-12-18T10:00:00Z');
const past = new Date('2026-12-18T09:00:00Z');
const future = new Date('2026-12-18T11:00:00Z');
const base = { status: 'COMPLETED', closesAt: past, now, isDoctor: false, hasDoctorFollowUp: false };

describe('consultation follow-up permissions', () => {
  it('allows both participants during the existing chat window', () => {
    expect(chatMaySend({ ...base, closesAt: future })).toBe(true);
    expect(chatMaySend({ ...base, closesAt: future, isDoctor: true })).toBe(true);
  });
  it('allows the doctor to initiate and the patient to respond after the window', () => {
    expect(chatMaySend(base)).toBe(false);
    expect(chatMaySend({ ...base, isDoctor: true })).toBe(true);
    expect(chatMaySend({ ...base, hasDoctorFollowUp: true })).toBe(true);
    expect(chatMaySend({ ...base, closesAt: null })).toBe(false);
  });
  it('never opens unpaid, cancelled, disputed or no-show sessions', () => {
    for (const status of ['PENDING_PAYMENT', 'REFUNDED', 'DISPUTED', 'NO_SHOW_PATIENT', 'EXPIRED']) {
      expect(chatMaySend({ ...base, status, closesAt: future, isDoctor: true, hasDoctorFollowUp: true })).toBe(false);
    }
  });
  it('retains the existing active-session window', () => {
    expect(chatMaySend({ ...base, status: 'IN_PROGRESS', closesAt: null })).toBe(true);
    expect(chatMaySend({ ...base, status: 'SCHEDULED', closesAt: past })).toBe(false);
  });
});
