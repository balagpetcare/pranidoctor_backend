/**
 * Admin customer directory API: every farmer and provider account in one place.
 *
 *   GET   /api/admin/customers?q=&role=&status=&from=&to=&after=|before=&limit=   cursor pages, never an offset
 *   GET   /api/admin/customers/stats                                              head counts, cached for 5 minutes
 *   GET   /api/admin/customers/:userId                                            one account (audited)
 *   PATCH /api/admin/customers/:userId      { displayName?, villageName?, email?, phone?, reason }   ADMIN only, audited
 *   POST  /api/admin/customers/:userId/sign-out   { reason }                      ends every session, audited
 *   GET   /api/admin/customers/:userId/activity?group=&after=&limit=              one timeline over all sources
 *   GET   /api/admin/customers/:userId/records/:dataset?after=&limit=             one kind of record
 *
 * Lock, unlock, suspend and phone reveal stay under /api/admin/support/accounts/:userId/*.
 */
import { editAccount, getAccount, signOutAccount } from '../../customer-directory/account.service.js';
import { directoryStats, listDirectory } from '../../customer-directory/directory.service.js';
import { listActivity, listRecords } from '../../customer-directory/records.service.js';

import { body, param, query, run, type Ctx } from './directory-http.js';

export const handleCustomerList = (request: Request): Promise<Response> =>
  run(request, 'support.account.view', (actor) => listDirectory(actor, query(request)));

export const handleCustomerStats = (request: Request): Promise<Response> => run(request, 'support.account.view', () => directoryStats());

export const handleCustomerGet = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.view', async (actor) => getAccount(actor, await param(ctx, 'userId')));

export const handleCustomerEdit = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.suspend', async (actor) => editAccount(actor, await param(ctx, 'userId'), await body(request)));

export const handleCustomerSignOut = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.lock', async (actor) => signOutAccount(actor, await param(ctx, 'userId'), await body(request)));

export const handleCustomerActivity = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.view', async (actor) => listActivity(actor, await param(ctx, 'userId'), query(request)));

export const handleCustomerRecords = (request: Request, ctx?: Ctx): Promise<Response> =>
  run(request, 'support.account.view', async (actor) => listRecords(actor, await param(ctx, 'userId'), await param(ctx, 'dataset'), query(request)));
