import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { parsePackageSettings, type PartnerPackageSettings } from './partner-package.rules.js';

type Db = ReturnType<typeof getPrisma> | Prisma.TransactionClient;
export type AdminActor = { id: string; role: string };

export const PACKAGE_SETTING_KEY = 'PARTNER_PACKAGE_SETTINGS';

export async function getPackageSettings(db: Db = getPrisma()): Promise<PartnerPackageSettings> {
  const row = await db.setting.findUnique({ where: { key: PACKAGE_SETTING_KEY }, select: { valueJson: true } });
  return parsePackageSettings(row?.valueJson);
}

const asJson = (value: object | null) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export async function auditPackageChange(
  tx: Prisma.TransactionClient,
  actor: AdminActor,
  action: string,
  target: { type: string; id: string },
  before: object | null,
  after: object,
): Promise<void> {
  await tx.adminAuditEvent.create({
    data: {
      actorUserId: actor.id,
      actorRole: actor.role,
      action,
      targetType: target.type,
      targetId: target.id,
      ...(before ? { beforeJson: asJson(before) } : {}),
      afterJson: asJson(after),
    },
  });
}

export async function savePackageSettings(input: PartnerPackageSettings, actor: AdminActor): Promise<PartnerPackageSettings> {
  const clean = parsePackageSettings(input);
  return getPrisma().$transaction(async (tx) => {
    const before = await getPackageSettings(tx);
    await tx.setting.upsert({
      where: { key: PACKAGE_SETTING_KEY },
      create: { key: PACKAGE_SETTING_KEY, valueJson: asJson(clean) },
      update: { valueJson: asJson(clean) },
    });
    await auditPackageChange(tx, actor, 'PARTNER_PACKAGE_SETTINGS_SET', { type: 'setting', id: PACKAGE_SETTING_KEY }, before, clean);
    return clean;
  });
}
