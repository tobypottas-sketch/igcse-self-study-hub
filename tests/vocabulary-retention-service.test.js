import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createDailyReviewService} from '../supabase/functions/_shared/vocabulary-retention-service.js';
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto});
const actor='00000000-0000-4000-8000-000000000001',reviewId='00000000-0000-4000-8000-000000000002',attemptId='00000000-0000-4000-8000-000000000003';
const now=new Date('2026-12-14T00:00:00Z');
function fixture(overrides={}){
 let assignment;
 const store={isPilotStudent:async()=>true,rateAllow:async()=>true,prepare:async()=>{},dueCandidates:async()=>[{active:true,policyVersion:1,occurrenceId:'o1',dueAt:now.toISOString()}],
 loadCatalogue:async()=>({occurrence:{active:true,status:'live',occurrence_id:'o1',sense_id:'s1',vocabulary_id:'v1'},item:{vocabulary_id:'v1',term:'sustainable',senses:[{senseId:'s1',meaning:'Able to continue without exhausting resources.'}]}}),
 issue:async(studentId,row,material)=>assignment={reviewId,studentId,occurrenceId:row.occurrenceId,contentId:material.contentId,contentVersion:material.contentVersion,promptSnapshot:'Able to continue without exhausting resources.',answerSnapshot:material.answer},
 loadAssignment:async()=>assignment,settle:async(a,b,c,e)=>({correct:e.correct,outcome:e.correct?'independent_success':'review_failure'}),...overrides};
 return createDailyReviewService({enabled:true,authenticate:async()=>actor,store,clock:()=>now});
}
test('disabled by default before authentication',async()=>{
 const service=createDailyReviewService();assert.equal((await service()).status,404);
});
test('pilot authorization and strict payload',async()=>{
 assert.equal((await fixture({isPilotStudent:async()=>false})({body:{action:'queue'}})).status,403);
 assert.equal((await fixture()({body:{action:'queue',studentId:actor}})).status,400);
});
test('queue emits only public prompt and review identifier; response uses server marking',async()=>{
 const service=fixture(),q=await service({body:{action:'queue'}});
 assert.equal(q.status,200);assert.deepEqual(Object.keys(q.body.questions[0]).sort(),['prompt','questionType','reviewId']);
 const r=await service({body:{action:'respond',reviewId,attemptId,answer:'Sustainable.'}});
 assert.deepEqual(r.body,{correct:true,outcome:'independent_success',reviewId,correctWord:'sustainable'});
});
test('other student assignment cannot settle',async()=>{
 const service=fixture({loadAssignment:async()=>({reviewId,studentId:'other'})});
 assert.equal((await service({body:{action:'respond',reviewId,attemptId,answer:'x'}})).status,404);
});
test('client cannot submit correctness or independence claims',async()=>{
 const service=fixture();assert.equal((await service({body:{action:'respond',reviewId,attemptId,answer:'x',correct:true}})).status,400);
});

test('corrective feedback uses the issued snapshot even after catalogue edits',async()=>{
 let changed=false;
 const service=fixture({loadCatalogue:async()=>({occurrence:{active:true,status:'live',occurrence_id:'o1',sense_id:'s1',vocabulary_id:'v1'},item:{vocabulary_id:'v1',term:changed?'renewable':'sustainable',senses:[{senseId:'s1',meaning:'Able to continue without exhausting resources.'}]}})});
 assert.equal((await service({body:{action:'queue'}})).body.questions.length,1);
 changed=true;
 const r=await service({body:{action:'respond',reviewId,attemptId,answer:'sustainable'}});
 assert.equal(r.body.correct,true);assert.equal(r.body.correctWord,'sustainable');
});

test('durable rate denial occurs before issuing or marking questions',async()=>{
 const service=fixture({rateAllow:async()=>false,dueCandidates:async()=>{throw Error('must not issue');}});
 assert.equal((await service({body:{action:'queue'}})).status,429);
});
