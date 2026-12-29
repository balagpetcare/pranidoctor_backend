export type BookingTiming = 'INSTANT' | 'SCHEDULED';

/** Online consultations may charge a different fee for "call now"; everything else has one fee. */
export function offeringFee<T>(
  off: { mode: string; priceBdt: T; instantPriceBdt?: T | null | undefined },
  timing: BookingTiming,
): T {
  return off.mode === 'ONLINE_CONSULTATION' && timing === 'INSTANT' ? off.instantPriceBdt ?? off.priceBdt : off.priceBdt;
}
