import { expect, it } from 'vitest';

import { mergeEvents, trafficEventsSchema } from './partner-traffic.service.js';

const event = (id: string, type: 'SEEN' | 'OPENED' | 'CONTACTED', kind: 'DOCTOR' | 'HEALTH_WORKER' = 'DOCTOR') => ({ kind, id, type });

it('adds up the events of one provider and leaves health workers out', () => {
  expect(mergeEvents([event('doctor-b', 'SEEN'), event('doctor-a', 'OPENED'), event('doctor-b', 'CONTACTED'), event('worker-1', 'SEEN', 'HEALTH_WORKER')])).toEqual([
    { kind: 'DOCTOR', providerId: 'doctor-a', seen: 0, opened: 1, contacted: 0 },
    { kind: 'DOCTOR', providerId: 'doctor-b', seen: 1, opened: 0, contacted: 1 },
  ]);
});

it('refuses an oversized batch and any extra field, such as a claimed area', () => {
  expect(trafficEventsSchema.safeParse({ events: Array.from({ length: 101 }, () => event('doctor-a', 'SEEN')) }).success).toBe(false);
  expect(trafficEventsSchema.safeParse({ events: [{ ...event('doctor-a', 'SEEN'), district: 'x' }] }).success).toBe(false);
});
