// Live P8 probe: find a doctor with group-code offerings and any active customer.
import { getPrisma } from '../../src/shared/database/prisma.js';

const db = getPrisma();
const doctors = await db.doctorProfile.findMany({
  where: { providerStatus: 'ACTIVE' },
  select: { id: true, userId: true, displayName: true, acceptsOnlineConsultation: true, providerStatus: true },
  take: 5,
});
console.log('DOCTORS', JSON.stringify(doctors, null, 1));

const offerings = await db.providerServiceOffering.findMany({
  where: { kind: 'DOCTOR', approval: 'APPROVED', isActive: true, adminHidden: false },
  select: { id: true, providerId: true, mode: true, priceBdt: true, species: true, bookingModes: true, title: true },
  take: 10,
});
console.log('OFFERINGS', JSON.stringify(offerings, null, 1));

const customers = await db.user.findMany({
  where: { status: 'ACTIVE', role: 'CUSTOMER' },
  select: { id: true, phone: true },
  take: 3,
});
console.log('CUSTOMERS', JSON.stringify(customers, null, 1));
await db.$disconnect();
