/**
 * Shop account reads and writes that are not an order: addresses, areas, wishlist, stock alerts,
 * coupons, the customer's own issued prescriptions, and the counts S16 shows.
 */
import {
  prisma,
  pickImageUrl,
  medicineImageUrls,
  numberOrNull,
  toNumber,
  ShopError,
  availabilityOf,
  prescriptionRequired,
  isPurchasable,
  type Availability,
  type ShopKind,
  type StockState,
} from './shop.shared.js';
import { readShopSettings } from './shop.settings.js';

const round2 = (n: number): number => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Areas (S14: district, upazila, union from the existing area data)
// ---------------------------------------------------------------------------

type AreaNode = { id: string; nameBn: string; nameEn: string };

const areaName = (row: { nameBn: string | null; nameEn: string | null; name: string }, prefer: 'bn' | 'en') =>
  prefer === 'bn' ? (row.nameBn ?? row.name) : (row.nameEn ?? row.name);

export async function listAreas(parent: 'division' | 'district' | 'upazila', parentId?: string): Promise<AreaNode[]> {
  if (parent === 'division') {
    const rows = await prisma().division.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, nameBn: true, nameEn: true } });
    return rows.map((r) => ({ id: r.id, nameBn: areaName(r, 'bn'), nameEn: areaName(r, 'en') }));
  }
  if (!parentId) throw new ShopError(422, 'VALIDATION_ERROR', 'এলাকার তথ্য সম্পূর্ণ নয়।');
  if (parent === 'district') {
    const rows = await prisma().district.findMany({ where: { divisionId: parentId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, nameBn: true, nameEn: true } });
    return rows.map((r) => ({ id: r.id, nameBn: areaName(r, 'bn'), nameEn: areaName(r, 'en') }));
  }
  const rows = await prisma().upazila.findMany({ where: { districtId: parentId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, nameBn: true, nameEn: true } });
  return rows.map((r) => ({ id: r.id, nameBn: areaName(r, 'bn'), nameEn: areaName(r, 'en') }));
}

export async function listUnions(upazilaId: string): Promise<AreaNode[]> {
  const rows = await prisma().union.findMany({ where: { upazilaId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, nameBn: true, nameEn: true } });
  return rows.map((r) => ({ id: r.id, nameBn: areaName(r, 'bn'), nameEn: areaName(r, 'en') }));
}

/**
 * F6: the nearest upazila to a position. Checked 2026-12: Division, District, Upazila and Union hold
 * no coordinates at all (0 of 494 upazilas), so there is nothing to measure. The app saves the
 * position and asks the customer to pick the area; nothing is guessed.
 *
 * ponytail: add a centroid per upazila and this becomes `ORDER BY distance LIMIT 5`.
 */
export async function nearestAreas(lat: number, lng: number): Promise<AreaNode[]> {
  void lat;
  void lng;
  return [];
}

// ---------------------------------------------------------------------------
// Addresses (S14)
// ---------------------------------------------------------------------------

export type AddressView = {
  id: string;
  label: string | null;
  recipientName: string;
  /** Masked: the shop screens never show a full phone number. */
  phoneMasked: string;
  divisionId: string | null;
  districtId: string | null;
  upazilaId: string | null;
  unionId: string | null;
  /** `dhaka-north` | `dhaka-south` when the customer is inside a city corporation. */
  cityCorporation: string | null;
  wardNo: string | null;
  areaText: string;
  addressLine: string;
  landmark: string | null;
  /** "মিরপুর ২, ওয়ার্ড ৭, ঢাকা উত্তর সিটি, ঢাকা" — built on the server from the names. */
  line: string;
  /** Personal: only the customer's own address and the staff order page ever get these. */
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
};

/** The two city corporations a Dhaka address can be in, and how many wards each has. Used by the app too. */
export const CITY_CORPORATIONS: ReadonlyArray<{ key: string; nameBn: string; nameEn: string; wards: number }> = [
  { key: 'dhaka-north', nameBn: 'ঢাকা উত্তর সিটি', nameEn: 'Dhaka North City', wards: 54 },
  { key: 'dhaka-south', nameBn: 'ঢাকা দক্ষিণ সিটি', nameEn: 'Dhaka South City', wards: 75 },
];

/** Bengali digits as English, so a ward typed in either script is stored the same. */
const BN_DIGITS: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };

export function englishDigits(text: string): string {
  return text.replace(/[০-৯]/g, (d) => BN_DIGITS[d] ?? d);
}

/** F8: `01[3-9]` then eight digits. Bengali digits accepted, stored as English. */
export function normalisePhone(raw: string): string | null {
  const digits = englishDigits(raw).replace(/[\s-]/g, '');
  return /^01[3-9]\d{8}$/.test(digits) ? digits : null;
}

/** `01712345678` -> `01712****78`. The last two digits stay so the customer can tell two numbers apart. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 6) return '•'.repeat(Math.max(0, digits.length));
  return `${digits.slice(0, 5)}${'•'.repeat(Math.max(0, digits.length - 7))}${digits.slice(-2)}`;
}

type AddressRow = {
  id: string;
  label: string | null;
  recipientName: string;
  phone: string;
  divisionId: string | null;
  districtId: string | null;
  upazilaId: string | null;
  unionId: string | null;
  cityCorporation: string | null;
  wardNo: string | null;
  areaText: string;
  addressLine: string;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
};

/** The line the list and the checkout show. Names come from the area tables, never from the customer. */
async function readableLines(rows: AddressRow[]): Promise<Map<string, string>> {
  const districtIds = [...new Set(rows.map((r) => r.districtId).filter((id): id is string => Boolean(id)))];
  const upazilaIds = [...new Set(rows.map((r) => r.upazilaId).filter((id): id is string => Boolean(id)))];
  const [districts, upazilas] = await Promise.all([
    districtIds.length
      ? prisma().district.findMany({ where: { id: { in: districtIds } }, select: { id: true, name: true, nameBn: true, nameEn: true } })
      : Promise.resolve([]),
    upazilaIds.length
      ? prisma().upazila.findMany({ where: { id: { in: upazilaIds } }, select: { id: true, name: true, nameBn: true, nameEn: true } })
      : Promise.resolve([]),
  ]);
  const districtName = new Map(districts.map((d) => [d.id, areaName(d, 'bn')]));
  const upazilaName = new Map(upazilas.map((u) => [u.id, areaName(u, 'bn')]));
  const cityName = new Map(CITY_CORPORATIONS.map((c) => [c.key, c.nameBn]));
  const out = new Map<string, string>();
  for (const row of rows) {
    const bits = [
      row.areaText,
      row.wardNo !== null ? `ওয়ার্ড ${row.wardNo}` : null,
      row.cityCorporation ? (cityName.get(row.cityCorporation) ?? null) : null,
      row.upazilaId ? (upazilaName.get(row.upazilaId) ?? null) : null,
      row.districtId ? (districtName.get(row.districtId) ?? null) : null,
    ].filter((bit): bit is string => Boolean(bit && bit.trim()));
    out.set(row.id, [...new Set(bits)].join(', '));
  }
  return out;
}

const addressView = (row: AddressRow, line: string): AddressView => ({
  id: row.id,
  label: row.label,
  recipientName: row.recipientName,
  phoneMasked: maskPhone(row.phone),
  divisionId: row.divisionId,
  districtId: row.districtId,
  upazilaId: row.upazilaId,
  unionId: row.unionId,
  cityCorporation: row.cityCorporation,
  wardNo: row.wardNo,
  areaText: row.areaText,
  addressLine: row.addressLine,
  landmark: row.landmark,
  line,
  latitude: row.latitude,
  longitude: row.longitude,
  isDefault: row.isDefault,
});

export async function listAddresses(userId: string): Promise<AddressView[]> {
  const rows = await prisma().shopAddress.findMany({
    where: { userId, deletedAt: null },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  });
  const lines = await readableLines(rows);
  return rows.map((row) => addressView(row, lines.get(row.id) ?? row.areaText));
}

export type AddressInput = {
  label?: string | undefined;
  recipientName: string;
  phone: string;
  divisionId?: string | undefined;
  districtId?: string | undefined;
  upazilaId?: string | undefined;
  unionId?: string | undefined;
  cityCorporation?: string | undefined;
  /** Typed by the customer, Bengali or English digits. Validated against the corporation's wards. */
  wardNo?: string | undefined;
  areaText?: string | undefined;
  addressLine: string;
  landmark?: string | undefined;
  isDefault?: boolean | undefined;
  latitude?: number | undefined;
  longitude?: number | undefined;
  accuracyM?: number | undefined;
  locationTakenAt?: Date | undefined;
};

/**
 * F3/F4/F7: the three selects must belong together, and a city corporation needs a ward inside its
 * range. Checked on the server, so a phone that skips the app's rules cannot store a broken address.
 */
async function checkedArea(input: AddressInput): Promise<{
  divisionId: string;
  districtId: string;
  upazilaId: string | null;
  cityCorporation: string | null;
  wardNo: string | null;
}> {
  const divisionId = input.divisionId?.trim() ?? '';
  const districtId = input.districtId?.trim() ?? '';
  if (!divisionId || !districtId) throw new ShopError(422, 'AREA_REQUIRED', 'বিভাগ ও জেলা বেছে নিন।');
  const district = await prisma().district.findFirst({
    where: { id: districtId, isActive: true },
    select: { id: true, divisionId: true, name: true, nameBn: true, nameEn: true },
  });
  if (!district || district.divisionId !== divisionId) {
    throw new ShopError(422, 'AREA_MISMATCH', 'জেলাটি এই বিভাগের নয়। আবার বেছে নিন।');
  }

  const cityCorporation = input.cityCorporation?.trim() || null;
  if (cityCorporation) {
    const city = CITY_CORPORATIONS.find((c) => c.key === cityCorporation);
    if (!city) throw new ShopError(422, 'VALIDATION_ERROR', 'সিটি কর্পোরেশনটি সঠিক নয়।');
    const districtText = `${district.name} ${district.nameBn ?? ''} ${district.nameEn ?? ''}`;
    if (!/dhaka|ঢাকা/i.test(districtText)) {
      throw new ShopError(422, 'VALIDATION_ERROR', 'সিটি কর্পোরেশন কেবল ঢাকা জেলার জন্য।');
    }
    const ward = englishDigits((input.wardNo ?? '').trim()).replace(/^0+(?=\d)/, '');
    if (!ward) throw new ShopError(422, 'WARD_REQUIRED', 'ওয়ার্ড নম্বর লিখুন।');
    if (!/^\d{1,2}$/.test(ward) || Number(ward) < 1 || Number(ward) > city.wards) {
      throw new ShopError(422, 'WARD_OUT_OF_RANGE', `${city.nameBn} কর্পোরেশনে ওয়ার্ড ১ থেকে ${city.wards}।`);
    }
    return { divisionId, districtId, upazilaId: null, cityCorporation, wardNo: ward };
  }

  const upazilaId = input.upazilaId?.trim() ?? '';
  if (!upazilaId) throw new ShopError(422, 'AREA_REQUIRED', 'উপজেলা বা সিটি বেছে নিন।');
  const upazila = await prisma().upazila.findFirst({ where: { id: upazilaId, isActive: true }, select: { districtId: true } });
  if (!upazila || upazila.districtId !== districtId) {
    throw new ShopError(422, 'AREA_MISMATCH', 'উপজেলাটি এই জেলার নয়। আবার বেছে নিন।');
  }
  return { divisionId, districtId, upazilaId, cityCorporation: null, wardNo: null };
}

/** The columns every write shares; `phone` is already normalised by the caller. */
function addressData(input: AddressInput, area: Awaited<ReturnType<typeof checkedArea>>) {
  return {
    label: input.label?.trim() || null,
    recipientName: input.recipientName.trim(),
    divisionId: area.divisionId,
    districtId: area.districtId,
    upazilaId: area.upazilaId,
    unionId: input.unionId?.trim() || null,
    cityCorporation: area.cityCorporation,
    wardNo: area.wardNo,
    areaText: input.areaText?.trim() || '',
    addressLine: input.addressLine.trim(),
    landmark: input.landmark?.trim() || null,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    accuracyM: input.accuracyM ?? null,
    locationTakenAt: input.locationTakenAt ?? null,
  };
}

export async function createAddress(userId: string, input: AddressInput): Promise<AddressView> {
  const existing = await prisma().shopAddress.count({ where: { userId, deletedAt: null } });
  if (existing >= 20) throw new ShopError(422, 'ADDRESS_LIMIT', 'সর্বোচ্চ ২০টি ঠিকানা রাখা যায়।');
  const phone = normalisePhone(input.phone);
  if (!phone) throw new ShopError(422, 'PHONE_INVALID', 'মোবাইল নম্বরটি ০১ দিয়ে শুরু করে ১১ ডিজিট লিখুন।');
  const area = await checkedArea(input);
  const isDefault = input.isDefault === true || existing === 0;
  const created = await prisma().$transaction(async (tx) => {
    if (isDefault) await tx.shopAddress.updateMany({ where: { userId, deletedAt: null }, data: { isDefault: false } });
    return tx.shopAddress.create({ data: { userId, phone, isDefault, ...addressData(input, area) } });
  });
  const lines = await readableLines([created]);
  return addressView(created, lines.get(created.id) ?? created.areaText);
}

export async function updateAddress(userId: string, id: string, input: AddressInput): Promise<AddressView> {
  const found = await prisma().shopAddress.findFirst({ where: { id, userId, deletedAt: null }, select: { id: true, phone: true } });
  if (!found) throw new ShopError(404, 'ADDRESS_NOT_FOUND', 'ঠিকানাটি পাওয়া যায়নি।');
  // F8: an empty phone field keeps the number already saved.
  const phone = input.phone.trim() ? normalisePhone(input.phone) : found.phone;
  if (!phone) throw new ShopError(422, 'PHONE_INVALID', 'মোবাইল নম্বরটি ০১ দিয়ে শুরু করে ১১ ডিজিট লিখুন।');
  const area = await checkedArea(input);
  const updated = await prisma().$transaction(async (tx) => {
    if (input.isDefault === true) await tx.shopAddress.updateMany({ where: { userId, deletedAt: null, id: { not: id } }, data: { isDefault: false } });
    return tx.shopAddress.update({
      where: { id },
      data: { phone, ...addressData(input, area), ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}) },
    });
  });
  const lines = await readableLines([updated]);
  return addressView(updated, lines.get(updated.id) ?? updated.areaText);
}

/** Soft delete: an order snapshot already holds its own copy, but the row stays for support. */
export async function deleteAddress(userId: string, id: string): Promise<void> {
  const found = await prisma().shopAddress.findFirst({ where: { id, userId, deletedAt: null }, select: { id: true, isDefault: true } });
  if (!found) throw new ShopError(404, 'ADDRESS_NOT_FOUND', 'ঠিকানাটি পাওয়া যায়নি।');
  await prisma().$transaction(async (tx) => {
    await tx.shopAddress.update({ where: { id }, data: { deletedAt: new Date(), isDefault: false } });
    if (found.isDefault) {
      const next = await tx.shopAddress.findFirst({ where: { userId, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (next) await tx.shopAddress.update({ where: { id: next.id }, data: { isDefault: true } });
    }
  });
}

export async function setDefaultAddress(userId: string, id: string): Promise<void> {
  const found = await prisma().shopAddress.findFirst({ where: { id, userId, deletedAt: null }, select: { id: true } });
  if (!found) throw new ShopError(404, 'ADDRESS_NOT_FOUND', 'ঠিকানাটি পাওয়া যায়নি।');
  await prisma().$transaction(async (tx) => {
    await tx.shopAddress.updateMany({ where: { userId, deletedAt: null }, data: { isDefault: false } });
    await tx.shopAddress.update({ where: { id }, data: { isDefault: true } });
  });
}

// ---------------------------------------------------------------------------
// Wishlist (S18) and stock alerts
// ---------------------------------------------------------------------------

export type SavedItem = {
  id: string;
  kind: ShopKind;
  catalogId: string;
  variantId: string;
  name: string;
  pack: string | null;
  photo: string | null;
  priceNowBdt: number | null;
  priceWhenSavedBdt: number | null;
  priceDropped: boolean;
  stock: StockState;
  available: boolean;
  /** AVAILABLE | OUT_OF_STOCK | NOT_FOR_SALE — the same three states the product card draws. */
  availability: Availability;
  alertOn: boolean;
  needsPrescription: boolean;
};

type VariantLookup = {
  name: string;
  pack: string | null;
  photo: string | null;
  price: number | null;
  needsPrescription: boolean;
};

/** Resolve saved rows against the live catalogues. A variant that lost its price or was deactivated keeps its row. */
async function lookupVariants(keys: Array<{ kind: ShopKind; variantId: string }>): Promise<Map<string, VariantLookup | null>> {
  const productIds = keys.filter((k) => k.kind === 'PRODUCT').map((k) => k.variantId);
  const medicineIds = keys.filter((k) => k.kind === 'MEDICINE').map((k) => k.variantId);
  const [products, medicines] = await Promise.all([
    productIds.length
      ? prisma().catalogProductVariant.findMany({
          where: { id: { in: productIds } },
          select: {
            id: true,
            name: true,
            packSize: true,
            packUnit: true,
            sellPriceBdt: true,
            isActive: true,
            product: {
              select: {
                nameBn: true,
                nameEn: true,
                isActive: true,
                archivedAt: true,
                images: { where: { variantId: null }, orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { publicUrl: true, sourceUrl: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    medicineIds.length
      ? prisma().catalogMedicineVariant.findMany({
          where: { id: { in: medicineIds } },
          select: {
            id: true,
            name: true,
            strength: true,
            packSize: true,
            packUnit: true,
            priceSellBdt: true,
            images: true,
            medicine: {
              select: { brandName: true, isActive: true, prescriptionRequired: true, productType: true, generic: { select: { prescriptionRequired: true } } },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const out = new Map<string, VariantLookup | null>();
  for (const row of products) {
    const live = row.isActive && row.product.isActive && !row.product.archivedAt;
    const name = (row.product.nameBn ?? '').trim() || row.product.nameEn;
    out.set(`PRODUCT:${row.id}`, {
      name,
      pack: [row.packSize?.trim(), row.packUnit?.trim()].filter(Boolean).join(' ') || null,
      photo: pickImageUrl(row.product.images, 1)[0] ?? null,
      price: live ? numberOrNull(row.sellPriceBdt) : null,
      needsPrescription: false,
    });
  }
  for (const row of medicines) {
    const live = row.medicine.isActive;
    out.set(`MEDICINE:${row.id}`, {
      name: row.medicine.brandName,
      pack: [row.strength?.trim(), [row.packSize?.trim(), row.packUnit?.trim()].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || null,
      photo: medicineImageUrls(row.images, 1)[0] ?? null,
      price: live ? numberOrNull(row.priceSellBdt) : null,
      needsPrescription: prescriptionRequired(row.medicine),
    });
  }
  return out;
}

export async function listWishlist(userId: string): Promise<SavedItem[]> {
  const rows = await prisma().shopWishlistItem.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 200 });
  if (!rows.length) return [];
  const lookup = await lookupVariants(rows.map((r) => ({ kind: r.kind as ShopKind, variantId: r.variantId })));
  const [productStock, medicineStock, alerts] = await Promise.all([
    prisma().shopVariantStock.findMany({ where: { kind: 'PRODUCT', variantId: { in: rows.filter((r) => r.kind === 'PRODUCT').map((r) => r.variantId) } }, select: { variantId: true, state: true } }),
    prisma().shopVariantStock.findMany({ where: { kind: 'MEDICINE', variantId: { in: rows.filter((r) => r.kind === 'MEDICINE').map((r) => r.variantId) } }, select: { variantId: true, state: true } }),
    prisma().shopStockAlert.findMany({ where: { userId }, select: { kind: true, variantId: true } }),
  ]);
  const stock = new Map<string, StockState>([
    ...productStock.map((s) => [`PRODUCT:${s.variantId}`, s.state as StockState] as const),
    ...medicineStock.map((s) => [`MEDICINE:${s.variantId}`, s.state as StockState] as const),
  ]);
  const alertKeys = new Set(alerts.map((a) => `${a.kind}:${a.variantId}`));

  return rows.map((row) => {
    const key = `${row.kind}:${row.variantId}`;
    const live = lookup.get(key) ?? null;
    const state = stock.get(key) ?? 'UNKNOWN';
    const saved = row.savedPriceBdt === null ? null : toNumber(row.savedPriceBdt);
    return {
      id: row.id,
      kind: row.kind as ShopKind,
      catalogId: row.catalogId,
      variantId: row.variantId,
      name: live?.name ?? 'এই পণ্যটি আর পাওয়া যাচ্ছে না',
      pack: live?.pack ?? null,
      photo: live?.photo ?? null,
      priceNowBdt: live?.price ?? null,
      priceWhenSavedBdt: saved,
      priceDropped: Boolean(live?.price && saved !== null && live.price < saved),
      stock: state,
      available: Boolean(live?.price) && isPurchasable(state),
      availability: availabilityOf(live?.price ?? null, state),
      alertOn: alertKeys.has(key),
      needsPrescription: live?.needsPrescription ?? false,
    };
  });
}

export async function addWishlist(userId: string, kind: ShopKind, variantId: string): Promise<void> {
  const lookup = await lookupVariants([{ kind, variantId }]);
  const live = lookup.get(`${kind}:${variantId}`);
  if (!live) throw new ShopError(404, 'PRODUCT_NOT_FOUND', 'পণ্যটি পাওয়া যায়নি।');
  const catalogId = kind === 'PRODUCT'
    ? (await prisma().catalogProductVariant.findUnique({ where: { id: variantId }, select: { productId: true } }))?.productId
    : (await prisma().catalogMedicineVariant.findUnique({ where: { id: variantId }, select: { medicineId: true } }))?.medicineId;
  if (!catalogId) throw new ShopError(404, 'PRODUCT_NOT_FOUND', 'পণ্যটি পাওয়া যায়নি।');
  const count = await prisma().shopWishlistItem.count({ where: { userId } });
  if (count >= 200) throw new ShopError(422, 'WISHLIST_FULL', 'পছন্দের তালিকা পূর্ণ।');
  await prisma().shopWishlistItem.upsert({
    where: { userId_kind_variantId: { userId, kind, variantId } },
    create: { userId, kind, variantId, catalogId, savedPriceBdt: live.price === null ? null : live.price.toFixed(2) },
    update: {},
  });
}

export async function removeWishlist(userId: string, kind: ShopKind, variantId: string): Promise<void> {
  const removed = await prisma().shopWishlistItem.deleteMany({ where: { userId, kind, variantId } });
  if (!removed.count) throw new ShopError(404, 'WISHLIST_NOT_FOUND', 'তালিকায় এই পণ্যটি নেই।');
}

/** "এলে জানাবেন": only meaningful while the item cannot be bought. */
export async function addStockAlert(userId: string, kind: ShopKind, variantId: string): Promise<void> {
  const catalogId = kind === 'PRODUCT'
    ? (await prisma().catalogProductVariant.findUnique({ where: { id: variantId }, select: { productId: true } }))?.productId
    : (await prisma().catalogMedicineVariant.findUnique({ where: { id: variantId }, select: { medicineId: true } }))?.medicineId;
  if (!catalogId) throw new ShopError(404, 'PRODUCT_NOT_FOUND', 'পণ্যটি পাওয়া যায়নি।');
  await prisma().shopStockAlert.upsert({
    where: { userId_kind_variantId: { userId, kind, variantId } },
    create: { userId, kind, variantId, catalogId },
    update: {},
  });
}

export async function removeStockAlert(userId: string, kind: ShopKind, variantId: string): Promise<void> {
  await prisma().shopStockAlert.deleteMany({ where: { userId, kind, variantId } });
}

// ---------------------------------------------------------------------------
// Coupons (S19)
// ---------------------------------------------------------------------------

export type CouponView = {
  code: string;
  titleBn: string;
  titleEn: string;
  kind: 'PERCENT' | 'AMOUNT';
  value: number;
  minSubtotalBdt: number;
  maxDiscountBdt: number | null;
  endsAt: string | null;
  usable: boolean;
  unusableReasonBn: string | null;
};

/** The discount one coupon gives on one subtotal. Never more than the subtotal. */
export function couponDiscount(
  coupon: { kind: string; value: unknown; maxDiscountBdt: unknown },
  subtotalBdt: number,
): number {
  const value = toNumber(coupon.value);
  const raw = coupon.kind === 'PERCENT' ? (subtotalBdt * value) / 100 : value;
  const cap = coupon.maxDiscountBdt === null || coupon.maxDiscountBdt === undefined ? null : toNumber(coupon.maxDiscountBdt);
  const capped = cap === null ? raw : Math.min(raw, cap);
  return round2(Math.max(0, Math.min(capped, subtotalBdt)));
}

export async function listCoupons(userId: string, subtotalBdt: number): Promise<{ usable: CouponView[]; expired: CouponView[] }> {
  const now = new Date();
  const [coupons, mine] = await Promise.all([
    prisma().shopCoupon.findMany({ where: { isActive: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma().shopCouponRedemption.groupBy({ by: ['couponId'], where: { userId }, _count: { _all: true } }),
  ]);
  const usedBy = new Map(mine.map((m) => [m.couponId, m._count._all]));

  const usable: CouponView[] = [];
  const expired: CouponView[] = [];
  for (const coupon of coupons) {
    const view: CouponView = {
      code: coupon.code,
      titleBn: coupon.titleBn,
      titleEn: coupon.titleEn,
      kind: coupon.kind === 'PERCENT' ? 'PERCENT' : 'AMOUNT',
      value: toNumber(coupon.value),
      minSubtotalBdt: toNumber(coupon.minSubtotalBdt),
      maxDiscountBdt: coupon.maxDiscountBdt === null ? null : toNumber(coupon.maxDiscountBdt),
      endsAt: coupon.endsAt ? coupon.endsAt.toISOString() : null,
      usable: true,
      unusableReasonBn: null,
    };
    const reason =
      coupon.endsAt !== null && coupon.endsAt <= now
        ? 'মেয়াদ শেষ হয়েছে'
        : coupon.startsAt !== null && coupon.startsAt > now
          ? 'এখনো শুরু হয়নি'
          : coupon.totalLimit !== null && coupon.usedCount >= coupon.totalLimit
            ? 'কুপনটি শেষ হয়েছে'
            : (usedBy.get(coupon.id) ?? 0) >= coupon.perCustomerLimit
              ? 'আপনি এটি আগে ব্যবহার করেছেন'
              : subtotalBdt < toNumber(coupon.minSubtotalBdt)
                ? `সর্বনিম্ন ৳${toNumber(coupon.minSubtotalBdt)} কেনাকাটায় প্রযোজ্য`
                : null;
    if (reason) {
      view.usable = false;
      view.unusableReasonBn = reason;
      if (coupon.endsAt !== null && coupon.endsAt <= now) expired.push(view);
    } else {
      usable.push(view);
    }
  }
  return { usable, expired };
}

export type CouponCheck = { code: string; discountBdt: number; titleBn: string; titleEn: string };

/** Validates one typed code for one subtotal. A wrong code is a value, not an exception. */
export async function checkCoupon(userId: string, code: string, subtotalBdt: number): Promise<CouponCheck> {
  const clean = code.trim().toUpperCase();
  if (!clean) throw new ShopError(422, 'VALIDATION_ERROR', 'কুপন কোড লিখুন।');
  const coupon = await prisma().shopCoupon.findUnique({ where: { code: clean } });
  if (!coupon || !coupon.isActive) throw new ShopError(404, 'COUPON_NOT_FOUND', 'কুপনটি পাওয়া যায়নি।');
  const now = new Date();
  if (coupon.startsAt && coupon.startsAt > now) throw new ShopError(422, 'COUPON_NOT_STARTED', 'কুপনটি এখনো শুরু হয়নি।');
  if (coupon.endsAt && coupon.endsAt <= now) throw new ShopError(422, 'COUPON_EXPIRED', 'কুপনের মেয়াদ শেষ হয়েছে।');
  if (coupon.totalLimit !== null && coupon.usedCount >= coupon.totalLimit) throw new ShopError(422, 'COUPON_USED_UP', 'কুপনটি শেষ হয়েছে।');
  const mine = await prisma().shopCouponRedemption.count({ where: { couponId: coupon.id, userId } });
  if (mine >= coupon.perCustomerLimit) throw new ShopError(422, 'COUPON_ALREADY_USED', 'আপনি এটি আগে ব্যবহার করেছেন।');
  if (subtotalBdt < toNumber(coupon.minSubtotalBdt)) {
    throw new ShopError(422, 'COUPON_MIN_SUBTOTAL', `সর্বনিম্ন ৳${toNumber(coupon.minSubtotalBdt)} কেনাকাটায় প্রযোজ্য।`);
  }
  return {
    code: coupon.code,
    discountBdt: couponDiscount(coupon, subtotalBdt),
    titleBn: coupon.titleBn,
    titleEn: coupon.titleEn,
  };
}

// ---------------------------------------------------------------------------
// Issued prescriptions (S11)
// ---------------------------------------------------------------------------

export type PrescriptionMedicine = {
  prescriptionId: string;
  name: string;
  dose: string;
  frequency: string;
  durationDays: number;
  catalogId: string | null;
  variantId: string | null;
  pack: string | null;
  photo: string | null;
  priceBdt: number | null;
  stock: StockState;
  available: boolean;
};

export type PrescriptionView = {
  id: string;
  serial: string | null;
  doctorName: string | null;
  submittedAt: string | null;
  medicines: PrescriptionMedicine[];
  /** Medicines the doctor wrote that carry no catalogue id: they cannot be bought from the shop. */
  unmatchedCount: number;
};

const MAX_PRESCRIPTION_ITEMS = 30;

/** The customer's submitted prescriptions, with each written medicine matched by `catalogMedicineId`. */
export async function listPrescriptions(userId: string): Promise<PrescriptionView[]> {
  const rows = await prisma().telemedPrescription.findMany({
    where: { patientUserId: userId, status: 'SUBMITTED' },
    orderBy: { submittedAt: 'desc' },
    take: 20,
    select: { id: true, serial: true, doctorUserId: true, submittedAt: true, data: true },
  });
  if (!rows.length) return [];

  type Written = { name?: string; dose?: string; frequency?: string; durationDays?: number; catalogMedicineId?: string };
  const written = rows.map((row) => {
    const data = (row.data ?? {}) as { medicines?: Written[] };
    const medicines = Array.isArray(data.medicines) ? data.medicines.slice(0, MAX_PRESCRIPTION_ITEMS) : [];
    return { row, medicines };
  });

  const catalogIds = [
    ...new Set(
      written.flatMap((w) => w.medicines.map((m) => m.catalogMedicineId).filter((id): id is string => Boolean(id))),
    ),
  ];
  const [medicines, doctors] = await Promise.all([
    catalogIds.length
      ? prisma().catalogMedicine.findMany({
          where: { id: { in: catalogIds }, isActive: true, reviewStatus: 'ACTIVE' },
          select: {
            id: true,
            brandName: true,
            variants: {
              where: { priceSellBdt: { not: null } },
              orderBy: { priceSellBdt: 'asc' },
              take: 1,
              select: { id: true, strength: true, packSize: true, packUnit: true, priceSellBdt: true, images: true },
            },
          },
        })
      : Promise.resolve([]),
    prisma().doctorProfile.findMany({
      where: { userId: { in: [...new Set(rows.map((r) => r.doctorUserId))] } },
      select: { userId: true, displayName: true },
    }),
  ]);
  const byId = new Map(medicines.map((m) => [m.id, m]));
  const doctorName = new Map(doctors.map((d) => [d.userId, d.displayName]));

  const allVariantIds = medicines.flatMap((m) => m.variants.map((v) => v.id));
  const stockRows = allVariantIds.length
    ? await prisma().shopVariantStock.findMany({ where: { kind: 'MEDICINE', variantId: { in: allVariantIds } }, select: { variantId: true, state: true } })
    : [];
  const stock = new Map(stockRows.map((s) => [s.variantId, s.state as StockState]));

  return written.map(({ row, medicines: items }) => {
    let unmatched = 0;
    const mapped: PrescriptionMedicine[] = [];
    for (const item of items) {
      const catalogId = item.catalogMedicineId ?? null;
      const medicine = catalogId ? byId.get(catalogId) : undefined;
      const variant = medicine?.variants[0];
      if (!medicine || !variant) {
        unmatched += 1;
        continue;
      }
      const state = stock.get(variant.id) ?? 'UNKNOWN';
      mapped.push({
        prescriptionId: row.id,
        name: medicine.brandName,
        dose: item.dose ?? '',
        frequency: item.frequency ?? '',
        durationDays: item.durationDays ?? 0,
        catalogId: medicine.id,
        variantId: variant.id,
        pack: [variant.strength?.trim(), [variant.packSize?.trim(), variant.packUnit?.trim()].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || null,
        photo: medicineImageUrls(variant.images, 1)[0] ?? null,
        priceBdt: toNumber(variant.priceSellBdt),
        stock: state,
        available: isPurchasable(state),
      });
    }
    return {
      id: row.id,
      serial: row.serial,
      doctorName: doctorName.get(row.doctorUserId) ?? null,
      submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
      medicines: mapped,
      unmatchedCount: unmatched,
    };
  });
}

// ---------------------------------------------------------------------------
// S16 counts
// ---------------------------------------------------------------------------

export async function shoppingOverview(userId: string): Promise<{
  activeOrders: number;
  finishedOrders: number;
  wishlist: number;
  coupons: number;
  returns: number;
  addresses: number;
  walletBdt: number;
  deliveryFeeBdt: number | null;
}> {
  const [activeOrders, finishedOrders, wishlist, coupons, returns, addresses, wallet, settings] = await Promise.all([
    prisma().shopOrder.count({ where: { userId, status: { in: ['PLACED', 'CONFIRMED', 'PACKING', 'ON_THE_WAY'] } } }),
    prisma().shopOrder.count({ where: { userId, status: { in: ['DELIVERED', 'CANCELLED'] } } }),
    prisma().shopWishlistItem.count({ where: { userId } }),
    prisma().shopCoupon.count({ where: { isActive: true, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] } }),
    prisma().shopReturn.count({ where: { userId } }),
    prisma().shopAddress.count({ where: { userId, deletedAt: null } }),
    prisma().walletAccount.findUnique({ where: { userId }, select: { balanceBdt: true } }),
    readShopSettings(),
  ]);
  return {
    activeOrders,
    finishedOrders,
    wishlist,
    coupons,
    returns,
    addresses,
    walletBdt: wallet ? toNumber(wallet.balanceBdt) : 0,
    deliveryFeeBdt: settings.deliveryFeeBdt,
  };
}
