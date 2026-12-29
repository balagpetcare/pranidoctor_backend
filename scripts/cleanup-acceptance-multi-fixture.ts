import { prisma } from '../src/lib/prisma.js';
const emails = [
  'acceptance.doctor-dhaka-near@nearby-test.local',
  'acceptance.doctor-dhaka-far@nearby-test.local',
  'acceptance.tech-dhaka-mid@nearby-test.local',
  'acceptance.worker-dhaka-mid@nearby-test.local',
  'acceptance.worker-dhaka-no-consent@nearby-test.local',
  'acceptance.tech-chattogram@nearby-test.local',
  'acceptance.worker-rajshahi@nearby-test.local',
];
async function main() {
  const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  const doctors = await prisma.doctorProfile.findMany({ where: { userId: { in: ids } }, select: { id: true } });
  const techs = await prisma.aiTechnicianProfile.findMany({ where: { userId: { in: ids } }, select: { id: true } });
  const workers = await prisma.healthWorkerProfile.findMany({ where: { userId: { in: ids } }, select: { id: true } });
  const providerIds = [...doctors, ...techs, ...workers].map((x) => x.id);
  await prisma.providerServiceOffering.deleteMany({ where: { id: { in: emails.map((e) => `acceptance-${e.slice(11, -22)}`) } } });
  await prisma.providerPresence.deleteMany({ where: { providerId: { in: providerIds } } });
  await prisma.doctorProfile.deleteMany({ where: { id: { in: doctors.map((x) => x.id) } } });
  await prisma.aiTechnicianProfile.deleteMany({ where: { id: { in: techs.map((x) => x.id) } } });
  await prisma.healthWorkerProfile.deleteMany({ where: { id: { in: workers.map((x) => x.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ database: process.env.DATABASE_URL?.replace(/:[^:@/]+@/, ':***@'), deletedUsers: ids.length }));
}
main().finally(() => prisma.$disconnect());
