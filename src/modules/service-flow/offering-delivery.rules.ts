/** Catalog surgery is on-site only: a scheduled home visit or the doctor's own clinic. */
export function deliveryAllowedForCategory(category: string | null, mode: string): boolean {
  return category !== 'SURGERY' || mode === 'HOME_VISIT' || mode === 'CLINIC_VISIT';
}
