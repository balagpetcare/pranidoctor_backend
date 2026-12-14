import { listComplianceAggregate } from '../../portal/council.service.js';
import { requirePortalActor } from '../../portal/portal-guard.js';
import { jsonError,jsonOk } from '../../../legacy/web/lib/api-response.js';
export async function handleCompliance(r:Request){const g=await requirePortalActor(r,'cases.view');if(!g.ok)return g.response;const x=await listComplianceAggregate(g.actor,r);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
