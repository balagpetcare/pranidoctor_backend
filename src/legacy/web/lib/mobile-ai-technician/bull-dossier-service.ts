import { prisma } from "@/lib/prisma";

/**
 * What a technician may read about a bull. Only an APPROVED record that nobody has flagged for review is returned:
 * a draft or a disputed pedigree must not reach a farmer through the technician. Null covers every other case.
 */
export async function getApprovedBullForTechnician(bullId: string) {
  const bull = await prisma.semenBull.findFirst({
    where: { id: bullId, status: "APPROVED", needsHumanReview: false },
    select: {
      id: true,
      code: true,
      name: true,
      nameBn: true,
      breedId: true,
      birthDate: true,
      nationalRegistrationNo: true,
      countryOfOrigin: true,
      semenType: true,
      sireName: true,
      sireBreed: true,
      damName: true,
      damBreed: true,
      damDailyMilkLitres: true,
      damFatPercent: true,
      conceptionRatePercent: true,
      currentWeightKg: true,
      summaryBn: true,
      summaryEn: true,
      descriptionBn: true,
      descriptionEn: true,
    },
  });
  if (!bull) return null;

  // `breedId` is a plain column, not a relation.
  const breed = bull.breedId
    ? await prisma.livestockBreed.findUnique({
        where: { id: bull.breedId },
        select: { nameBn: true, nameEn: true },
      })
    : null;

  const { breedId: _breedId, birthDate, nationalRegistrationNo, ...rest } = bull;
  return {
    ...rest,
    birthDate: birthDate?.toISOString() ?? null,
    registrationNo: nationalRegistrationNo,
    breedBn: breed?.nameBn ?? null,
    breedEn: breed?.nameEn ?? null,
  };
}
