import { handleQualityPost } from '@auth/compat/portal-medicine-verification.adapter.js';
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){return handleQualityPost(request,(await ctx.params).id);}
