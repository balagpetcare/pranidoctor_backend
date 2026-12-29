export const IDENTIFIER_KINDS = ['EAR_TAG', 'RFID', 'FARM_CODE', 'OTHER'] as const;
export type IdentifierKind = (typeof IDENTIFIER_KINDS)[number];

/** Preserve the entered value for display and use a consistent lookup key. */
export function identifierKey(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120 || /[\u0000-\u001f\u007f]/u.test(trimmed)) return null;
  return trimmed.normalize('NFKC').replace(/\s+/gu, ' ').toUpperCase();
}
