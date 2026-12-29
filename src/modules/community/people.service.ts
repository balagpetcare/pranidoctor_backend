import { db } from './community.shared.js';

export interface Person {
  userId: string;
  name: string;
  photoUrl: string | null;
  role: 'DOCTOR' | 'TECHNICIAN' | 'MEMBER';
  /** A verified, active doctor. */
  isDoctor: boolean;
  /** Degree / speciality for doctors, certification for technicians. */
  headline: string | null;
  area: string | null;
}

/** Public identity only: display name, photo, role and working area. Phone and e-mail never leave this file. */
export async function peopleByIds(ids: Iterable<string>): Promise<Map<string, Person>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (!unique.length) return new Map();
  const users = await db().user.findMany({
    where: { id: { in: unique }, status: 'ACTIVE' },
    select: {
      id: true,
      customerProfile: { select: { displayName: true, profilePhotoUrl: true, profilePhotoThumbUrl: true } },
      doctorProfile: {
        select: {
          displayName: true, profilePhotoUrl: true, specialization: true, degree: true, providerStatus: true,
          doctorProfileAreas: { take: 1, orderBy: { priority: 'asc' }, select: { area: { select: { name: true, nameBn: true } } } },
        },
      },
      aiTechnicianProfile: {
        select: { displayName: true, certification: true, providerStatus: true, upazila: true, district: true },
      },
    },
  });
  return new Map(
    users.map((u) => {
      const doctor = u.doctorProfile?.providerStatus === 'ACTIVE' ? u.doctorProfile : null;
      const technician = !doctor && u.aiTechnicianProfile?.providerStatus === 'ACTIVE' ? u.aiTechnicianProfile : null;
      const area = doctor?.doctorProfileAreas[0]?.area;
      const person: Person = {
        userId: u.id,
        name: (doctor?.displayName ?? technician?.displayName ?? u.customerProfile?.displayName ?? '').trim() || 'সদস্য',
        photoUrl: doctor?.profilePhotoUrl ?? u.customerProfile?.profilePhotoThumbUrl ?? u.customerProfile?.profilePhotoUrl ?? null,
        role: doctor ? 'DOCTOR' : technician ? 'TECHNICIAN' : 'MEMBER',
        isDoctor: doctor !== null,
        headline: doctor ? [doctor.degree, doctor.specialization].filter(Boolean).join(' · ') || null : technician?.certification ?? null,
        area: area ? area.nameBn ?? area.name : technician ? [technician.upazila, technician.district].filter(Boolean).join(', ') || null : null,
      };
      return [u.id, person] as const;
    }),
  );
}

export async function personById(id: string): Promise<Person | null> {
  return (await peopleByIds([id])).get(id) ?? null;
}

export async function isActiveDoctor(userId: string): Promise<boolean> {
  return (await db().doctorProfile.count({ where: { userId, providerStatus: 'ACTIVE', user: { status: 'ACTIVE' } } })) > 0;
}

/** Everyone who blocked, or was blocked by, this user. They are invisible to each other everywhere. */
export async function blockedIds(userId: string): Promise<string[]> {
  const rows = await db().communityBlock.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  return [...new Set(rows.map((r) => (r.blockerId === userId ? r.blockedId : r.blockerId)))];
}
export async function isBlockedBetween(a: string, b: string): Promise<boolean> {
  return (await db().communityBlock.count({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] } })) > 0;
}
