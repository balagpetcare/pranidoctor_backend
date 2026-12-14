/** Production adapters for the instant-consultation ports. Thin: all rules live in instant-service.ts. */
import { getPrisma } from '../../../shared/database/prisma.js';
import { getPresence } from '../../service-flow/presence.service.js';
import { creditWallet } from '../../service-flow/wallet.service.js';
import { bdtToPoisha, poishaToBdt } from '../ledger/journal.js';
import { resolveResponseWindowSeconds, TELEMED_BOUNDS } from '../config/telemed-settings.js';
import type { AnimalDirectory, AnimalSummary, DoctorDirectory, DoctorOffer, WalletPort } from './instant-service.js';

export const RESPONSE_WINDOW_SETTING_KEY = 'telemed.responseWindowSeconds';

/** Admin-editable response window from the Setting table, bounded. Falls back to the default on a missing or invalid value. */
export async function readResponseWindowSeconds(): Promise<number> {
  const row = await getPrisma().setting.findUnique({ where: { key: RESPONSE_WINDOW_SETTING_KEY } });
  try {
    return resolveResponseWindowSeconds(row?.valueJson);
  } catch {
    return TELEMED_BOUNDS.responseWindowSeconds.default;
  }
}

export class PrismaAnimalDirectory implements AnimalDirectory {
  async getSummary(animalId: string): Promise<AnimalSummary | null> {
    const a = await getPrisma().animal.findFirst({
      where: { id: animalId, deletedAt: null },
      select: { name: true, owner: { select: { userId: true } }, species: { select: { labelBn: true } } },
    });
    if (!a) return null;
    const label = a.name && a.name.trim().length > 0 ? `${a.name.trim()} (${a.species.labelBn})` : a.species.labelBn;
    return { ownerUserId: a.owner.userId, label };
  }

  async getSpeciesLabel(speciesCode: string): Promise<string | null> {
    const s = await getPrisma().animalSpecies.findFirst({ where: { code: speciesCode, isActive: true }, select: { labelBn: true } });
    return s?.labelBn ?? null;
  }
}

export class WalletRefundPort implements WalletPort {
  async credit(args: { userId: string; amountPoisha: bigint; idempotencyKey: string; note: string }): Promise<{ duplicate: boolean }> {
    const res = await creditWallet({
      userId: args.userId,
      amountBdt: Number(poishaToBdt(args.amountPoisha)),
      reason: 'REFUND',
      idempotencyKey: args.idempotencyKey,
      note: args.note,
    });
    if (!res.ok) throw new Error(`Wallet credit failed: ${res.code}`);
    return { duplicate: res.data.duplicate };
  }
}

/** Instant offer = approved doctor, fee set, currently active, and the emergency toggle is on. Fee comes from the doctor's emergency fee. */
export class PrismaDoctorDirectory implements DoctorDirectory {
  async getInstantOffer(doctorUserId: string): Promise<DoctorOffer | null> {
    const profile = await getPrisma().doctorProfile.findUnique({
      where: { userId: doctorUserId },
      select: { providerStatus: true, emergencyFeeBdt: true },
    });
    if (!profile || profile.providerStatus !== 'ACTIVE' || profile.emergencyFeeBdt === null) return null;
    const presence = await getPresence(doctorUserId);
    const available = presence.ok && presence.data.active && presence.data.emergencyEnabled;
    return { available, feePoisha: bdtToPoisha(profile.emergencyFeeBdt.toFixed(2)) };
  }
}
