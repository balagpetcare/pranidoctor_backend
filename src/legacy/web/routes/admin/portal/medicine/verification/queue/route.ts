import { handleQueue,handleQualityGet } from '@auth/compat/portal-medicine-verification.adapter.js';
export async function GET(request:Request){return handleQueue(request);}
