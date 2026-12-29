/**
 * Admin console: pending portal invitations across every organisation.
 *
 * Resend and withdraw both go through `organization.service.ts` (`resendInvite` / `revokeInvite`) rather than writing
 * the invite rows here. That is the whole point: a resend has to *withdraw* the previous token in the same write that
 * creates the new one, otherwise pressing the button twice leaves two working links in two inboxes. The earlier
 * version of this file created a second row and left the first one valid.
 */
import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { resendInvite, revokeInvite, type AdminActor } from '../../portal/organization.service.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };

async function p(ctx: Ctx | undefined, key: string): Promise<string> {
  const x = await ctx?.params;
  return typeof x?.[key] === 'string' ? (x[key] as string) : '';
}

async function body(r: Request): Promise<unknown> {
  try {
    return await r.json();
  } catch {
    return null;
  }
}

async function guard(
  r: Request,
): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const a = await requireAdminApiActor(r);
  if (!a.ok) return a;
  if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') {
    return { ok: false as const, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
  }
  return { ok: true as const, actor: { id: a.actor.id, role: a.actor.role } };
}

const reasonSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export async function handleInvitationList(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const orgId = new URL(request.url).searchParams.get('organizationId') ?? undefined;
  const items = await getPrisma().organizationInvite.findMany({
    where: { ...(orgId ? { organizationId: orgId } : {}), usedAt: null, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: { organization: { select: { id: true, nameBn: true, nameEn: true, type: true } } },
  });
  const now = Date.now();
  return jsonOk({
    items: items.map((i) => ({
      id: i.id,
      email: i.email,
      orgRole: i.orgRole,
      preset: i.preset,
      expiresAt: i.expiresAt.toISOString(),
      createdAt: i.createdAt.toISOString(),
      sendCount: i.sendCount,
      lastSentAt: i.lastSentAt?.toISOString() ?? null,
      expired: i.expiresAt.getTime() <= now,
      organization: i.organization,
    })),
  });
}

/**
 * `POST /api/admin/portal-invitations/:inviteId/resend`
 * `POST /api/admin/portal-invitations/:inviteId/cancel`
 *
 * The action is taken from the path, and both demand a reason because both change what a third party can do with a
 * link that is already in their inbox.
 */
export async function handleInvitationAction(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const parsed = reasonSchema.safeParse(await body(request));
  if (!parsed.success) return jsonError('REASON_REQUIRED', 'কারণ লিখুন', 422);
  const inviteId = await p(ctx, 'inviteId');
  const action = new URL(request.url).pathname.endsWith('/cancel') ? 'cancel' : 'resend';

  if (action === 'cancel') {
    const r = await revokeInvite(g.actor, inviteId, parsed.data.reason, {}, request);
    return r.ok ? jsonOk({ cancelled: true, inviteId: r.value.inviteId }) : jsonError(r.code, r.message, r.status);
  }
  const r = await resendInvite(g.actor, inviteId, { reason: parsed.data.reason }, request);
  return r.ok
    ? jsonOk({ inviteId: r.value.inviteId, supersededInviteId: r.value.supersededInviteId })
    : jsonError(r.code, r.message, r.status);
}
