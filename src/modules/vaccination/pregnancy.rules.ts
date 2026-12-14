/** An owner's pregnancy answer is trusted for this many days; after that it counts as unknown and is asked again. */
export const PREGNANCY_ANSWER_FRESH_DAYS = 45;

/** With a known conception day a PREGNANT answer stays valid for a full gestation (longest species + margin). */
export const PREGNANCY_WITH_DATE_MAX_DAYS = 330;

export function freshPregnancy(row: { pregnancyState: string | null; pregnancyAnsweredOn: Date | null; conceptionOn?: Date | null } | null | undefined, now: Date): 'PREGNANT' | 'NOT_PREGNANT' | null {
  if (!row?.pregnancyState || !row.pregnancyAnsweredOn) return null;
  if (row.pregnancyState !== 'PREGNANT' && row.pregnancyState !== 'NOT_PREGNANT') return null;
  if (row.pregnancyState === 'PREGNANT' && row.conceptionOn) {
    const sinceConception = (now.getTime() - row.conceptionOn.getTime()) / 86_400_000;
    return sinceConception <= PREGNANCY_WITH_DATE_MAX_DAYS ? 'PREGNANT' : null;
  }
  const ageDays = (now.getTime() - row.pregnancyAnsweredOn.getTime()) / 86_400_000;
  return ageDays <= PREGNANCY_ANSWER_FRESH_DAYS ? row.pregnancyState : null;
}
