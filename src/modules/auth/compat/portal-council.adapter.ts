import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../portal/portal-guard.js';
import { councilCases, councilRegistry, submitRegistry } from '../../portal/council.service.js';
async function body(r:Request){try{return await r.json();}catch{return null;}}
export async function handleRegistry(r:Request){const g=await requirePortalActor(r,r.method==='POST'?'portal.write':'registry.view');if(!g.ok)return g.response;const x=r.method==='POST'?await submitRegistry(g.actor,await body(r),r):await councilRegistry(g.actor,r);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
export async function handleCases(r:Request){const g=await requirePortalActor(r,'cases.view');if(!g.ok)return g.response;const x=await councilCases(g.actor,r);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
