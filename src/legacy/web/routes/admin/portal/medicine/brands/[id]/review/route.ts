import { handleMedicineReview } from '@auth/compat/portal-medicine-verification.adapter.js';
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) { return handleMedicineReview(request, 'BRAND', (await ctx.params).id); }
