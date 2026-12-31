import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {handleStudentFeedback} from './student-feedback.js';
const origin='https://synthetic.invalid', api='https://supabase.synthetic.invalid';
const id='00000000-0000-4000-8000-000000000001';
const env={HUB_ORIGIN:origin,SUPABASE_URL:api,SUPABASE_PUBLISHABLE_KEY:'synthetic-key',AI:{},FEEDBACK_QUOTA_SECRET:'q'.repeat(32),WRITING_RETENTION_ENABLED:'true',WRITING_RECEIPT_SECRET:'r'.repeat(32),WRITING_FIRST_DRAFT_ENABLED:'true'};
const base={app:'essay',task:'Write an essay about a fictional school.',response:'  Fictional response with detail.  ',privacyNoticeAccepted:true};
const capture={captureId:id,sessionId:id,assignmentId:id,taskId:'synthetic_form',taskVersion:2};
const run=async(t,body,overrides={},answer=false)=>{
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  const path=new URL(url).pathname;calls.push(path);
  assert.equal(new URL(url).origin,api);
  if(path==='/auth/v1/user')return Response.json({id});
  if(path==='/rest/v1/profiles')return Response.json([{role:'student',active:true,must_change_password:false}]);
  if(path.endsWith('/writing_first_draft_feedback_allowed')){
   assert.equal(opts.headers.Authorization,'Bearer synthetic-jwt');
   assert.deepEqual(JSON.parse(opts.body),{p_capture:id,p_session:id,p_assignment:id,p_app:'essay_writing',p_task:base.task,p_task_id:'synthetic_form',p_task_version:2,p_assessment_digest:createHash('sha256').update(body.response).digest('hex')});
   return Response.json(answer);
  }
  if(path.endsWith('/writing_retention_feedback_allowed'))return Response.json(true);
  if(path.endsWith('/begin_student_feedback') || path.endsWith('/begin_student_feedback_v2'))return Response.json({allowed:false,reason:'daily_limit',retry_after:10});
  assert.fail('Unexpected request '+path);
 });
 const req=new Request(origin+'/feedback',{method:'POST',headers:{Origin:origin,Authorization:'Bearer synthetic-jwt','Content-Type':'application/json'},body:JSON.stringify(body)});
 const res=await handleStudentFeedback(req,{...env,...overrides},()=>assert.fail('AI must not be called'),()=>null);
 return {status:res.status,calls};
};
test('gated feedback requires complete capture and never reserves quota on missing proof',async t=>{
 const r=await run(t,base);assert.equal(r.status,400);assert.equal(r.calls.length,2);
});
test('gated feedback with invalid durable proof fails before quota',async t=>{
 const r=await run(t,{...base,...capture});assert.equal(r.status,403);assert.equal(r.calls.length,3);
});
test('verified capture binds exact text before retention and quota checks',async t=>{
 const r=await run(t,{...base,...capture},{},true);assert.equal(r.status,429);assert.deepEqual(r.calls.slice(2),['/rest/v1/rpc/writing_first_draft_feedback_allowed','/rest/v1/rpc/writing_retention_feedback_allowed','/rest/v1/rpc/begin_student_feedback']);
});
test('capture gate cannot run without retention receipt configuration',async t=>{
 const r=await run(t,{...base,...capture},{WRITING_RETENTION_ENABLED:'false'});assert.equal(r.status,503);assert.equal(r.calls.length,2);
});
test('default-disabled worker retains existing request contract',async t=>{
 const r=await run(t,base,{WRITING_FIRST_DRAFT_ENABLED:'false',WRITING_RETENTION_ENABLED:'false'});assert.equal(r.status,429);assert.deepEqual(r.calls.slice(2),['/rest/v1/rpc/begin_student_feedback_v2']);
});
