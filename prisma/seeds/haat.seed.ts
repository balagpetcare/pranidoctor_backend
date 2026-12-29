import { getPrisma, createPrismaClient, disconnectPrisma } from '../../src/shared/database/prisma.js';
import { loadEnvironment } from '../../src/shared/config/load-env.js';
import { loadConfig, resetConfigCache } from '../../src/shared/config/config.loader.js';
import { createLogger } from '../../src/shared/logger/logger.js';

loadEnvironment();
resetConfigCache();
const config = loadConfig();
createLogger(config);
createPrismaClient({ config });
const prisma = getPrisma();
const categories = [
  { code: 'CATTLE', labelBn: 'গরু ও মহিষ', labelEn: 'Cattle & buffalo', type: 'ANIMAL' as const, enabled: true, sortOrder: 1 },
  { code: 'GOAT', labelBn: 'ছাগল ও ভেড়া', labelEn: 'Goat & sheep', type: 'ANIMAL' as const, enabled: true, sortOrder: 2 },
  { code: 'PRODUCE', labelBn: 'খামার পণ্য', labelEn: 'Farm produce', type: 'PRODUCE' as const, enabled: true, sortOrder: 3 },
  { code: 'POULTRY', labelBn: 'হাঁস-মুরগি', labelEn: 'Poultry', type: 'POULTRY_LOT' as const, enabled: false, sortOrder: 4 },
  { code: 'EQUIPMENT', labelBn: 'সরঞ্জাম', labelEn: 'Equipment', type: 'EQUIPMENT' as const, enabled: false, sortOrder: 5 },
];
// Re-running must not undo what an admin switched on, reordered or configured.
await Promise.all(categories.map((c) => prisma.haatCategory.upsert({ where: { code: c.code }, update: { type: c.type }, create: c })));
await prisma.setting.upsert({ where: { key: 'haat.config' }, update: {}, create: { key: 'haat.config', valueJson: { expiryDays: 30, maxPhotos: 8, maxActiveListings: 20, maxDailyRequests: 10, phoneRevealEnabled: true, defaultDistanceKm: 50 } } });
await disconnectPrisma();
