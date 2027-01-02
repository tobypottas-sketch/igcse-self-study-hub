import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGenuineDailyReviewSession} from '../src/vocabulary/daily-review-session.js';
import {adaptGenuineRetention} from '../src/reporting/genuine-retention.js';
import {retentionIntelligence} from '../src/reporting/retention-intelligence.js';
import {createRetentionHttpHandler} from '../supabase/functions/_shared/vocabulary-retention-http.js';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const question={reviewId:id(1),prompt:'Able to carry on',questionType:'type_word_from_definition'};
const receipt={reviewId:id(1),correct:false,outcome:'review_failure',correctWord:'continue'};
test('Genuine review reloads server state, retries the identical first response and never marks locally',async()=>{
 let saved,settled=false,requests=[],fail=true;
 const journal={read:()=>saved,write:v=>saved=structuredClone(v),clear:()=>saved=null};
 const invoke=async body=>{requests.push(body);if(body.action==='queue')return {day:'2027-01-01',allocated:1,invalidated:0,questions:settled?[]:[question],completed:settled?[receipt]:[]};if(fail)throw Error('offline');settled=true;return receipt;};
 let s=createGenuineDailyReviewSession({invoke,journal,newId:()=>id(3)});
 assert.equal(await s.load(),true);assert.equal(await s.submit('incorrect'),false);assert.equal(s.view().canRetry,true);
 s=createGenuineDailyReviewSession({invoke,journal});await s.load();assert.equal(s.view().canRetry,true);assert.equal(s.submit('continue'),false);
 fail=false;await s.retry();assert.deepEqual(requests.at(-1),requests[1]);s.next();assert.equal(s.view().correct,0);assert.equal(s.view().phase,'complete');
 s=createGenuineDailyReviewSession({invoke,journal});await s.load();assert.equal(s.view().phase,'complete');assert.equal(s.view().correct,0);
});
test('Genuine queue rejects answer leaks and synthetic shape',async()=>{
 const s=createGenuineDailyReviewSession({invoke:async()=>({day:'2027-01-01',allocated:1,invalidated:0,questions:[{...question,answer:'continue'}],completed:[]})});
 assert.equal(await s.load(),false);assert.equal(s.view().phase,'idle');
});
const data={schema:'retention-genuine-v1',scope:'genuine-class',classId:id(10),className:'G11 synthetic',asOfDay:'2027-01-01',learners:[{id:id(11),name:'Synthetic A',eligible:true},{id:id(12),name:'Synthetic B',eligible:true}],records:[]};
const row={id:id(20),learner:id(11),occurrence:'o',sense:'s',version:1,content:'a'.repeat(64),term:'continue',unit:1,schoolDay:'2027-01-01',issuedAt:'2027-01-01T01:00:00Z',reviewedAt:'2027-01-01T02:00:00Z',correct:false,gapSeconds:172800,state:'completed'};
test('Genuine report reconciles zero-correct, missing, unknown intervals and versioned identities',()=>{
 const raw={...data,records:[row,{...row,id:id(21),correct:true,gapSeconds:null,version:2},{...row,id:id(22),correct:null,gapSeconds:null,reviewedAt:null,state:'open'}]};
 const {d,rows}=adaptGenuineRetention(raw,id(10)),a=retentionIntelligence(d,rows);
 assert.deepEqual(a.accuracy,{correct:1,n:2});assert.equal(a.allocated,3);assert.equal(d.targets.length,2);assert.equal(a.students[1].accuracy.n,0);assert.equal(rows[1].bucket,null);
 assert.equal(retentionIntelligence(d,[rows[0]]).accuracy.correct,0);
 assert.throws(()=>adaptGenuineRetention({...raw,scope:'administrator-synthetic'},id(10)));
});
test('Genuine HTTP binds verified identity and rejects client score/actor',async()=>{
 let call;
 const handler=createRetentionHttpHandler({enabled:true,genuine:true,allowedOrigin:'https://example.test',authClient:{auth:{getUser:async()=>({data:{user:{id:id(11)}}})}},adminClient:{rpc:async(...args)=>{call=args;return {data:{day:'2027-01-01'}};}}});
 const req=body=>new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer synthetic'},body:JSON.stringify(body)});
 assert.equal((await handler(req({action:'queue',studentId:id(12)}))).status,400);
 assert.equal((await handler(req({action:'queue'}))).status,200);assert.deepEqual(call,['retention_genuine_queue',{p_student:id(11)}]);
 assert.equal((await handler(req({action:'respond',reviewId:id(1),attemptId:id(2),answer:'test',correct:true}))).status,400);
});

test('Cohort reconciles authorised class data and rejects stale, duplicate or unauthorised scope',()=>{
 const classIds=[id(10),id(13),id(14),id(15)];
 const raw={...data,scope:'genuine-cohort',classIds,className:'Authorised cohort (4 classes)',records:[row,{...row,id:id(21),learner:id(12),correct:true}]};
 const {d,rows}=adaptGenuineRetention(raw,'cohort',classIds);
 assert.equal(d.scope,'genuine-cohort');assert.deepEqual(retentionIntelligence(d,rows).accuracy,{correct:1,n:2});
 assert.throws(()=>adaptGenuineRetention(raw,'cohort',classIds.slice(0,3)));
 assert.throws(()=>adaptGenuineRetention({...raw,classIds:[...classIds.slice(0,3),id(99)]},'cohort',classIds));
 assert.throws(()=>adaptGenuineRetention({...raw,learners:[...raw.learners,raw.learners[0]]},'cohort',classIds));
 assert.throws(()=>adaptGenuineRetention({...raw,records:[row,row]},'cohort',classIds));
});
