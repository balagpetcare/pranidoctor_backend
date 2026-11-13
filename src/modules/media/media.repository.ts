import type { PrismaClient } from '../../generated/prisma/index.js';
import type { ModuleService } from '../../shared/module/module.types.js';

import { PrismaMediaReadStore } from './media.read.store.js';
import { PrismaMediaUploadStore } from './media.prisma.store.js';

/** Composition root for the Prisma-backed media stores. */
export class MediaRepository implements ModuleService {
  readonly name = 'MediaRepository';
  readonly upload: PrismaMediaUploadStore;
  readonly read: PrismaMediaReadStore;

  constructor(db: PrismaClient, bucket: string) {
    this.upload = new PrismaMediaUploadStore(db, bucket);
    this.read = new PrismaMediaReadStore(db);
  }
}
