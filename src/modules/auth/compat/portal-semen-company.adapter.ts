import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../portal/portal-guard.js';
import { semenCatalog, semenProfile, submitSemenBatch, submitSemenBull } from '../../portal/semen-company.service.js';
async function body(r:Request){try{return await r.json();}catch{return null;}}
export async function handleSemenProfile(r:Request){const g=await requirePortalActor(r,'dashboard.view');if(!g.ok)return g.response;const x=await semenProfile(g.actor);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
export async function handleSemenCatalog(r:Request){const g=await requirePortalActor(r,'dashboard.view');if(!g.ok)return g.response;const x=await semenCatalog(g.actor);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
export async function handleSemenBatchSubmit(r:Request){const g=await requirePortalActor(r,'portal.write');if(!g.ok)return g.response;const x=await submitSemenBatch(g.actor,await body(r),r);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
export async function handleSemenBullSubmit(r:Request){const g=await requirePortalActor(r,'portal.write');if(!g.ok)return g.response;const x=await submitSemenBull(g.actor,await body(r),r);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
