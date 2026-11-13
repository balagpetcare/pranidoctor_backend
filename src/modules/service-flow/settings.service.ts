import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { checkPolicy, policyFromStored, type PaymentPolicy } from './policy.rules.js';
import { checkTemplates, DEFAULT_SMS_TEMPLATES, type SmsTemplates } from './sms.rules.js';
import { fail, ok, type FlowResult } from './result.js';

const POLICY_KEY = 'service_payment_policy';
const SMS_KEY = 'service_sms_templates';

export async function getPolicy(): Promise<PaymentPolicy> {
  const row = await getPrisma().setting.findUnique({ where: { key: POLICY_KEY } });
  return policyFromStored(row?.valueJson ?? null);
}

export async function savePolicy(raw: unknown): Promise<FlowResult<PaymentPolicy>> {
  const current = await getPolicy();
  const checked = checkPolicy(raw, current);
  if (!checked.ok) return fail(422, 'INVALID_POLICY', checked.message);
  const json = checked.policy as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({
    where: { key: POLICY_KEY },
    create: { key: POLICY_KEY, valueJson: json },
    update: { valueJson: json },
  });
  return ok(checked.policy);
}

export async function getSmsTemplates(): Promise<SmsTemplates> {
  const row = await getPrisma().setting.findUnique({ where: { key: SMS_KEY } });
  const c = checkTemplates(row?.valueJson ?? null);
  return c.ok ? c.templates : { ...DEFAULT_SMS_TEMPLATES };
}

export async function saveSmsTemplates(raw: unknown): Promise<FlowResult<SmsTemplates>> {
  const current = await getSmsTemplates();
  const checked = checkTemplates(raw, current);
  if (!checked.ok) return fail(422, 'INVALID_TEMPLATES', checked.message);
  const json = checked.templates as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({
    where: { key: SMS_KEY },
    create: { key: SMS_KEY, valueJson: json },
    update: { valueJson: json },
  });
  return ok(checked.templates);
}
