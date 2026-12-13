import test from 'node:test';
import assert from 'node:assert/strict';
import {createAssessmentHandler} from '../supabase/functions/_shared/supervised-assessment-http.js';
const id='12345678-1234-1234-1234-123456789012',session='11111111-1111-1111-1111-111111111111',origin='https://example.test';
function fixture({enabled=true,auth=true,error=null}={}){
 const calls=[];
 const handler=createAssessmentHandler({enabled,allowedOrigin:origin,
 authClient:{auth:{getUser:async()=>auth?{data:{user:{id}}}:{error:true}}},
 adminClient:{rpc:async(name,args)=>{calls.push({name,args});return {data:{saved:true},error};}}});
 const request=(body,options={})=>handler(new Request(origin,{method:'POST',headers:{origin,authorization:'Bearer synthetic',...options},body:JSON.stringify(body)}));
 return {calls,request};
}
test('default disabled and origin gate prevent RPC',async()=>{
 const f=fixture({enabled:false});assert.equal((await f.request({action:'list'})).status,404);assert.equal(f.calls.length,0);
 const g=fixture();assert.equal((await g.request({action:'list'},{origin:'https://other.test'})).status,403);assert.equal(g.calls.length,0);
});
test('actor from authenticated server only; forged actor rejected',async()=>{
 const f=fixture();assert.equal((await f.request({action:'status',sessionId:session})).status,200);
 assert.deepEqual(f.calls,[{name:'assessment_candidate_student',args:{p_actor:id,p_session:session,p_start:false}}]);
 assert.equal((await f.request({action:'status',sessionId:session,actorId:session})).status,400);
 assert.equal(f.calls.length,1);
});
test('invalid answer and unauthenticated requests never reach database',async()=>{
 const f=fixture();assert.equal((await f.request({action:'save',sessionId:session,itemId:id,answer:'x',revision:0})).status,400);
 const g=fixture({auth:false});assert.equal((await g.request({action:'list'})).status,401);assert.equal(g.calls.length,0);
});
test('deny cross-class errors, suppress server diagnostics',async()=>{
 const f=fixture({error:{message:'ACCESS_DENIED private detail'}});
 const r=await f.request({action:'teacher-report',sessionId:session});assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'ACCESS_DENIED'});
 const g=fixture({error:{message:'private bank data'}});const p=await g.request({action:'list'});assert.equal(p.status,503);assert.deepEqual(await p.json(),{error:'ASSESSMENT_UNAVAILABLE'});
});
