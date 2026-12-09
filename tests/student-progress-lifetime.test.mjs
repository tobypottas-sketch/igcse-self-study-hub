import test from 'node:test';
import assert from 'node:assert/strict';
import { lifetimePracticeStatus,compareLifetimePractice,loadLifetimePractice } from '../src/reporting/lifetime-practice.js';
import { renderStudentProgress } from '../src/views/student-progress.js';
const now=Date.parse('2026-12-09T01:00:00Z');
const row=(id,date,extra={})=>({studentId:id,displayName:id,classId:'c',className:'Class',activeDays:0,practiceState:'no-records',lifetimeLastPractice:date,awardedMerits:0,pendingMerits:0,...extra});
test('school-day recency and evidence states',()=>{
  assert.equal(lifetimePracticeStatus(row('a','2026-12-08T16:01:00Z'),now).label,'Today');
  assert.equal(lifetimePracticeStatus(row('a','2026-12-04T01:00:00Z'),now).tone,'warning');
  assert.equal(lifetimePracticeStatus(row('a','2026-11-27T01:00:00Z'),now).tone,'stale');
  assert.equal(lifetimePracticeStatus(row('a',null),now).rank,1);
  assert.equal(lifetimePracticeStatus(row('a',null,{awardedMerits:3}),now).rank,2);
  assert.equal(lifetimePracticeStatus(row('a',undefined),now).rank,2);
  assert.equal(lifetimePracticeStatus(row('a','2026-12-10T01:00:00Z'),now).rank,2);
});
test('sort and period independence',()=>{
 const rows=[row('a','2026-12-04T01:00:00Z',{awardedMerits:3}),row('b','2026-11-27T01:00:00Z'),row('c',null),row('d',undefined)];
 assert.deepEqual([...rows].sort((a,b)=>compareLifetimePractice(a,b,now,'inactive')).map(r=>r.studentId),['b','a','c','d']);
 assert.equal([...rows].sort((a,b)=>compareLifetimePractice(a,b,now,'never'))[0].studentId,'c');
 const root={innerHTML:''};
 renderStudentProgress(root,{snapshot:{students:rows},period:{start:now-86400000,end:now+1,asOf:now},kind:'today',classId:'c',tab:'students'});
 assert.match(root.innerHTML,/Practice this period/);assert.match(root.innerHTML,/5 days ago/);assert.match(root.innerHTML,/4 Dec 2026/);
 assert.match(root.innerHTML,/No practice this period/);assert.match(root.innerHTML,/Last activity unavailable/);
});
test('single authorised batch and missing RPC fail safely',async()=>{
 let calls=0;const client={rpc:async(name,args)=>{calls++;assert.equal(name,'teacher_progress_last_practice');assert.equal(args.p_assigned_only,true);return {data:[{student_id:'a',last_practice:null},{student_id:'foreign',last_practice:null}]}}};
 const result=await loadLifetimePractice(client,[{id:'a'},{id:'b'}],true);
 assert.equal(calls,1);assert.deepEqual([...result],[['a',null]]);
 assert.equal((await loadLifetimePractice({rpc:async()=>({error:{code:'PGRST202'}})},[{id:'a'}],true)).size,0);
});
