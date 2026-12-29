import { Prisma } from '../../generated/prisma/index.js';

export type Actor = { id: string; role: string };
export const dec = (n: number): Prisma.Decimal => new Prisma.Decimal(n);
export const num = (d: Prisma.Decimal | null | undefined): number => (d ? Number(d.toString()) : 0);
export const round2 = (n: number): number => Math.round(n * 100) / 100;

const asJson = (v: object | null): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v ?? {})) as Prisma.InputJsonValue;

/** Every admin action on money leaves a row in the audit trail, written in the same transaction as the change. */
export async function audit(
  tx: Prisma.TransactionClient,
  actor: Actor | null,
  action: string,
  target: { type: string; id: string },
  before: object | null,
  after: object | null,
  reason?: string,
): Promise<void> {
  await tx.adminAuditEvent.create({
    data: {
      actorUserId: actor?.id ?? 'system',
      actorRole: actor?.role ?? 'SYSTEM',
      action,
      targetType: target.type,
      targetId: target.id,
      ...(reason ? { reason } : {}),
      ...(before ? { beforeJson: asJson(before) } : {}),
      ...(after ? { afterJson: asJson(after) } : {}),
    },
  });
}

/** Spreadsheet programs run cells that start with these characters as formulas. */
export function csvCell(value: string | number): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number)[][]): string {
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
