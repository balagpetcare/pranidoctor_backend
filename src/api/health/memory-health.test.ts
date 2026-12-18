import { describe, expect, it } from 'vitest';
import { heapPressure } from './memory-health.js';

describe('heap pressure', () => {
  it('uses the V8 limit even when the current allocation is nearly full', () => {
    expect(heapPressure(146, 4096)).toEqual({ percent: 4, status: 'healthy' });
  });
  it('reports pressure near the heap limit', () => {
    expect(heapPressure(80, 100).status).toBe('degraded');
    expect(heapPressure(91, 100).status).toBe('unhealthy');
    expect(heapPressure(75, 100).status).toBe('healthy');
  });
  it('fails closed for invalid measurements', () => {
    expect(heapPressure(1, 0).status).toBe('unhealthy');
    expect(heapPressure(NaN, 100).status).toBe('unhealthy');
  });
});
