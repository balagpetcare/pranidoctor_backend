/**
 * বইঘর subjects, exactly as S03 shows them: eight animals and five topics. Safe to run again: a
 * subject that already has its slug is left alone, so a rename or a new picture by staff survives.
 *   npm run db:seed:book-subjects
 */
import { loadEnvironment } from '../../src/shared/config/load-env.js';

loadEnvironment();

import { disconnectPrisma, prisma } from '../../src/lib/prisma.js';

type Row = { slug: string; kind: 'ANIMAL' | 'TOPIC'; nameBn: string; nameEn: string };

export const BOOK_SUBJECTS: Row[] = [
  { slug: 'cat', kind: 'ANIMAL', nameBn: 'বিড়াল', nameEn: 'Cat' },
  { slug: 'dog', kind: 'ANIMAL', nameBn: 'কুকুর', nameEn: 'Dog' },
  { slug: 'cow-buffalo', kind: 'ANIMAL', nameBn: 'গরু ও মহিষ', nameEn: 'Cattle and buffalo' },
  { slug: 'goat-sheep', kind: 'ANIMAL', nameBn: 'ছাগল ও ভেড়া', nameEn: 'Goat and sheep' },
  { slug: 'chicken', kind: 'ANIMAL', nameBn: 'মুরগি', nameEn: 'Chicken' },
  { slug: 'duck', kind: 'ANIMAL', nameBn: 'হাঁস', nameEn: 'Duck' },
  { slug: 'pet-bird', kind: 'ANIMAL', nameBn: 'পোষা পাখি', nameEn: 'Pet bird' },
  { slug: 'rabbit', kind: 'ANIMAL', nameBn: 'খরগোশ', nameEn: 'Rabbit' },
  { slug: 'disease-treatment', kind: 'TOPIC', nameBn: 'রোগ ও চিকিৎসা', nameEn: 'Disease and treatment' },
  { slug: 'food-nutrition', kind: 'TOPIC', nameBn: 'খাদ্য ও পুষ্টি', nameEn: 'Food and nutrition' },
  { slug: 'farm-management', kind: 'TOPIC', nameBn: 'খামার ব্যবস্থাপনা', nameEn: 'Farm management' },
  { slug: 'breeding-care', kind: 'TOPIC', nameBn: 'প্রজনন ও বাচ্চার যত্ন', nameEn: 'Breeding and care of young' },
  { slug: 'student-textbook', kind: 'TOPIC', nameBn: 'ছাত্রছাত্রীদের পাঠ্যবই', nameEn: 'Textbook for students' },
];

export async function seedBookSubjects(): Promise<{ created: number; kept: number }> {
  let created = 0;
  let kept = 0;
  for (const [index, row] of BOOK_SUBJECTS.entries()) {
    const existing = await prisma.bookSubject.findUnique({ where: { slug: row.slug }, select: { id: true } });
    if (existing) {
      kept += 1;
      continue;
    }
    await prisma.bookSubject.create({
      data: { ...row, sortOrder: index, active: true },
    });
    created += 1;
  }
  return { created, kept };
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('book_subjects.seed.ts') || process.argv[1].endsWith('book_subjects.seed.js'));

if (isDirectRun) {
  seedBookSubjects()
    .then(async (r) => {
      console.log(`[book-subjects seed] created=${r.created}, kept=${r.kept}`);
      await disconnectPrisma();
    })
    .catch(async (e: unknown) => {
      console.error(e);
      await disconnectPrisma();
      process.exit(1);
    });
}
