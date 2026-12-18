/** Catalog surgery is available exclusively as a scheduled home visit. */
export function deliveryAllowedForCategory(category: string | null, mode: string): boolean {
  return category !== 'SURGERY' || mode === 'HOME_VISIT';
}
