import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../portal/portal-guard.js';
import { councilCaseAction, councilCases, councilRegistry, createCouncilCase, submitRegistry } from '../../portal/council.service.js';
async function body(r:Request){try{return await r.json();}catch{return null;}}
export async function handleRegistry(r:Request){const g=await requirePortalActor(r,r.method==='POST'?'portal.write':'registry.view');if(!g.ok)return g.response;const x=r.method==='POST'?await submitRegistry(g.actor,await body(r),r):await councilRegistry(g.actor,r);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
export async function handleCases(r:Request){const g=await requirePortalActor(r,r.method==='POST'?'cases.recommend':'cases.view');if(!g.ok)return g.response;const id=new URL(r.url).pathname.split('/').filter(Boolean).at(-1);const x=r.method==='POST'?(id&&id!=='cases'?await councilCaseAction(g.actor,id,await body(r),r):await createCouncilCase(g.actor,await body(r),r)):await councilCases(g.actor,r);return x.ok?jsonOk(x.value):jsonError(x.code,x.message,x.status);}
