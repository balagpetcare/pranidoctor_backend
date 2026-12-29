/** Production adapters for the instant-consultation ports. Thin: all rules live in instant-service.ts. */
import { getPrisma } from '../../../shared/database/prisma.js';
import { presenceState } from '../../service-flow/presence.rules.js';
import { offeringFee } from '../../service-flow/offering-price.rules.js';
import { getPolicy } from '../../service-flow/settings.service.js';
import { creditWallet } from '../../service-flow/wallet.service.js';
import { bdtToPoisha, poishaToBdt } from '../ledger/journal.js';
import { resolveResponseWindowSeconds, TELEMED_BOUNDS } from '../config/telemed-settings.js';
import type { AnimalDirectory, AnimalSummary, DoctorDirectory, DoctorOffer, WalletPort } from './instant-service.js';
import { approvedDoctorScopes, offeringScopeApproved } from '../../service-flow/doctor-offering-permission.js';
import { offeringDeliveryAllowed } from '../../service-flow/offering-delivery.service.js';
import { BOOKING_SPECIES, bookingSpeciesOfCode, canTreat, catalogCodeOfSpecies, offeringCoversSpecies } from '../../service-flow/policy.rules.js';
import { discoverySpecies, listDoctorDiscoveryAnimals } from '../../service-flow/doctor-discovery-animals.js';
import { checkDoctorEmergency } from '../../service-flow/doctor-emergency-review.service.js';
import { birdDiscoveryChoices } from '../../service-flow/bird-species.catalog.js';
import { reconcileStaleEmergencyLock } from '../../service-flow/admin-presence.service.js';

export function bookingSpeciesFor(code: string, kind: string): string | null {
  const lower = code.toLowerCase();
  if ((BOOKING_SPECIES as readonly string[]).includes(lower)) return lower;
  if (lower === 'chicken') return 'hen';
  if (lower === 'pet_bird') return 'bird';
  return kind === 'PET' ? 'other_pet' : null;
}

/** 'hen' and 'cat' (gig codes) become 'CHICKEN' and 'CAT'; anything else is left as sent. */
function catalogSpeciesCode(code: string): string {
  const species = bookingSpeciesOfCode(code);
  return species ? catalogCodeOfSpecies(species) : code;
}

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
      select: { name: true, owner: { select: { userId: true } }, species: { select: { code: true, labelBn: true } } },
    });
    if (!a) return null;
    const label = a.name && a.name.trim().length > 0 ? `${a.name.trim()} (${a.species.labelBn})` : a.species.labelBn;
    return { ownerUserId: a.owner.userId, label, speciesCode: a.species.code };
  }

  async getSpeciesLabel(rawSpeciesCode: string): Promise<string | null> {
    const speciesCode = catalogSpeciesCode(rawSpeciesCode);
    const bird = birdDiscoveryChoices.find(b => b.code === speciesCode);
    if (bird) return bird.labelBn;
    const choice = await getPrisma().doctorDiscoveryAnimal.findFirst({
      where: { code: speciesCode, isActive: true }, select: { labelBn: true },
    });
    if (choice) return choice.labelBn;
    const s = await getPrisma().animalSpecies.findFirst({ where: { code: speciesCode, isActive: true }, select: { labelBn: true } });
    return s?.labelBn ?? null;
  }
  async listSpecies() {
    return listDoctorDiscoveryAnimals();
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

/** Instant offer = approved doctor offering, fee set, currently active, and emergency toggle on. */
export class PrismaDoctorDirectory implements DoctorDirectory {
  async getInstantOffer(doctorUserId: string, offeringId?: string, rawSpeciesCode?: string | null): Promise<DoctorOffer | null> {
    const speciesCode = rawSpeciesCode ? catalogSpeciesCode(rawSpeciesCode) : null;
    const profile = await getPrisma().doctorProfile.findUnique({
      where: { userId: doctorUserId, user: { status: 'ACTIVE' } },
      select: { id: true, providerStatus: true, acceptsEmergency: true },
    });
    if (!profile || profile.providerStatus !== 'ACTIVE' || !offeringId || !speciesCode) return null;
    const bird = birdDiscoveryChoices.find(b => b.code === speciesCode);
    const choice = bird ? { bookingSpecies: bird.bookingSpecies, group: bird.group, isActive: true } :
      speciesCode ? await getPrisma().doctorDiscoveryAnimal.findUnique({
      where: { code: speciesCode }, select: { bookingSpecies: true, group: true, isActive: true },
    }) : null;
    if (choice && !choice.isActive) return null;
    const speciesRow = speciesCode && !choice ? await getPrisma().animalSpecies.findFirst({
      where: { code: speciesCode, isActive: true }, select: { code: true, kind: true },
    }) : null;
    const species = choice ? discoverySpecies(choice) :
      speciesRow ? bookingSpeciesFor(speciesRow.code, speciesRow.kind) : null;
    if (speciesCode && !species) return null;
    const scopes = await approvedDoctorScopes(profile.id);
    if (!species || !(BOOKING_SPECIES as readonly string[]).includes(species) || !canTreat(scopes, species)) return null;
    const [presenceRaw, policy] = await Promise.all([
      getPrisma().providerPresence.findUnique({ where: { kind_providerId: { kind: 'DOCTOR', providerId: profile.id } } }),
      getPolicy(),
    ]);
    const presence = await reconcileStaleEmergencyLock(presenceRaw);
    // Booking stays open even while the doctor is already in another consultation; only an actual live call is
    // serialized one-at-a-time (see call-service.ts start()).
    // INSTANT requires the admin-granted per-doctor permission; without it, no instant offer exists.
    const presenceActive = presenceState(presence, new Date(), policy.heartbeatStaleSec).active;
    const available = profile.acceptsEmergency && !!presence?.emergencyEnabled && !!presence?.instantPermission &&
      presenceActive;
    const reason = !presenceActive
      ? 'OFFLINE'
      : !profile.acceptsEmergency || !presence?.emergencyEnabled
        ? 'EMERGENCY_DISABLED'
        : !presence.instantPermission
          ? 'NO_INSTANT_PERMISSION'
          : undefined;
    const service = await getPrisma().providerServiceOffering.findFirst({ where: {
      id: offeringId, kind: 'DOCTOR', providerId: profile.id, isActive: true, adminHidden: false,
      approval: 'APPROVED', mode: { in: ['ONLINE_CONSULTATION', 'EMERGENCY_CALL'] },
      species: { has: species },
    } });
    if (!service || !await offeringDeliveryAllowed(service.catalogId, service.mode) ||
      !offeringScopeApproved(service.species, scopes) ||
      !offeringCoversSpecies(service.species, species) ||
      (service.bookingModes.length && !service.bookingModes.includes('INSTANT'))) return null;
    if (service.mode === 'EMERGENCY_CALL' &&
      !(await checkDoctorEmergency(profile.id, species)).eligible) return null;
    const fee = offeringFee(service, 'INSTANT');
    if (fee === null) return null;
    return { available, feePoisha: bdtToPoisha(fee.toFixed(2)), ...(reason ? { reason } : {}) };
  }
}
