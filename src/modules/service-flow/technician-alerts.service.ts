/**
 * The four technician alerts that nobody was emitting: low stock, expiry, a delivery on the way, and a pregnancy
 * check falling due.
 *
 * Every one of them goes through `notifyAiEvent`, which de-duplicates on (user, event, subject), so this sweeper can
 * run as often as it likes and the technician still sees one row per lot, per delivery and per record. That also means
 * a lot that recovers and falls again does not alert twice — the trade is deliberate: a repeat alert on the same lot
 * would be noise, and the shelf screen already shows the current number.
 *
 * Nothing here throws out of the sweep: one bad row must not stop the other three alerts, and a sweep that dies is a
 * sweep that silently stops running.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { AiEvent, notifyAiEvent } from './ai-notify.js';

const EXPIRY_WINDOW_DAYS = 14;

/** Dhaka is UTC+6 with no daylight saving, so the offset is a constant and not a locale lookup. */
function dhakaDayStart(now: Date): Date {
  const shifted = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - 6 * 60 * 60 * 1000);
}

function dayLabel(at: Date): string {
  const shifted = new Date(at.getTime() + 6 * 60 * 60 * 1000);
  const day = `${shifted.getUTCDate()}`.padStart(2, '0');
  const month = `${shifted.getUTCMonth() + 1}`.padStart(2, '0');
  return `${day}/${month}/${shifted.getUTCFullYear()}`;
}

export type TechnicianAlertSweepResult = {
  lowStock: number;
  expiry: number;
  deliveryIncoming: number;
  pregnancyCheckDue: number;
};

/** One sweep of all four alerts, bounded per alert so a large database cannot turn this into an unbounded walk. */
export async function dispatchTechnicianAlerts(
  now: Date = new Date(),
  limit = 200,
): Promise<TechnicianAlertSweepResult> {
  const result: TechnicianAlertSweepResult = {
    lowStock: 0,
    expiry: 0,
    deliveryIncoming: 0,
    pregnancyCheckDue: 0,
  };

  result.lowStock = await sweepLowStock(limit);
  result.expiry = await sweepExpiry(now, limit);
  result.deliveryIncoming = await sweepDeliveryIncoming(limit);
  result.pregnancyCheckDue = await sweepPregnancyChecks(now, limit);
  return result;
}

async function sweepLowStock(limit: number): Promise<number> {
  const prisma = getPrisma();
  try {
    const lots = await prisma.technicianSemenInventory.findMany({
      where: { isActive: true, currentQuantity: { gt: 0 }, minStockAlert: { not: null } },
      select: {
        id: true,
        currentQuantity: true,
        reservedQuantity: true,
        minStockAlert: true,
        batchNumber: true,
        aiTechnicianService: {
          select: { title: true, aiTechnician: { select: { userId: true } } },
        },
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });
    let sent = 0;
    for (const lot of lots) {
      const available = lot.currentQuantity - lot.reservedQuantity;
      if (lot.minStockAlert == null || available > lot.minStockAlert) continue;
      const bull = lot.aiTechnicianService?.title ?? lot.batchNumber ?? '';
      const wrote = await notifyAiEvent({
        userId: lot.aiTechnicianService.aiTechnician.userId,
        event: AiEvent.TECH_LOW_STOCK,
        title: 'স্ট্র কমে গেছে',
        body: available <= 0
          ? `${bull} ব্যাচে আর স্ট্র নেই। নতুন ডেলিভারি নিন।`
          : `${bull} ব্যাচে মাত্র ${available}টি স্ট্র বাকি। নতুন ডেলিভারি নিন।`,
        refs: { lotId: lot.id },
      });
      if (wrote) sent += 1;
    }
    return sent;
  } catch (error) {
    console.error('[technician-alerts] low-stock sweep failed', error);
    return 0;
  }
}

async function sweepExpiry(now: Date, limit: number): Promise<number> {
  const prisma = getPrisma();
  try {
    const until = new Date(now.getTime() + EXPIRY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const lots = await prisma.technicianSemenInventory.findMany({
      where: {
        isActive: true,
        currentQuantity: { gt: 0 },
        OR: [{ expiryDate: { not: null, lte: until } }, { semenBatch: { is: { expiresOn: { not: null, lte: until } } } }],
      },
      select: {
        id: true,
        expiryDate: true,
        currentQuantity: true,
        batchNumber: true,
        semenBatch: { select: { expiresOn: true } },
        aiTechnicianService: {
          select: { title: true, aiTechnician: { select: { userId: true } } },
        },
      },
      orderBy: { expiryDate: 'asc' },
      take: limit,
    });
    let sent = 0;
    for (const lot of lots) {
      const expiresOn = lot.expiryDate ?? lot.semenBatch?.expiresOn ?? null;
      if (expiresOn == null) continue;
      const bull = lot.aiTechnicianService?.title ?? lot.batchNumber ?? '';
      const expired = expiresOn.getTime() < now.getTime();
      const wrote = await notifyAiEvent({
        userId: lot.aiTechnicianService.aiTechnician.userId,
        event: AiEvent.TECH_EXPIRY,
        title: expired ? 'স্ট্রের মেয়াদ শেষ' : 'স্ট্রের মেয়াদ শেষ হচ্ছে',
        body: expired
          ? `${bull} ব্যাচের ${lot.currentQuantity}টি স্ট্রের মেয়াদ ${dayLabel(expiresOn)} তারিখে শেষ হয়েছে। বাদ দিন।`
          : `${bull} ব্যাচের ${lot.currentQuantity}টি স্ট্রের মেয়াদ ${dayLabel(expiresOn)} তারিখে শেষ হবে।`,
        refs: { lotId: lot.id },
      });
      if (wrote) sent += 1;
    }
    return sent;
  } catch (error) {
    console.error('[technician-alerts] expiry sweep failed', error);
    return 0;
  }
}

async function sweepDeliveryIncoming(limit: number): Promise<number> {
  const prisma = getPrisma();
  try {
    const issues = await prisma.stockIssue.findMany({
      where: { status: 'IN_TRANSIT' },
      select: {
        id: true,
        quantityIssued: true,
        issuedAt: true,
        batch: { select: { batchNo: true } },
        link: {
          select: {
            technician: { select: { userId: true } },
            organization: { select: { nameBn: true, nameEn: true } },
          },
        },
      },
      orderBy: { issuedAt: 'asc' },
      take: limit,
    });
    let sent = 0;
    for (const issue of issues) {
      const company = issue.link.organization?.nameBn ?? issue.link.organization?.nameEn ?? '';
      const batch = issue.batch?.batchNo ?? '';
      const wrote = await notifyAiEvent({
        userId: issue.link.technician.userId,
        event: AiEvent.TECH_DELIVERY_INCOMING,
        title: 'ডেলিভারি পথে আছে',
        body: `${company} থেকে ${batch} ব্যাচের ${issue.quantityIssued}টি স্ট্র আসছে। হাতে পাওয়ার পর গ্রহণ করুন।`,
        refs: { lotId: issue.id },
      });
      if (wrote) sent += 1;
    }
    return sent;
  } catch (error) {
    console.error('[technician-alerts] delivery sweep failed', error);
    return 0;
  }
}

async function sweepPregnancyChecks(now: Date, limit: number): Promise<number> {
  const prisma = getPrisma();
  try {
    const today = dhakaDayStart(now);
    const records = await prisma.aiServiceRecord.findMany({
      where: {
        pregnancyCheckDate: { not: null, lte: today },
        pregnancyChecks: { none: {} },
      },
      select: {
        id: true,
        pregnancyCheckDate: true,
        animalType: true,
        animal: { select: { name: true } },
        technicianProfile: { select: { userId: true } },
      },
      orderBy: { pregnancyCheckDate: 'asc' },
      take: limit,
    });
    let sent = 0;
    for (const record of records) {
      const due = record.pregnancyCheckDate;
      if (due == null) continue;
      const who = (record.animal?.name ?? '').trim();
      const wrote = await notifyAiEvent({
        userId: record.technicianProfile.userId,
        event: AiEvent.PREGNANCY_CHECK_DUE,
        title: 'গর্ভ পরীক্ষার সময় হয়েছে',
        body: who.length === 0
          ? `${dayLabel(due)} তারিখের গর্ভ পরীক্ষাটি এখনো হয়নি।`
          : `${who}-এর গর্ভ পরীক্ষা ${dayLabel(due)} তারিখে করার কথা ছিল। এখনো হয়নি।`,
        refs: { recordId: record.id },
      });
      if (wrote) sent += 1;
    }
    return sent;
  } catch (error) {
    console.error('[technician-alerts] pregnancy-check sweep failed', error);
    return 0;
  }
}

let timer: NodeJS.Timeout | null = null;

/**
 * Registers the sweep on an interval. The cadence is 15 minutes rather than the service sweeper's 30 seconds: none of
 * these four facts changes quickly, and the dedupe makes a tighter interval pointless.
 */
export function startTechnicianAlertsSweeper(
  intervalMs = 15 * 60_000,
  onError: (error: unknown) => void = console.error,
): () => void {
  if (timer) return () => undefined;
  let running = false;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    dispatchTechnicianAlerts()
      .catch(onError)
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref?.();
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
}
