/** V8 can grow its allocated heap, so pressure is measured against its limit. */
export function heapPressure(heapUsed: number, heapLimit: number): {
  percent: number;
  status: 'healthy' | 'degraded' | 'unhealthy';
} {
  if (!Number.isFinite(heapUsed) || !Number.isFinite(heapLimit) || heapUsed < 0 || heapLimit <= 0) {
    return { percent: 100, status: 'unhealthy' };
  }
  const usage = (heapUsed / heapLimit) * 100;
  return {
    percent: Math.round(usage),
    status: usage > 90 ? 'unhealthy' : usage > 75 ? 'degraded' : 'healthy',
  };
}
