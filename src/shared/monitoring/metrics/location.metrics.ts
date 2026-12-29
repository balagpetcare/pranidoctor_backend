import { Counter } from './prometheus-series.js';

const nearbyRequests = new Counter();
const liveLocationPolls = new Counter();
const locationWrites = new Counter();

export function recordLocationWrite(result: 'presence' | 'trail' | 'throttled' | 'denied'): void {
  locationWrites.inc({ result });
}

export function recordNearbyRequest(result: 'success' | 'rejected' | 'error'): void {
  nearbyRequests.inc({ result });
}

export function recordLiveLocationPoll(result: 'success' | 'stale' | 'denied' | 'missing' | 'error'): void {
  liveLocationPolls.inc({ result });
}

export function renderLocationPrometheusLines(): string[] {
  return [
    ...nearbyRequests.entries('pranidoctor_nearby_requests_total', 'Nearby provider discovery requests'),
    ...liveLocationPolls.entries('pranidoctor_live_location_polls_total', 'Customer live location polls'),
    ...locationWrites.entries('pranidoctor_location_writes_total', 'Provider location write outcomes'),
  ];
}

export function resetLocationMetricsForTests(): void {
  nearbyRequests.clear();
  liveLocationPolls.clear();
  locationWrites.clear();
}
