import test from 'node:test';
import assert from 'node:assert/strict';
import {createAssessmentHandler} from '../supabase/functions/_shared/supervised-assessment-http.js';
const id='12345678-1234-1234-1234-123456789012',session='11111111-1111-1111-1111-111111111111',origin='https://example.test';
function fixture({enabled=true,auth=true,error=null,sandboxOnly=false,scope=false}={}){
 const calls=[];
 const handler=createAssessmentHandler({enabled,sandboxOnly,allowedOrigin:origin,
 authClient:{auth:{getUser:async()=>auth?{data:{user:{id}}}:{error:true}}},
 adminClient:{rpc:async(name,args)=>{calls.push({name,args});return {data:name==='assessment_candidate_sandbox_scope'?scope:{saved:true},error};}}});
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
test('sandbox-only deployment cannot invoke genuine class list or create and denies foreign sessions',async()=>{
 const f=fixture({sandboxOnly:true});
 assert.equal((await f.request({action:'list'})).status,403);assert.equal(f.calls.length,0);
 assert.equal((await f.request({action:'create'})).status,403);assert.equal(f.calls.length,0);
 assert.equal((await f.request({action:'status',sessionId:session})).status,403);
 assert.deepEqual(f.calls.map(c=>c.name),['assessment_candidate_sandbox_scope']);
 const g=fixture({sandboxOnly:true,scope:true});
 assert.equal((await g.request({action:'status',sessionId:session})).status,200);
 assert.deepEqual(g.calls.map(c=>c.name),['assessment_candidate_sandbox_scope','assessment_candidate_student']);
});
test('lifecycle extension rejects forged actor and non-sandbox sessions',async()=>{
 for(const action of ['delete-draft','cancel-ready','schedule']){
  const body={action,sessionId:session,...(action==='schedule'?{scheduledAt:null}:{})};
  const blocked=fixture({sandboxOnly:true});
  assert.equal((await blocked.request(body)).status,403);
  assert.deepEqual(blocked.calls.map(c=>c.name),['assessment_candidate_sandbox_scope']);
  const allowed=fixture({sandboxOnly:true,scope:true});
  assert.equal((await allowed.request(body)).status,200);
  assert.equal(allowed.calls.at(-1).args.p_actor,id);
  assert.equal((await allowed.request({...body,actorId:session})).status,400);
 }
});
test('live transport delegates genuine moderated class authorization to service RPC, sandbox mode denies it',async()=>{
 const klass='22222222-2222-2222-2222-222222222222';
 const payload={action:'cycles',classId:klass};
 const blocked=fixture({sandboxOnly:true});assert.equal((await blocked.request(payload)).status,403);
 assert.deepEqual(blocked.calls.map(x=>x.name),['assessment_candidate_sandbox_class_scope']);
 const live=fixture();assert.equal((await live.request(payload)).status,200);
 assert.deepEqual(live.calls,[{name:'assessment_candidate_cycles',args:{p_actor:id,p_class:klass}}]);
 const denied=fixture({error:{message:'ACCESS_DENIED'}});assert.equal((await denied.request(payload)).status,403);
});
