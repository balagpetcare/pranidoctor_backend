import { handleSemenTechnicianRequests } from '@auth/compat/portal-semen-portal.adapter.js';
export const GET = (request: Request) => handleSemenTechnicianRequests(request);
