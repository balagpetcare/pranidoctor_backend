export const REPRO_EVENTS = ['INSEMINATED', 'PREGNANCY_CONFIRMED', 'PREGNANCY_LOST', 'CALVED', 'MILKING_STARTED', 'DRY_OFF'] as const;
export type ReproEvent = (typeof REPRO_EVENTS)[number];
export type ReproFact = { event: ReproEvent; date: string; conceptionDate?: string | undefined };

/** Pregnancy and lactation are independent; unknown facts stay unknown. */
export function reproductiveState(events: readonly ReproFact[]) {
  let pregnant: boolean | null = null;
  let lactating: boolean | null = null;
  let conceptionDate: string | null = null;
  for (const e of events) {
    if (e.event === 'PREGNANCY_CONFIRMED') { pregnant = true; conceptionDate = e.conceptionDate ?? null; }
    if (e.event === 'PREGNANCY_LOST') { pregnant = false; conceptionDate = null; }
    if (e.event === 'CALVED') { pregnant = false; conceptionDate = null; lactating = true; }
    if (e.event === 'MILKING_STARTED') lactating = true;
    if (e.event === 'DRY_OFF') lactating = false;
  }
  return { pregnant, lactating, conceptionDate };
}

export function validReproDate(value: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
