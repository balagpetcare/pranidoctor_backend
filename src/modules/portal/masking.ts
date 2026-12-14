/** Masking for staff / council views. Raw identity is shown only through an IDENTIFIED grant. */

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 6) return '•'.repeat(digits.length);
  return `${digits.slice(0, 3)}${'•'.repeat(Math.max(digits.length - 5, 1))}${digits.slice(-2)}`;
}

export function maskEmail(email: string | null | undefined): string {
  if (!email) return '';
  const [local = '', domain = ''] = email.split('@');
  if (!domain) return '•••';
  return `${local.slice(0, 1)}${'•'.repeat(Math.max(local.length - 1, 2))}@${domain}`;
}

export function maskName(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .trim()
    .split(/\s+/)
    .map((p) => (p.length <= 1 ? p : `${p.slice(0, 1)}${'•'.repeat(Math.min(p.length - 1, 4))}`))
    .join(' ');
}

/** Strips direct identifiers from a plain record (shallow). Unknown keys are kept. */
const IDENTIFYING_KEYS = ['phone', 'mobile', 'email', 'name', 'displayName', 'address', 'nid', 'village'] as const;

export function deidentify<T extends Record<string, unknown>>(row: T): Partial<T> {
  const copy: Record<string, unknown> = { ...row };
  for (const k of IDENTIFYING_KEYS) delete copy[k];
  return copy as Partial<T>;
}
