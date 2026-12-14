import { handlePortalUsageExport } from '@auth/compat/portal-export.adapter.js';
export const GET = (request: Request) => handlePortalUsageExport(request, 'MEDICINE_USAGE');
