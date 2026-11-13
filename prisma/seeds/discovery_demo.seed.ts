/**
 * Prani Doctor — discovery DEMO providers (doctors, AI technicians, health workers).
 * Run:   npm run db:seed:discovery-demo
 * Reset: npm run db:seed:discovery-demo -- --reset   (removes ONLY rows with the demo e-mail domain)
 *
 * Idempotent (upserts). Refuses to run in production unless ALLOW_DEMO_SEED_IN_PRODUCTION=true.
 * Prerequisites: migration `20261106090000_discovery_foundation` applied, `npm run db:generate` done.
 */
import "dotenv/config";

import bcrypt from "bcryptjs";

import {
  AiTechnicianStatus,
  AreaType,
  Gender,
  ProviderKind,
  ProviderServiceMode,
  ProviderStatus,
  UserRole,
  UserStatus,
} from "../../src/generated/prisma/client";
import { disconnectPrisma, prisma } from "../../src/lib/prisma";

/** Every demo account uses this domain, so reset can never touch real users. */
const DEMO_DOMAIN = "@discovery-demo.pranidoctor.test";
const PASSWORD = process.env.DEMO_SEED_STAFF_PASSWORD ?? "DemoSeed!ChangeMe123";
const BCRYPT_COST = 12;

type Species = "cattle_goat" | "poultry_duck" | "pet";

interface DoctorSeed {
  key: string;
  name: string;
  degree: string;
  spec: string;
  exp: number;
  species: Species[];
  visit: number;
  emergency: number;
  online: number;
  rating: number;
  ratingCount: number;
  emergencyOk: boolean;
  onlineOk: boolean;
  status: ProviderStatus;
  isOnline: boolean;
  upazila: number; // index into coverage areas
}

const DOCTORS: DoctorSeed[] = [
  { key: "d01", name: "ডা. রফিকুল ইসলাম", degree: "ডিভিএম", spec: "গবাদিপশু ও ছাগল", exp: 12, species: ["cattle_goat"], visit: 600, emergency: 900, online: 300, rating: 4.8, ratingCount: 214, emergencyOk: true, onlineOk: true, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 0 },
  { key: "d02", name: "ডা. সাবিনা ইয়াসমিন", degree: "ডিভিএম, এমএস", spec: "পোষা প্রাণী (বিড়াল/কুকুর)", exp: 8, species: ["pet"], visit: 700, emergency: 1000, online: 350, rating: 4.9, ratingCount: 168, emergencyOk: true, onlineOk: true, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 0 },
  { key: "d03", name: "ডা. মাহমুদুল হাসান", degree: "ডিভিএম", spec: "পোল্ট্রি ও হাঁস", exp: 10, species: ["poultry_duck"], visit: 500, emergency: 800, online: 250, rating: 4.6, ratingCount: 131, emergencyOk: true, onlineOk: true, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 1 },
  { key: "d04", name: "ডা. নাজমুল হুদা", degree: "ডিভিএম", spec: "গবাদিপশু", exp: 6, species: ["cattle_goat", "poultry_duck"], visit: 450, emergency: 700, online: 200, rating: 4.4, ratingCount: 62, emergencyOk: false, onlineOk: true, status: ProviderStatus.ACTIVE, isOnline: false, upazila: 1 },
  { key: "d05", name: "ডা. তানজিলা আক্তার", degree: "ডিভিএম", spec: "পোষা প্রাণী ও পাখি", exp: 5, species: ["pet", "poultry_duck"], visit: 600, emergency: 900, online: 300, rating: 4.7, ratingCount: 88, emergencyOk: true, onlineOk: true, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 2 },
  { key: "d06", name: "ডা. আবদুল করিম", degree: "ডিভিএম", spec: "গবাদিপশু ও ছাগল", exp: 20, species: ["cattle_goat"], visit: 800, emergency: 1200, online: 400, rating: 4.9, ratingCount: 342, emergencyOk: true, onlineOk: false, status: ProviderStatus.ACTIVE, isOnline: false, upazila: 2 },
  { key: "d07", name: "ডা. শিউলি বেগম", degree: "ডিভিএম", spec: "সব ধরনের প্রাণী", exp: 3, species: ["cattle_goat", "poultry_duck", "pet"], visit: 400, emergency: 600, online: 200, rating: 4.2, ratingCount: 19, emergencyOk: false, onlineOk: true, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 3 },
  // Not listed publicly — used to test admin hold/verify flows.
  { key: "d08", name: "ডা. যাচাই-অপেক্ষমাণ (ডেমো)", degree: "ডিভিএম", spec: "গবাদিপশু", exp: 2, species: ["cattle_goat"], visit: 400, emergency: 600, online: 200, rating: 0, ratingCount: 0, emergencyOk: false, onlineOk: true, status: ProviderStatus.PENDING_VERIFICATION, isOnline: false, upazila: 0 },
  { key: "d09", name: "ডা. স্থগিত (ডেমো)", degree: "ডিভিএম", spec: "গবাদিপশু", exp: 4, species: ["cattle_goat"], visit: 400, emergency: 600, online: 200, rating: 3.1, ratingCount: 9, emergencyOk: false, onlineOk: true, status: ProviderStatus.SUSPENDED, isOnline: false, upazila: 0 },
];

interface TechSeed {
  key: string;
  name: string;
  exp: number;
  fee: number;
  rating: number;
  ratingCount: number;
  emergencyOk: boolean;
  status: ProviderStatus;
  isOnline: boolean;
  upazila: number;
}

const TECHS: TechSeed[] = [
  { key: "t01", name: "মো. জাহাঙ্গীর আলম", exp: 9, fee: 50, rating: 4.7, ratingCount: 143, emergencyOk: true, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 0 },
  { key: "t02", name: "মো. শফিকুল ইসলাম", exp: 6, fee: 50, rating: 4.5, ratingCount: 97, emergencyOk: false, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 1 },
  { key: "t03", name: "আব্দুর রহমান", exp: 4, fee: 50, rating: 4.3, ratingCount: 41, emergencyOk: false, status: ProviderStatus.ACTIVE, isOnline: false, upazila: 2 },
  { key: "t04", name: "মোসা. রহিমা খাতুন", exp: 7, fee: 50, rating: 4.8, ratingCount: 120, emergencyOk: true, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 3 },
  { key: "t05", name: "অনুমোদন-অপেক্ষমাণ টেকনিশিয়ান (ডেমো)", exp: 1, fee: 50, rating: 0, ratingCount: 0, emergencyOk: false, status: ProviderStatus.PENDING_VERIFICATION, isOnline: false, upazila: 0 },
];

interface WorkerSeed {
  key: string;
  name: string;
  exp: number;
  fee: number;
  rating: number;
  ratingCount: number;
  status: ProviderStatus;
  isOnline: boolean;
  upazila: number;
  services: string[];
}

const WORKERS: WorkerSeed[] = [
  { key: "w01", name: "মো. আনোয়ার হোসেন", exp: 7, fee: 200, rating: 4.6, ratingCount: 76, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 0, services: ["টিকা", "কৃমিনাশক", "প্রাথমিক চিকিৎসা"] },
  { key: "w02", name: "মোসা. ফাতেমা বেগম", exp: 5, fee: 150, rating: 4.4, ratingCount: 52, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 1, services: ["টিকা", "হাঁস-মুরগির পরিচর্যা"] },
  { key: "w03", name: "মো. সোহেল রানা", exp: 3, fee: 150, rating: 4.1, ratingCount: 23, status: ProviderStatus.ACTIVE, isOnline: false, upazila: 2, services: ["কৃমিনাশক", "ক্ষত পরিচর্যা"] },
  { key: "w04", name: "মো. বাবুল মিয়া", exp: 9, fee: 250, rating: 4.7, ratingCount: 101, status: ProviderStatus.ACTIVE, isOnline: true, upazila: 3, services: ["টিকা", "প্রাথমিক চিকিৎসা", "গর্ভবতী গাভীর যত্ন"] },
];

function phone(n: number): string {
  // 01 + 9 digits, clearly fake range.
  return `0190000${String(n).padStart(4, "0")}`;
}

const photo = (key: string) => `https://api.dicebear.com/9.x/initials/png?seed=${encodeURIComponent(key)}`;

async function resolveCoverage(): Promise<string[]> {
  // Prefer real Gopalganj upazilas from the Area table; fall back to a minimal demo tree.
  const district = await prisma.area.findFirst({
    where: { type: AreaType.DISTRICT, OR: [{ name: { contains: "Gopalganj", mode: "insensitive" } }, { nameBn: { contains: "গোপালগঞ্জ" } }] },
    select: { id: true },
  });
  let districtId = district?.id;
  if (!districtId) {
    const d = await prisma.area.upsert({
      where: { slug: "discovery-demo-gopalganj" },
      update: {},
      create: { name: "Gopalganj", nameBn: "গোপালগঞ্জ", slug: "discovery-demo-gopalganj", type: AreaType.DISTRICT },
      select: { id: true },
    });
    districtId = d.id;
  }
  let upazilas = await prisma.area.findMany({
    where: { parentId: districtId, type: AreaType.UPAZILA, isActive: true },
    orderBy: { sortOrder: "asc" },
    take: 4,
    select: { id: true },
  });
  if (upazilas.length === 0) {
    const names: Array<[string, string, string]> = [
      ["Gopalganj Sadar", "গোপালগঞ্জ সদর", "sadar"],
      ["Kashiani", "কাশিয়ানী", "kashiani"],
      ["Tungipara", "টুঙ্গিপাড়া", "tungipara"],
      ["Kotalipara", "কোটালীপাড়া", "kotalipara"],
    ];
    upazilas = [];
    for (const [name, nameBn, s] of names) {
      const u = await prisma.area.upsert({
        where: { slug: `discovery-demo-${s}` },
        update: {},
        create: { name, nameBn, slug: `discovery-demo-${s}`, type: AreaType.UPAZILA, parentId: districtId },
        select: { id: true },
      });
      upazilas.push(u);
    }
  }
  // Pad so every index 0..3 resolves.
  const ids = upazilas.map((u) => u.id);
  while (ids.length < 4) ids.push(ids[ids.length - 1] ?? districtId);
  return ids;
}


interface OfferingSeed {
  title: string;
  description: string;
  mode: ProviderServiceMode;
  price: number;
  minutes?: number;
  species: Species[];
}

/** Idempotent: stable ids (`demo-off-*`) so re-running updates instead of duplicating. */
async function seedOfferings(kind: ProviderKind, providerId: string, key: string, items: OfferingSeed[]): Promise<void> {
  for (const [i, o] of items.entries()) {
    const id = `demo-off-${key}-${i + 1}`;
    const data = {
      kind,
      providerId,
      title: o.title,
      description: o.description,
      mode: o.mode,
      priceBdt: o.price,
      durationMinutes: o.minutes ?? null,
      species: o.species,
      isActive: true,
      sortOrder: i,
    };
    await prisma.providerServiceOffering.upsert({ where: { id }, update: data, create: { id, ...data } });
  }
}

async function reset(): Promise<void> {
  const users = await prisma.user.findMany({ where: { email: { endsWith: DEMO_DOMAIN } }, select: { id: true } });
  const userIds = users.map((u) => u.id);
  if (userIds.length === 0) {
    console.log("[discovery-demo] nothing to reset");
    return;
  }
  const [d, t, w] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { userId: { in: userIds } }, select: { id: true } }),
    prisma.aiTechnicianProfile.findMany({ where: { userId: { in: userIds } }, select: { id: true } }),
    prisma.healthWorkerProfile.findMany({ where: { userId: { in: userIds } }, select: { id: true } }),
  ]);
  await prisma.providerPresence.deleteMany({ where: { providerId: { in: [...d, ...t, ...w].map((x) => x.id) } } });
  await prisma.providerServiceOffering.deleteMany({ where: { id: { startsWith: "demo-off-" } } });
  // Profiles and area links cascade from User.
  const res = await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  console.log(`[discovery-demo] removed ${res.count} demo users (and their profiles)`);
}

async function setPresence(kind: ProviderKind, providerId: string, isOnline: boolean): Promise<void> {
  await prisma.providerPresence.upsert({
    where: { kind_providerId: { kind, providerId } },
    update: { isOnline, lastSeenAt: new Date() },
    create: { kind, providerId, isOnline, lastSeenAt: new Date() },
  });
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED_IN_PRODUCTION !== "true") {
    throw new Error("Refusing to seed demo data in production (set ALLOW_DEMO_SEED_IN_PRODUCTION=true to override).");
  }
  if (process.argv.includes("--reset")) {
    await reset();
    return;
  }

  const hash = bcrypt.hashSync(PASSWORD, BCRYPT_COST);
  const areas = await resolveCoverage();
  let n = 0;

  const upsertUser = async (key: string, role: UserRole) => {
    n += 1;
    const email = `${key}${DEMO_DOMAIN}`;
    return prisma.user.upsert({
      where: { email },
      update: { role, status: UserStatus.ACTIVE },
      create: { email, phone: phone(n), passwordHash: hash, role, status: UserStatus.ACTIVE },
      select: { id: true },
    });
  };

  const homeVisitCategory = await prisma.serviceCategory.upsert({
    where: { slug: "doctor-visit" },
    update: {},
    create: { slug: "doctor-visit", name: "Doctor home visit" },
    select: { id: true },
  });
  const homeVisitCategoryId = homeVisitCategory.id;

  for (const d of DOCTORS) {
    const user = await upsertUser(d.key, UserRole.DOCTOR);
    const active = d.status === ProviderStatus.ACTIVE;
    const data = {
      licenseNumber: `DEMO-BVC-${d.key.toUpperCase()}`,
      specialization: d.spec,
      degree: d.degree,
      displayName: d.name,
      experienceYears: d.exp,
      profilePhotoUrl: photo(d.key),
      bio: `${d.spec} বিষয়ে ${d.exp} বছরের অভিজ্ঞতা। (ডেমো প্রোফাইল)`,
      providerStatus: d.status,
      verifiedAt: active ? new Date() : null,
      acceptsEmergency: d.emergencyOk,
      acceptsOnlineConsultation: d.onlineOk,
      visitFeeBdt: d.visit,
      emergencyFeeBdt: d.emergency,
      onlineFeeBdt: d.online,
      ratingAvg: d.rating,
      ratingCount: d.ratingCount,
      speciesFocus: d.species,
    };
    const p = await prisma.doctorProfile.upsert({ where: { userId: user.id }, update: data, create: { userId: user.id, ...data }, select: { id: true } });
    const areaId = areas[d.upazila] ?? areas[0]!;
    await prisma.doctorProfileArea.upsert({
      where: { doctorId_areaId: { doctorId: p.id, areaId } },
      update: {},
      create: { doctorId: p.id, areaId, priority: 1 },
    });
    // Home-visit doctors are those linked to the `doctor-visit` category (first 5 demo doctors).
    if (homeVisitCategoryId && DOCTORS.indexOf(d) < 5) {
      await prisma.doctorProfileServiceCategory.upsert({
        where: { doctorId_serviceCategoryId: { doctorId: p.id, serviceCategoryId: homeVisitCategoryId } },
        update: {},
        create: { doctorId: p.id, serviceCategoryId: homeVisitCategoryId },
      });
    }
    await seedOfferings(ProviderKind.DOCTOR, p.id, d.key, [
      ...(d.onlineOk
        ? [{ title: "অনলাইন পরামর্শ (ভিডিও/অডিও/চ্যাট)", description: "ছবি বা ভিডিও দেখে পরামর্শ ও প্রেসক্রিপশন।", mode: ProviderServiceMode.ONLINE_CONSULTATION, price: d.online, minutes: 20, species: d.species }]
        : []),
      { title: "বাড়িতে এসে চিকিৎসা (হোম ভিজিট)", description: "খামার বা বাড়িতে গিয়ে পরীক্ষা ও চিকিৎসা। যাতায়াত খরচ আলাদা হতে পারে।", mode: ProviderServiceMode.HOME_VISIT, price: d.visit, minutes: 60, species: d.species },
      ...(d.emergencyOk
        ? [{ title: "জরুরি চিকিৎসা (২৪ ঘণ্টা)", description: "তাৎক্ষণিক কল ও দ্রুত সাড়া।", mode: ProviderServiceMode.EMERGENCY, price: d.emergency, minutes: 30, species: d.species }]
        : []),
    ]);
    await setPresence(ProviderKind.DOCTOR, p.id, active && d.isOnline);
  }

  for (const t of TECHS) {
    const user = await upsertUser(t.key, UserRole.AI_TECHNICIAN);
    const active = t.status === ProviderStatus.ACTIVE;
    const data = {
      displayName: t.name,
      certification: "এআই টেকনিশিয়ান প্রশিক্ষণ (ডেমো)",
      certificateNumber: `DEMO-AIT-${t.key.toUpperCase()}`,
      experienceYears: t.exp,
      bio: `কৃত্রিম প্রজনন সেবা, ${t.exp} বছরের অভিজ্ঞতা। (ডেমো প্রোফাইল)`,
      providerStatus: t.status,
      status: active ? AiTechnicianStatus.PUBLISHED : AiTechnicianStatus.UNDER_REVIEW,
      publishedAt: active ? new Date() : null,
      verifiedAt: active ? new Date() : null,
      acceptsEmergency: t.emergencyOk,
      serviceFeeBdt: t.fee,
      ratingAvg: t.rating,
      ratingCount: t.ratingCount,
      gender: Gender.MALE,
      district: "Gopalganj",
    };
    const p = await prisma.aiTechnicianProfile.upsert({ where: { userId: user.id }, update: data, create: { userId: user.id, ...data }, select: { id: true } });
    const areaId = areas[t.upazila] ?? areas[0]!;
    await prisma.aiTechnicianProfileArea.upsert({
      where: { aiTechnicianId_areaId: { aiTechnicianId: p.id, areaId } },
      update: {},
      create: { aiTechnicianId: p.id, areaId, priority: 1 },
    });
    await seedOfferings(ProviderKind.AI_TECHNICIAN, p.id, t.key, [
      { title: "গাভীর কৃত্রিম প্রজনন (AI)", description: "ভালো জাতের সিমেন দিয়ে বাড়িতে এসে প্রজনন সেবা।", mode: ProviderServiceMode.FIELD_SERVICE, price: t.fee, minutes: 30, species: ["cattle_goat"] },
      { title: "গর্ভধারণ পরীক্ষা ও ফলো-আপ", description: "প্রজননের পর নির্দিষ্ট সময়ে পরীক্ষা।", mode: ProviderServiceMode.FIELD_SERVICE, price: t.fee + 100, minutes: 20, species: ["cattle_goat"] },
    ]);
    await setPresence(ProviderKind.AI_TECHNICIAN, p.id, active && t.isOnline);
  }

  for (const w of WORKERS) {
    const user = await upsertUser(w.key, UserRole.HEALTH_WORKER);
    const data = {
      displayName: w.name,
      certification: "প্রাণিসম্পদ স্বাস্থ্যকর্মী (ডেমো)",
      experienceYears: w.exp,
      bio: `${w.services.join(", ")} সেবা দিই। (ডেমো প্রোফাইল)`,
      serviceFeeBdt: w.fee,
      profilePhotoUrl: photo(w.key),
      acceptsHomeVisit: true,
      servicesJson: w.services,
      providerStatus: w.status,
      verifiedAt: new Date(),
      ratingAvg: w.rating,
      ratingCount: w.ratingCount,
    };
    const p = await prisma.healthWorkerProfile.upsert({ where: { userId: user.id }, update: data, create: { userId: user.id, ...data }, select: { id: true } });
    const areaId = areas[w.upazila] ?? areas[0]!;
    await prisma.healthWorkerProfileArea.upsert({
      where: { healthWorkerId_areaId: { healthWorkerId: p.id, areaId } },
      update: {},
      create: { healthWorkerId: p.id, areaId, priority: 1 },
    });
    await seedOfferings(
      ProviderKind.HEALTH_WORKER,
      p.id,
      w.key,
      w.services.map((title) => ({
        title,
        description: `${title} — বাড়িতে এসে দেওয়া হয়।`,
        mode: ProviderServiceMode.FIELD_SERVICE,
        price: w.fee,
        minutes: 30,
        species: ["cattle_goat", "poultry_duck"] as Species[],
      })),
    );
    await setPresence(ProviderKind.HEALTH_WORKER, p.id, w.isOnline);
  }

  console.log(`[discovery-demo] ${DOCTORS.length} doctors, ${TECHS.length} AI technicians, ${WORKERS.length} health workers ready.`);
  console.log(`[discovery-demo] login e-mails: <key>${DEMO_DOMAIN} (d01.., t01.., w01..), password from DEMO_SEED_STAFF_PASSWORD or default.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
