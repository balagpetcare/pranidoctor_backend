/**
 * Admin animal directory API: every registered animal in one place.
 *
 *   GET   /api/admin/animals?q=&species=&breed=&status=&stage=&sex=&owner=&from=&to=&after=|before=&limit=   cursor pages
 *   GET   /api/admin/animals/stats                              head counts, cached for 5 minutes
 *   GET   /api/admin/animals/catalog                            species and breeds for filters and the edit form
 *   GET   /api/admin/animals/:animalId                          one animal
 *   PATCH /api/admin/animals/:animalId     { name?, tagNumber?, breedCode?, breedNote?, sex?, dateOfBirth?, color?, notes?, reason }   ADMIN only, audited
 *   POST  /api/admin/animals/:animalId/status   { action: SOLD|DECEASED|TRANSFERRED|RESTORE, date?, reason }                          ADMIN only, audited
 *   GET   /api/admin/animals/:animalId/activity?group=&after=&limit=       one timeline over all sources
 *   GET   /api/admin/animals/:animalId/records/:dataset?after=&limit=      one kind of record
 */
import { animalCatalog, animalStats, listAnimalDirectory } from '../../animal-directory/animal-directory.service.js';
import { listAnimalActivity, listAnimalRecords } from '../../animal-directory/animal-records.service.js';
import { editAnimal, getAnimalDetail, setAnimalStatus } from '../../animal-directory/animal.service.js';

import { body, param, query, run, type Ctx } from './directory-http.js';

export const handleAnimalList = (request: Request): Promise<Response> =>
  run(request, 'support.account.view', (actor) => listAnimalDirectory(actor, query(request)));

export const handleAnimalStats = (request: Request): Promise<Response> => run(request, 'support.account.view', () => animalStats());

export const handleAnimalCatalog = (request: Request): Promise<Response> => run(request, 'support.account.view', () => animalCatalog());

export const handleAnimalGet = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.view', async (actor) => getAnimalDetail(actor, await param(ctx, 'animalId')));

export const handleAnimalEdit = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.suspend', async (actor) => editAnimal(actor, await param(ctx, 'animalId'), await body(request)));

export const handleAnimalStatus = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.suspend', async (actor) => setAnimalStatus(actor, await param(ctx, 'animalId'), await body(request)));

export const handleAnimalActivity = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.view', async (actor) => listAnimalActivity(actor, await param(ctx, 'animalId'), query(request)));

export const handleAnimalRecords = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.view', async (actor) => listAnimalRecords(actor, await param(ctx, 'animalId'), await param(ctx, 'dataset'), query(request)));
