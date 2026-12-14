import { executeCouncilRecommendation } from '../../../modules/portal/council-admin.service.js';
import { requireAdminApiActor } from '../../lib/admin-auth/api-guard.js';
import { jsonError,jsonOk } from '../../lib/api-response.js';
export async function POST(request:Request,ctx:{params:Promise<{id:string}>}){const a=await requireAdminApiActor(request);if(!a.ok)return a.response;const body=await request.json().catch(()=>({}));const r=await executeCouncilRecommendation({id:a.actor.id,role:String(a.actor.role)},(await ctx.params).id,typeof body.reason==='string'?body.reason:'',request);return r.ok?jsonOk(r.value):jsonError(r.code,r.message,r.status);}
