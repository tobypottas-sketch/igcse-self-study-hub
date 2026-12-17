import test from 'node:test';
import assert from 'node:assert/strict';
import {createFirstDraftFlow,comparableWritingProgress,createAssignedDraftCapture} from '../src/writing/first-draft-evidence.js';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const snap=()=>({appKey:'review_writing',task:'Review a fictional museum.',response:'Original response.',assessmentResponse:'Original response.',taskId:'museum_a',taskVersion:1,assignmentId:id(1),sessionId:id(2),sections:['Original response.']});
const proof=({requestId,snapshot})=>({submissionId:id(3),captureId:id(4),requestId,sessionId:snapshot.sessionId,assignmentId:snapshot.assignmentId,capturedAt:'2026-12-01T08:00:00Z',condition:'pre_feedback_capture'});
test('disabled or unconsented routes never save or call AI',async()=>{
 let calls=0;const disabled=createFirstDraftFlow({persistFirstDraft:()=>calls++,requestFeedback:()=>calls++});
 await assert.rejects(disabled.save(snap(),{explicitSubmit:true}),/disabled/);
 const enabled=createFirstDraftFlow({enabled:true,persistFirstDraft:()=>calls++,requestFeedback:()=>calls++});
 await assert.rejects(enabled.save(snap()),/Explicit/);await assert.rejects(enabled.feedback(snap(),{privacyNoticeAccepted:true}),/Save/);assert.equal(calls,0);
});
test('first draft survives feedback failure and receives exact proof before next attempt',async()=>{
 let calls=[],fail=true;const f=createFirstDraftFlow({enabled:true,uuidForRequest:()=>id(5),persistFirstDraft:async p=>{calls.push('save');return proof(p);},requestFeedback:async p=>{calls.push('AI');assert.equal(p.captureId,id(4));assert.equal(p.response,snap().assessmentResponse);if(fail)throw Error('quota');return 'feedback';}});
 await f.save(snap(),{explicitSubmit:true});assert.equal(f.capture.submissionId,id(3));await assert.rejects(f.feedback(snap(),{privacyNoticeAccepted:true}),/quota/);assert.equal(f.capture.submissionId,id(3));fail=false;
 assert.equal(await f.feedback(snap(),{privacyNoticeAccepted:true}),'feedback');assert.deepEqual(calls,['save','AI','AI']);
 await assert.rejects(f.feedback({...snap(),response:'Edited'},{privacyNoticeAccepted:true}),/exact/);
 await assert.rejects(f.save({...snap(),response:'Edited'},{explicitSubmit:true}),/revision/);
});
test('failed durable acknowledgement does not reveal feedback; retry reuses request ID',async()=>{
 let retries=[],fail=true;const f=createFirstDraftFlow({enabled:true,uuidForRequest:()=>id(5),persistFirstDraft:async p=>{retries.push(p.requestId);if(fail)throw Error('network');return proof(p);},requestFeedback:()=>{throw Error('unexpected AI');}});
 await assert.rejects(f.save(snap(),{explicitSubmit:true}),/network/);assert.equal(f.capture,null);
 await assert.rejects(f.feedback(snap(),{privacyNoticeAccepted:true}),/Save/);
 await assert.rejects(f.save({...snap(),response:'edited'},{explicitSubmit:true}),/Retry exact/);
 fail=false;await f.save(snap(),{explicitSubmit:true});assert.deepEqual(retries,[id(5),id(5)]);
});
test('concurrent capture and malformed proof fail closed',async()=>{
 let finish;const f=createFirstDraftFlow({enabled:true,uuidForRequest:()=>id(5),persistFirstDraft:()=>new Promise(r=>finish=r),requestFeedback:()=>{}});
 const pending=f.save(snap(),{explicitSubmit:true});await assert.rejects(f.save(snap(),{explicitSubmit:true}),/already running/);finish({submissionId:id(3)});await assert.rejects(pending,/not confirmed/);assert.equal(f.capture,null);
});
const row=(n,over={})=>({studentId:id(10),submissionId:id(100+n),attemptId:id(200+n),parentSubmissionId:null,condition:'supervised_independent',supervisionVerified:true,captureVerified:true,capturedAt:'2026-12-01T08:00:00Z',submittedAt:`2026-12-${String(n+1).padStart(2,'0')}T09:00:00Z`,firstHubFeedbackAt:null,moderatedComparable:true,appKey:'review_writing',comparisonGroup:'approved_review_1',conditionsVersion:'supervised_v1',rubricVersion:'cambridge_2024',taskId:'review_'+n,taskVersion:1,teacherMark:{source:'teacher_confirmed',returned:true,rubricVersion:'cambridge_2024',content:0,language:0},...over});
test('uses zero teacher marks, matched independent forms and negative growth; never treats AI as attainment',()=>{
 const result=comparableWritingProgress([row(1,{teacherMark:{source:'teacher_confirmed',returned:true,rubricVersion:'cambridge_2024',content:5,language:7}}),row(2),row(3,{condition:'practice_unknown'}),row(4,{condition:'pre_feedback_capture'}),row(5,{parentSubmissionId:id(101)}),row(6,{teacherMark:{source:'AI',content:6,language:9}})],{studentId:id(10)});
 assert.equal(result.series[0].n,2);assert.deepEqual(result.series[0].growth,{content:-5,language:-7,total:-12});assert.equal(result.exclusions.notSupervised,2);assert.equal(result.exclusions.revisions,1);assert.equal(result.exclusions.missingTeacherMark,1);
});
test('different conditions/rubric/type are not combined, repeated form and ambiguous attempts excluded',()=>{
 const r=comparableWritingProgress([row(1),row(2,{taskId:'review_1'}),row(3,{conditionsVersion:'different'}),row(4,{attemptId:id(999)}),row(5,{attemptId:id(999)}),row(6,{appKey:'essay_writing'})],{studentId:id(10)});
 assert.equal(r.exclusions.repeatedForm,1);assert.equal(r.exclusions.ambiguousAttempt,2);assert.equal(r.series.length,3);assert.ok(r.series.every(g=>g.growth===null));
});
test('rejects out-of-scope or duplicate evidence and ignores premature AI feedback',()=>{
 assert.throws(()=>comparableWritingProgress([row(1,{studentId:id(11)})],{studentId:id(10)}),/out-of-scope/);
 assert.throws(()=>comparableWritingProgress([row(1),row(1)],{studentId:id(10)}),/Duplicate/);
 const r=comparableWritingProgress([row(1,{firstHubFeedbackAt:'2026-12-01T07:59:00Z'})],{studentId:id(10)});assert.equal(r.exclusions.notSupervised,1);assert.equal(r.series.length,0);
});

test('assigned capture defaults off; enabled requires explicit submission and a verified server gate',async()=>{
 let calls=[];const client={rpc:async(name)=>{calls.push(name);return {data:false};}};
 const context=snap();await assert.rejects(createAssignedDraftCapture(client,context).submit('a draft',{explicitSubmit:true}),/disabled/);
 const active=createAssignedDraftCapture(client,context,{enabled:true});await assert.rejects(active.submit('a draft'),/Explicit/);assert.deepEqual(calls,[]);
 await assert.rejects(active.submit('a draft',{explicitSubmit:true}),/disabled/);assert.deepEqual(calls,['writing_first_draft_status']);
});
test('assigned capture calls actual RPC contract, keeps precise retry and never requests feedback',async()=>{
 let calls=[],fail=true;const context=snap();const client={rpc:async(name,args)=>{calls.push([name,args]);if(name==='writing_first_draft_status')return {data:true};if(name==='writing_first_draft_begin')return {data:id(2)};if(name==='writing_first_draft_capture'){if(fail)return {error:true};return {data:proof({requestId:args.p_request,snapshot:{sessionId:args.p_session,assignmentId:context.assignmentId}})};}throw Error('unexpected RPC');}};
 const capture=createAssignedDraftCapture(client,context,{enabled:true,uuidForRequest:()=>id(5)}),raw='  Original response.  ';
 await assert.rejects(capture.submit(raw,{explicitSubmit:true}),/unavailable/);await assert.rejects(capture.submit('changed',{explicitSubmit:true}),/Retry exact/);fail=false;
 const result=await capture.submit(raw,{explicitSubmit:true});assert.equal(result.condition,'pre_feedback_capture');assert.equal(calls.filter(([n])=>n==='writing_first_draft_begin').length,1);
 const captured=calls.filter(([n])=>n==='writing_first_draft_capture').map(([,a])=>a);assert.deepEqual(captured,[{p_session:id(2),p_request:id(5),p_response:raw,p_sections:null},{p_session:id(2),p_request:id(5),p_response:raw,p_sections:null}]);
});
