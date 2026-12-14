import { handleDeleteFeedLedger } from '@auth/compat/farm-feed-store.adapter.js';

type RouteContext = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  return handleDeleteFeedLedger(request, id);
}
