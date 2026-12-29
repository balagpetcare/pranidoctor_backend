/**
 * The AI technician journey, run against the local dev API and the dev database.
 *
 *   npx tsx scripts/ai-technician-journey.ts
 *
 * Every row this creates is marked `JOURNEY-TEST`: the user names, the phone numbers, the animal, the batch and the
 * request notes all carry it, so anything left behind is identifiable and nothing collides with real dev data.
 *
 * The point is the behaviour that only a real database can show: two technicians accepting at once down to one winner,
 * a declined pool request staying visible to everyone else, no farmer identity before acceptance, stock moving exactly
 * once, and one technician never reading another's record or lot. Each step records the real status code and body into
 * `reports/agent-work/ai-technician-2026-12-23/journey/`.
 *
 * Refuses to run against anything but 127.0.0.1 / localhost.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PrismaClient } from '../src/generated/prisma/index.js';
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

const MARK = 'JOURNEY-TEST';
const OUT_DIR = join(
  process.cwd(),
  '..',
  'reports',
  'agent-work',
  'ai-technician-2026-12-23',
  'journey',
);

type Step = {
  step: string;
  method: string;
  path: string;
  as: string;
  status: number;
  ok: boolean;
  body: unknown;
};

const steps: Step[] = [];

function assertLocalDatabase(url: string): void {
  const host = /@([^/:]+)/.exec(url)?.[1] ?? '';
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`refusing to run: database host is ${host || 'unknown'}, not local`);
  }
}

async function main() {
  const base = process.env.JOURNEY_API_BASE?.trim() || 'http://127.0.0.1:3000';
  // Every run gets its own ids: the stock ledger is append-only by trigger, so a previous run's rows cannot be
  // deleted and the fixtures have to be unique instead of reused.
  const run = process.env.JOURNEY_RUN?.trim() || Date.now().toString(36);
  assertLocalDatabase(process.env.DATABASE_URL ?? '');
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import(
    '../src/shared/database/prisma.js'
  );
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  const { signMobileCustomerToken } = await import('../src/modules/auth/tokens/mobile-jwt.js');
  const { syncTechnicianCoverageIndex } = await import(
    '../src/modules/partner-auth/partner-coverage-index.js'
  );

  const seed = await seedFixtures(prisma, syncTechnicianCoverageIndex, run);
  console.log('journey: fixtures seeded');
  const tokens = {
    a: await signMobileCustomerToken(seed.techAUserId),
    b: await signMobileCustomerToken(seed.techBUserId),
    c: await signMobileCustomerToken(seed.techCUserId),
  };

  async function call(
    who: keyof typeof tokens,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{
    status: number;
    body: unknown;
  }> {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${tokens[who]}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      signal: AbortSignal.timeout(60_000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      /* a non-JSON body is recorded as text */
    }
    return { status: response.status, body: parsed };
  }

  async function step(
    name: string,
    who: keyof typeof tokens,
    method: string,
    path: string,
    body?: unknown,
  ) {
    const result = await call(who, method, path, body);
    console.log(`journey: ${result.status} ${method} ${path} — ${name}`);
    steps.push({
      step: name,
      method,
      path,
      as: who,
      status: result.status,
      ok: result.status >= 200 && result.status < 300,
      body: result.body,
    });
    return result;
  }

  const tech = '/api/mobile/ai-technician';

  await step('me', 'a', 'GET', `${tech}/me`);
  await step('dashboard', 'a', 'GET', `${tech}/dashboard`);
  await step(
    'new requests with counts',
    'a',
    'GET',
    `${tech}/requests?tab=new&withCounts=true`,
  );

  const detail = await step(
    'open pool detail hides the farmer',
    'a',
    'GET',
    `${tech}/requests/${seed.openRequestId}`,
  );
  const detailBody = (detail.body as { data?: { request?: Record<string, unknown> } }).data
    ?.request;
  if (!detailBody) throw new Error('open request detail missing');
  if (detailBody['farmerDisplayName'] != null) {
    throw new Error('farmer name leaked before acceptance');
  }
  if (detailBody['locationRevealed'] === true) {
    throw new Error('address revealed before acceptance');
  }

  const [acceptA, acceptB] = await Promise.all([
    step('accept by technician A', 'a', 'POST', `${tech}/requests/${seed.openRequestId}/accept`),
    step('accept by technician B', 'b', 'POST', `${tech}/requests/${seed.openRequestId}/accept`),
  ]);
  const winners = [acceptA, acceptB].filter((r) => r.status === 200);
  const losers = [acceptA, acceptB].filter((r) => r.status !== 200);
  if (winners.length !== 1 || losers.length !== 1) {
    throw new Error(
      `two technicians accepting at once must leave one winner, got ${winners.length}`,
    );
  }
  if (losers[0].status !== 409) {
    throw new Error(`the losing accept must be 409 ALREADY_TAKEN, got ${losers[0].status}`);
  }
  const winner: keyof typeof tokens = acceptA.status === 200 ? 'a' : 'b';
  const loser: keyof typeof tokens = winner === 'a' ? 'b' : 'a';

  const winnerView = await step(
    'the accepting technician sees the farmer and the address',
    winner,
    'GET',
    `${tech}/requests/${seed.openRequestId}`,
  );
  const winnerBody = (winnerView.body as { data?: { request?: Record<string, unknown> } }).data
    ?.request;
  if (winnerBody?.['locationRevealed'] !== true) {
    throw new Error('the address was not revealed to the technician who accepted');
  }
  if (typeof winnerBody?.['farmerDisplayName'] !== 'string' || !winnerBody['farmerDisplayName']) {
    throw new Error('the farmer name was not revealed after acceptance');
  }

  const loserView = await step(
    'the losing technician can no longer see it',
    loser,
    'GET',
    `${tech}/requests/${seed.openRequestId}`,
  );
  if (loserView.status !== 404) {
    throw new Error(`assigned request must not be readable by another technician (${loserView.status})`);
  }

  const decline = await step(
    'decline an open pool request',
    'c',
    'POST',
    `${tech}/requests/${seed.declineRequestId}/decline`,
    { reason: `${MARK} দুরত্ব বেশি` },
  );
  if (decline.status !== 200) throw new Error(`decline failed: ${decline.status}`);

  const cList = await step(
    'the declining technician no longer lists it',
    'c',
    'GET',
    `${tech}/requests?tab=new`,
  );
  const aList = await step(
    'another technician still lists the declined request',
    'a',
    'GET',
    `${tech}/requests?tab=new`,
  );
  const idsOf = (body: unknown): string[] =>
    ((body as { data?: { items?: { id: string }[] } }).data?.items ?? []).map((i) => i.id);
  if (idsOf(cList.body).includes(seed.declineRequestId)) {
    throw new Error('a declined pool request is still in the declining technician list');
  }
  if (!idsOf(aList.body).includes(seed.declineRequestId)) {
    throw new Error('a declined pool request disappeared for everyone else');
  }

  await step('accept the declined request myself', 'a', 'POST', `${tech}/requests/${seed.declineRequestId}/accept`);
  await step('on the way', 'a', 'POST', `${tech}/requests/${seed.declineRequestId}/status`, {
    status: 'ON_THE_WAY',
  });
  await step('arrived', 'a', 'POST', `${tech}/requests/${seed.declineRequestId}/status`, {
    status: 'ARRIVED',
  });
  await step('in progress', 'a', 'POST', `${tech}/requests/${seed.declineRequestId}/status`, {
    status: 'IN_PROGRESS',
  });

  const before = await prisma.technicianSemenInventory.findUniqueOrThrow({
    where: { id: seed.lotId },
    select: { currentQuantity: true, usedQuantity: true },
  });

  const complete = await step('complete with two straws', 'a', 'POST', `${tech}/requests/${seed.declineRequestId}/complete`, {
    serviceDate: new Date().toISOString(),
    animalType: 'CATTLE',
    serviceNote: `${MARK} ক্রসব্রিড গাভী, স্বাভাবিক হিট`,
    breedOrSemenType: `${MARK} ক্রসব্রিড`,
    semenBatchId: seed.batchId,
    strawCount: 2,
    heatObservation: `${MARK} সকাল থেকে বারবার লাফাচ্ছে`,
    totalFee: '1350',
    paymentStatus: 'CASH_PAID',
  });
  if (complete.status !== 200) throw new Error(`completion failed: ${complete.status}`);
  const recordId = (complete.body as { data?: { record?: { id: string } } }).data?.record?.id;
  if (!recordId) throw new Error('completion returned no record id');

  const after = await prisma.technicianSemenInventory.findUniqueOrThrow({
    where: { id: seed.lotId },
    select: { currentQuantity: true, usedQuantity: true },
  });
  if (before.currentQuantity - after.currentQuantity !== 2) {
    throw new Error(
      `stock must fall by exactly 2: ${before.currentQuantity} → ${after.currentQuantity}`,
    );
  }

  const again = await step(
    'completing twice is refused',
    'a',
    'POST',
    `${tech}/requests/${seed.declineRequestId}/complete`,
    {
      serviceDate: new Date().toISOString(),
      animalType: 'CATTLE',
      serviceNote: `${MARK} আবার`,
      semenBatchId: seed.batchId,
      strawCount: 2,
      totalFee: '1350',
    },
  );
  if (again.status !== 409) throw new Error(`second completion must be 409, got ${again.status}`);
  const afterRetry = await prisma.technicianSemenInventory.findUniqueOrThrow({
    where: { id: seed.lotId },
    select: { currentQuantity: true },
  });
  if (afterRetry.currentQuantity !== after.currentQuantity) {
    throw new Error('a refused second completion moved stock again');
  }

  await step('read my own record', 'a', 'GET', `${tech}/records/${recordId}`);
  const foreignRecord = await step(
    'another technician cannot read my record',
    'b',
    'GET',
    `${tech}/records/${recordId}`,
  );
  if (foreignRecord.status === 200) throw new Error("another technician read someone else's record");

  await step('my own lot', 'a', 'GET', `${tech}/company-stock/${seed.lotId}`);
  const foreignLot = await step(
    'another technician cannot read my lot',
    'b',
    'GET',
    `${tech}/company-stock/${seed.lotId}`,
  );
  if (foreignLot.status === 200) throw new Error("another technician read someone else's lot");

  await step('earnings', 'a', 'GET', `${tech}/earnings`);
  await step('follow ups', 'a', 'GET', `${tech}/followups`);
  await step('chat thread', 'a', 'POST', `${tech}/requests/${seed.declineRequestId}/chat`);
  await step('completed request detail', 'a', 'GET', `${tech}/requests/${seed.declineRequestId}`);
  await step(
    'pregnancy check date is stored as sent',
    'a',
    'POST',
    `${tech}/records/${recordId}/pregnancy-check`,
    {
      checkedOn: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
      result: 'UNKNOWN',
      note: `${MARK} এখনও জানা যায়নি`,
    },
  );

  const stored = await prisma.aiServiceRecord.findUniqueOrThrow({
    where: { id: recordId },
    select: { pregnancyCheckDate: true, totalFee: true, strawCount: true },
  });

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(
    join(OUT_DIR, 'steps.json'),
    `${JSON.stringify({ base, run, mark: MARK, seed, steps, stock: { before, after, stored } }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(join(OUT_DIR, 'transcript.md'), transcript(base, run, seed, steps, { before, after, stored }), 'utf8');

  const failed = steps.filter((s) => !s.ok);
  console.log(`journey: ${steps.length} steps, ${failed.length} non-2xx`);
  for (const item of steps) {
    console.log(`  ${item.status} ${item.method} ${item.path} (${item.step})`);
  }
  console.log(`stock ${before.currentQuantity} → ${after.currentQuantity}`);
  await disconnectPrisma();
  if (failed.length) process.exitCode = 1;
}

function transcript(
  base: string,
  run: string,
  seed: Record<string, string>,
  steps: Step[],
  stock: { before: unknown; after: unknown; stored: unknown },
): string {
  const lines = [
    `# AI technician journey — ${MARK} — run ${run}`,
    '',
    `API: ${base}`,
    `Database: local dev (127.0.0.1)`,
    '',
    '## Seeded rows (all names carry the mark)',
    '',
    ...Object.entries(seed).map(([key, value]) => `- ${key}: \`${value}\``),
    '',
    '## Steps and real responses',
    '',
  ];
  for (const item of steps) {
    lines.push(`### ${item.step}`, '', `\`${item.method} ${item.path}\` as technician ${item.as.toUpperCase()}`, '');
    lines.push(`Status ${item.status}`, '', '```json', JSON.stringify(item.body, null, 2), '```', '');
  }
  lines.push('## Stock', '', '```json', JSON.stringify(stock, null, 2), '```', '');
  return lines.join('\n');
}

type Prisma = PrismaClient;

async function seedFixtures(
  prisma: Prisma,
  syncIndex: (tx: Prisma, technicianProfileId: string) => Promise<number>,
  run: string,
): Promise<Record<string, string>> {
  const area = await prisma.area.findFirst({
    where: { type: 'UPAZILA', isActive: true, parent: { is: { type: 'DISTRICT', isActive: true } } },
    select: { id: true, name: true, nameBn: true, parentId: true },
    orderBy: { id: 'asc' },
  });
  if (!area?.parentId) throw new Error('no upazila with a district parent in the area tree');
  const district = await prisma.area.findUniqueOrThrow({
    where: { id: area.parentId },
    select: { id: true, name: true, nameBn: true },
  });
  const districtName = district.nameBn?.trim() || district.name;
  const upazilaName = area.nameBn?.trim() || area.name;

  // Digits-only token for a unique phone per run; the email slug is the run id itself.
  const digits = [...run].map((c) => c.charCodeAt(0) % 10).join('');

  async function technician(label: string) {
    const user = await prisma.user.create({
      data: {
        email: `journey-${run}-${label}@test.invalid`,
        phone: `+8801${digits}${label.charCodeAt(0) - 96}`,
        passwordHash: 'journey-test-no-login',
        role: 'AI_TECHNICIAN',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    const profile = await prisma.aiTechnicianProfile.create({
      data: {
        userId: user.id,
        displayName: `${MARK} প্রজনন কর্মী ${label.toUpperCase()}`,
        providerStatus: 'ACTIVE',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        district: districtName,
        upazila: upazilaName,
        serviceFeeBdt: '250',
      },
      select: { id: true },
    });
    await prisma.aiTechnicianProfileArea.create({
      data: { aiTechnicianId: profile.id, areaId: area.id },
    });
    await syncIndex(prisma, profile.id);
    return { userId: user.id, profileId: profile.id };
  }

  const a = await technician('a');
  const b = await technician('b');
  const c = await technician('c');

  const farmer = await prisma.user.create({
    data: {
      email: `journey-${run}-farmer@test.invalid`,
      phone: `+8801${digits}99`,
      passwordHash: 'journey-test-no-login',
      role: 'CUSTOMER',
      status: 'ACTIVE',
    },
    select: { id: true },
  });
  // Without a profile the name reveal after acceptance is untestable: the serialiser reads this field.
  await prisma.customerProfile.create({
    data: { userId: farmer.id, displayName: `${MARK} কৃষক`, locale: 'bn-BD' },
  });

  const service = await prisma.aiTechnicianService.create({
    data: {
      aiTechnicianId: a.profileId,
      title: `${MARK} কৃত্রিম প্রজনন`,
      animalType: 'CATTLE',
      breedOrSemenType: 'ক্রসব্রিড',
      basePrice: '1200',
      visitFee: '150',
      status: 'ACTIVE',
      isAvailable: true,
    },
    select: { id: true },
  });

  const provider = await prisma.semenProvider.create({
    data: {
      slug: `journey-test-provider-${run}`,
      name: `${MARK} Semen Company`,
      nameBn: `${MARK} সিমেন কোম্পানি`,
      isActive: true,
    },
    select: { id: true },
  });

  const batch = await prisma.semenBatch.create({
    data: {
      semenProviderId: provider.id,
      batchNo: `${MARK}-${run}-BATCH-1`,
      producedOn: new Date('2026-06-01T00:00:00.000Z'),
      expiresOn: new Date('2027-06-01T00:00:00.000Z'),
      strawsTotal: 50,
      strawsAvailable: 50,
      status: 'APPROVED',
      verifiedAt: new Date(),
    },
    select: { id: true },
  });

  const lot = await prisma.technicianSemenInventory.create({
    data: {
      aiTechnicianServiceId: service.id,
      currentQuantity: 10,
      usedQuantity: 0,
      batchNumber: `${MARK}-${run}-BATCH-1`,
      semenBatchId: batch.id,
      expiryDate: new Date('2027-06-01T00:00:00.000Z'),
      isActive: true,
      sourceNote: `${MARK} কোম্পানি থেকে`,
    },
    select: { id: true },
  });

  async function request(label: string) {
    return prisma.aiServiceRequest.create({
      data: {
        customerUserId: farmer.id,
        serviceId: service.id,
        animalType: 'CATTLE',
        breed: 'ক্রসব্রিড',
        animalAge: '3',
        lastHeatDate: new Date(Date.now() - 12 * 3600 * 1000),
        heatSymptoms: `${MARK} সকাল থেকে বারবার লাফাচ্ছে`,
        previousAiHistory: `${MARK} আগে একবার`,
        district: districtName,
        upazila: upazilaName,
        unionOrArea: null,
        addressDetail: `${MARK} বাড়ি ${label}, রাস্তা ২`,
        preferredTime: `${MARK} আজ দুপুরের আগে`,
        status: 'PENDING',
        estimatedFee: '1350',
        paymentStatus: 'UNPAID',
      },
      select: { id: true },
    });
  }

  const open = await request('১');
  const decline = await request('২');

  return {
    techAUserId: a.userId,
    techAProfileId: a.profileId,
    techBUserId: b.userId,
    techBProfileId: b.profileId,
    techCUserId: c.userId,
    techCProfileId: c.profileId,
    farmerUserId: farmer.id,
    serviceId: service.id,
    providerId: provider.id,
    batchId: batch.id,
    lotId: lot.id,
    openRequestId: open.id,
    declineRequestId: decline.id,
    district: districtName,
    upazila: upazilaName,
  };
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
