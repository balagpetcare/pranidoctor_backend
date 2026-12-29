import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  setup: vi.fn(),
  setupPut: vi.fn(),
  plan: vi.fn(),
  brands: vi.fn(),
  events: vi.fn(),
  history: vi.fn(),
  historyPost: vi.fn(),
  record: vi.fn(),
  withdrawal: vi.fn(),
  care: vi.fn(),
  complete: vi.fn(),
}));

vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: vi.fn() }));
vi.mock('../../deworming/history.service.js', () => ({
  getSetup: mocks.setup,
  updateSetup: mocks.setupPut,
  listEvents: mocks.events,
  deleteEvent: vi.fn(),
}));
vi.mock('../../deworming/history-picker.service.js', () => ({ getDewormHistory: mocks.history, recordDewormEntry: mocks.historyPost }));
vi.mock('../../deworming/owner-products.service.js', () => ({ ownerBrandsForItem: mocks.brands }));
vi.mock('../../deworming/plan.service.js', () => ({
  getOwnerPlan: mocks.plan,
  recordEventAndSync: mocks.record,
  afterEventRemoved: vi.fn(),
}));
vi.mock('../../deworming/product.service.js', () => ({ withdrawalStatus: mocks.withdrawal }));
vi.mock('../../care-plan/care-plan.service.js', () => ({ getAnimalCarePlan: mocks.care }));
vi.mock('../../care-plan/complete.service.js', () => ({ completeCareTask: mocks.complete }));

import {
  handleHistoryGet,
  handleHistoryPost,
  handleOwnerEventCreate,
  handleOwnerEvents,
  handleOwnerPlan,
  handleOwnerProducts,
  handleOwnerWithdrawal,
  handleSetupGet,
  handleSetupPut,
} from './deworming-app.adapter.js';
import { handleAnimalCare, handleTaskComplete } from './care-plan.adapter.js';
import { toOwnerDewormItemView } from '../../deworming/deworm.plan.rules.js';

const ctx = { params: Promise.resolve({ kind: 'animals', id: 'animal-test-1' }) };
const auth = { ok: true, ctx: { customerProfileId: 'customer-test-1', userId: 'user-test-1' } };
const json = async (response: Response) => (await response.json()) as Record<string, unknown>;

// Explicit regeneration records the real handler response. Normal runs compare it to the fixture.
function fixture(name: string, body: Record<string, unknown>, extra: Record<string, unknown> = {}): void {
  const path = resolve(process.cwd(), '../app-user/test/fixtures/deworming', name + '.json');
  const expected = { source: 'backend-contract-test', ...body, ...extra };
  if (process.env.UPDATE_DEWORMING_FIXTURES === '1') {
    writeFileSync(path, JSON.stringify(expected, null, 2) + '\n', 'utf8');
  }
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(expected);
}

const requestJson = (body: unknown, method = 'POST') => new Request('https://test.invalid', {
  method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

function expectType(value: unknown, type: 'string' | 'number' | 'boolean' | 'object'): void {
  expect(typeof value).toBe(type);
}

const event = {
  id: 'event-test-1', targetCode: 'TARGET_MAIN', targetNameBn: 'পরজীবী', administeredOnKey: '2026-12-20',
  weightKg: null, doseText: null, productId: null, batchNo: null, coveredCount: null,
  source: 'OWNER', verification: 'UNVERIFIED', notes: null, datePrecision: 'EXACT', ownerTypedName: null,
  reportedTimesLastYear: null,
};

const brand = {
  id: 'product-test-1', brandNameEn: 'Test Brand', brandNameBn: 'পরীক্ষা ব্র্যান্ড', companyNameBn: null,
  dosageForm: null, strengthText: null, routeBn: null, labelDoseText: null, reproNoteBn: null,
  dose: { ok: false, reason: 'NO_SPEC', messageBn: 'যাচাইকৃত মাত্রার তথ্য নেই।' },
  meatDays: null, milkHours: null, eggDays: null, priceBdt: 125, priceAsOfKey: '2026-12-01', packLabel: null, imageUrl: null,
};
const unpricedBrand = { ...brand, id: 'product-test-2', priceBdt: null, priceAsOfKey: null };

const plan = {
  available: true, vetApproved: false, reviewPending: false, needsHistoryAnswer: false,
  needsGroupSelection: false, needsLactationAnswer: false, authorizedAt: null, vetNoteBn: null,
  weight: null, items: [toOwnerDewormItemView({
    id: 'item-test-1', targetCode: 'TARGET_MAIN', targetNameBn: 'Test target',
    treatmentNo: null, plannedOnKey: '2026-12-20', windowEndKey: null,
    status: 'PLANNED', vetNoteBn: null, instructionsBn: null, engineReasons: [],
  }, '2026-12-20')!],
};

const careTask = {
  id: 'DEWORM:item-test-1', kind: 'DEWORM', titleBn: 'কৃমির ওষুধ খাওয়ান', detailBn: null,
  noteBn: [], dueKey: '2026-12-20', windowEndKey: null, state: 'DUE', approved: false,
  action: 'OPEN_DEWORM_DOSE', productHintBn: 'Test Brand',
  doseCard: { nameEn: 'Test Brand', companyBn: null, amountBn: null, weightKg: null, routeBn: 'মুখে খাওয়াতে হবে' },
};

describe('deworming owner-app response contracts', () => {
  it('asserts setup, plan, products, withdrawal, events, history envelopes and exact keys', async () => {
    mocks.auth.mockResolvedValue(auth);
    mocks.setup.mockResolvedValue({ ok: true, data: { subjectKind: 'ANIMAL', subjectId: 'animal-test-1', historyDeclaration: null } });
    mocks.plan.mockResolvedValue({ ok: true, data: plan });
    mocks.brands.mockResolvedValue({ ok: true, data: { weightKg: null, brands: [brand, unpricedBrand], reason: null } });
    mocks.withdrawal.mockResolvedValue({ intent: 'SLAUGHTER', onKey: '2026-12-20', result: { status: 'UNKNOWN' }, treatmentsConsidered: 0 });
    mocks.events.mockResolvedValue([event]);
    mocks.history.mockResolvedValue({ ok: true, data: { targets: [{ code: 'TARGET_MAIN', nameBn: 'পরজীবী', nameEn: 'Parasite' }], events: [event], declaration: null } });

    const setup = await json(await handleSetupGet(new Request('https://test.invalid'), ctx));
    fixture('setup', setup);
    const setupData = setup.data as Record<string, unknown>;
    expect(Object.keys(setupData).sort()).toEqual(['historyDeclaration', 'subjectId', 'subjectKind']);
    expectType(setupData.subjectKind, 'string'); expectType(setupData.subjectId, 'string');
    expect(setupData.historyDeclaration).toBeNull();

    const planBody = await json(await handleOwnerPlan(new Request('https://test.invalid'), ctx));
    fixture('plan', planBody);
    expect(Object.keys(planBody.data as object).sort()).toEqual(Object.keys(plan).sort());
    const item = (planBody.data as { items: Record<string, unknown>[] }).items[0]!;
    expect(Object.keys(item).sort()).toEqual(['id', 'targetCode', 'targetNameBn', 'treatmentNo', 'plannedOnKey', 'windowEndKey', 'state', 'instructionsBn', 'vetNoteBn', 'needsWeight', 'labelChecksBn'].sort());
    expect(item.state).toBe('DUE');

    const productBody = await json(await handleOwnerProducts(new Request('https://test.invalid/deworming/animals/animal-test-1/products?itemId=item-test-1&excludeProductIds=product-old&weightKg=12'), ctx));
    fixture('products', productBody);
    const productData = productBody.data as { weightKg: unknown; brands: Record<string, unknown>[]; reason: unknown };
    expect(Object.keys(productData).sort()).toEqual(['brands', 'reason', 'weightKg']);
    expect(Object.keys(productData.brands[0]!).sort()).toEqual(Object.keys(brand).sort());
    expect(productData.brands[0]!.dose).toEqual(brand.dose);
    expect(productData.brands[0]!.priceBdt).toEqual(expect.any(Number));
    expect(productData.brands[0]!.priceAsOfKey).toEqual(expect.any(String));
    expect(productData.brands[1]!.priceBdt).toBeNull();
    expect(productData.brands[1]!.priceAsOfKey).toBeNull();
    const dose = productData.brands[0]!.dose as { ok: boolean; reason: string; messageBn: string };
    expect(dose).toEqual({ ok: false, reason: 'NO_SPEC', messageBn: brand.dose.messageBn });
    expect(dose.messageBn).toEqual(expect.any(String));

    const withdrawal = await json(await handleOwnerWithdrawal(new Request('https://test.invalid/deworming/animals/animal-test-1/withdrawal?intent=SLAUGHTER&on=2026-12-20'), ctx));
    fixture('withdrawal', withdrawal);
    expect(Object.keys(withdrawal.data as object).sort()).toEqual(['intent', 'onKey', 'result', 'treatmentsConsidered']);
    expect((withdrawal.data as { result: { status: string } }).result.status).toBe('UNKNOWN');

    const events = await json(await handleOwnerEvents(new Request('https://test.invalid'), ctx));
    fixture('events-get', events);
    expect(Object.keys(events.data as object)).toEqual(['events']);
    expect(Object.keys(((events.data as { events: Record<string, unknown>[] }).events[0]!)).sort()).toEqual(Object.keys(event).sort());

    const history = await json(await handleHistoryGet(new Request('https://test.invalid'), ctx));
    fixture('history', history);
    expect(Object.keys(history.data as object).sort()).toEqual(['declaration', 'events', 'targets']);
    expect(Object.keys(((history.data as { targets: Record<string, unknown>[] }).targets[0]!)).sort()).toEqual(['code', 'nameBn', 'nameEn']);
  });

  it('asserts POST events request mapping and response shape', async () => {
    mocks.auth.mockResolvedValue(auth);
    mocks.record.mockResolvedValue({ ok: true, data: event });
    const response = await handleOwnerEventCreate(new Request('https://test.invalid', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targetCode: 'TARGET_MAIN', administeredOnKey: '2026-12-20', productId: null, weightKg: null }),
    }), ctx);
    const body = await json(response);
    fixture('events-post', body);
    expect(Object.keys(body.data as object).sort()).toEqual(Object.keys(event).sort());
    expect(mocks.record).toHaveBeenCalledWith('customer-test-1', 'ANIMAL', 'animal-test-1', expect.objectContaining({ targetCode: 'TARGET_MAIN', productId: null, weightKg: null }), { userId: 'user-test-1', role: 'OWNER' },);
  });

  it('asserts setup and history writes', async () => {
    mocks.auth.mockResolvedValue(auth);
    const setup = { subjectKind: 'ANIMAL', subjectId: 'animal-test-1', historyDeclaration: 'NONE_GIVEN' };
    mocks.setupPut.mockResolvedValue({ ok: true, data: setup });
    const setupBody = await json(await handleSetupPut(requestJson({ historyDeclaration: 'NONE_GIVEN' }, 'PUT'), ctx));
    expect(setupBody.data).toEqual(setup);
    expect(mocks.setupPut).toHaveBeenCalledWith('customer-test-1', 'ANIMAL', 'animal-test-1', { historyDeclaration: 'NONE_GIVEN' }, 'user-test-1');
    fixture('setup-put', setupBody);
    mocks.historyPost.mockResolvedValue({ ok: true, data: event });
    const historyBody = await json(await handleHistoryPost(requestJson({ targetCode: 'TARGET_MAIN' }), ctx));
    expect(historyBody.data).toEqual(event);
    expect(mocks.historyPost).toHaveBeenCalledWith('customer-test-1', 'ANIMAL', 'animal-test-1', expect.objectContaining({ targetCode: 'TARGET_MAIN' }), { userId: 'user-test-1', role: 'OWNER' });
    fixture('history-post', historyBody);
  });
});

describe('care-plan deworm contracts', () => {
  it('asserts DEWORM task shape from care read', async () => {
    mocks.auth.mockResolvedValue(auth);
    mocks.care.mockResolvedValue({ ok: true, data: { animalId: 'animal-test-1', todayKey: '2026-12-20', setup: [], buckets: [{ key: 'TODAY', tasks: [careTask] }], counts: { overdue: 0, today: 1 }, checkin: null, heldForUnwell: 0, heldForNoReport: 0, newAnimalNotice: null } });
    const body = await json(await handleAnimalCare(new Request('https://test.invalid'), ctx));
    fixture('care-get', body);
    const task = ((body.data as { buckets: { tasks: Record<string, unknown>[] }[] }).buckets[0]!.tasks[0]!);
    expect(Object.keys(task).sort()).toEqual(Object.keys(careTask).sort());
    expect(task.kind).toBe('DEWORM'); expect(task.action).toBe('OPEN_DEWORM_DOSE');
  });

  it('asserts complete request with proofUploadId, productId, typedName, weightKg', async () => {
    mocks.auth.mockResolvedValue(auth);
    mocks.complete.mockResolvedValue({ ok: true, data: { taskId: careTask.id, completed: true } });
    const input = { taskId: careTask.id, proofUploadId: 'upload-test-1', productId: 'product-test-1', typedName: null, weightKg: null };
    const body = await json(await handleTaskComplete(new Request('https://test.invalid', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }), ctx));
    expect(body.data).toEqual({ taskId: careTask.id, completed: true });
    fixture('care-task', body, { request: input });
    expect(mocks.complete).toHaveBeenCalledWith('customer-test-1', 'user-test-1', 'animal-test-1', careTask.id, { proofUploadId: 'upload-test-1', productId: 'product-test-1', typedName: null, weightKg: null });
  });

  it('returns PROOF_REQUIRED when completion omits proofUploadId', async () => {
    mocks.auth.mockResolvedValue(auth);
    mocks.complete.mockResolvedValue({ ok: false, httpStatus: 422, code: 'PROOF_REQUIRED', message: 'Proof required' });
    const response = await handleTaskComplete(requestJson({ taskId: careTask.id }), ctx);
    const body = await json(response);
    expect(response.status).toBe(422);
    expect(body).toMatchObject({ ok: false, error: { code: 'PROOF_REQUIRED' } });
    expect(mocks.complete).toHaveBeenCalledWith('customer-test-1', 'user-test-1', 'animal-test-1', careTask.id, null);
    fixture('care-proof-required', body);
  });
});
