import test from 'node:test';
import assert from 'node:assert/strict';
import {matchedPeriods,reconcileChronology,retentionIntelligence,renderRetentionIntelligence} from '../src/reporting/retention-intelligence.js';
const DAY=86400;
const windows=[{start:-29,end:-15},{start:-14,end:0}];
const row=(learner,target,day,correct,bucket=3)=>({learner,target,day,offset:day*DAY,correct,bucket,gap:bucket===null?null:7*DAY});
test('matching balances identical learner, vocabulary and elapsed interval, excludes unknowns and missed reviews',()=>{
 const rows=[row(1,1,-25,false),row(1,1,-20,false),row(1,1,-13,true),row(1,1,-7,true),row(1,1,-1,true),
  row(2,1,-23,true),row(2,1,-9,false,2),row(1,2,-18,true),row(1,2,-12,null),row(1,3,-21,true,null),row(1,3,-8,true,null)];
 const a=matchedPeriods(rows,windows,2);
 assert.deepEqual(a.points,[{n:2,correct:0},{n:2,correct:2}]);assert.equal(a.change,100);assert.equal(a.matchedStrata,1);
 const b=matchedPeriods(rows,windows,20);assert.equal(b.change,null);assert.equal(b.sufficient,false);
});
test('different vocabulary, students and interval bands cannot be compared',()=>{
 const rows=[row(1,1,-20,true),row(2,1,-7,false),row(1,2,-7,true),row(1,1,-7,false,4)];
 assert.equal(matchedPeriods(rows,windows,1).n,0);
});
test('three periods require identical strata across all periods, no favourable unmatched trajectory',()=>{
 const rows=[row(1,1,-28,false),row(1,1,-18,true),row(1,1,-6,false),row(2,1,-5,true),row(3,1,-5,true)];
 const a=matchedPeriods(rows,[{start:-29,end:-20},{start:-19,end:-10},{start:-9,end:0}],1);
 assert.deepEqual(a.points,[{n:1,correct:0},{n:1,correct:1},{n:1,correct:0}]);assert.equal(a.change,0);
});
const minimal=()=>{
 const chronology=[[1,1,-21*DAY,false,null],[1,1,-14*DAY,false,7*DAY],[1,1,-7*DAY,true,7*DAY],[1,1,0,null,null]];
 const counts={allocated:4,attempts:3,correct:1,failures:2,known:2,long_correct:0};
 return {schema:'retention-dashboard-v2',scope:'administrator-synthetic',endDay:'2026-12-28',startDay:'2026-09-30',allocated:4,open:1,missed:0,attempts:3,correct:1,failures:2,knownIntervals:2,unknownIntervals:1,
 chronology,pairs:[{...counts,learner:1,target:1,known_failures:1,latest_correct:true,recurring:false,recovered:false}],
 students:[{...counts,learner:1,recurring:0,recovered:0}],targets:[{...counts,target:1,term:'target',unit:4,recurring:0,recovered:0,affected:1,students:1}],
 intervals:Array.from({length:7},(_,bucket)=>({bucket,attempts:bucket===3?2:0,correct:bucket===3?1:0,failures:bucket===3?1:0,min_seconds:bucket===3?7*DAY:null,max_seconds:bucket===3?7*DAY:null})),
 preview:{}};
};
test('chronology reconciles exact database pair and interval totals; rejects mismatch, duplicates, real scope',()=>{
 const d=minimal(),r=reconcileChronology(d);assert.equal(r.length,4);
 for(const patch of [{scope:'real'},{chronology:d.chronology.slice(1)},{chronology:[...d.chronology.slice(0,3),d.chronology[2]]},{chronology:d.chronology.map((r,i)=>i===2?[...r.slice(0,4),8*DAY]:r)},{pairs:[{...d.pairs[0],correct:2}]}])assert.equal(reconcileChronology({...d,...patch}),null);
 const a=retentionIntelligence(d,r,30);assert.equal(a.accuracy.n,3);assert.equal(a.allocated,4);assert.equal(a.students[0].secure,0);assert.equal(a.students[0].sustained,false);assert.equal(a.students[0].limited,true);assert.equal(a.students[0].recurring,0);
});
test('one successful recovery is not secure or sustained, with no fabricated comparison',()=>{
 const d=minimal(), r=[row(1,1,-28,false),row(1,1,-21,false),row(1,1,-7,true)];
 const a=retentionIntelligence(d,r,30);assert.equal(a.students[0].secure,0);assert.equal(a.students[0].improving,0);assert.equal(a.students[0].recurring,0);assert.equal(a.students[0].limited,true);
 const secure=retentionIntelligence(d,[...r,row(1,1,0,true)],30);assert.equal(secure.students[0].secure,1);
 const persistent=retentionIntelligence(d,[...r,row(1,1,0,false)],30);assert.equal(persistent.students[0].recurring,1);
});
test('rendered primary view provides evidence, no fabricated delta, and no assignment action',()=>{
 const d=minimal(),root={innerHTML:'',querySelector:()=>({}),querySelectorAll:()=>[]};renderRetentionIntelligence(root,d,reconcileChronology(d),{renderPreview:()=>{},renderIntervals:()=>''});
 assert.match(root.innerHTML,/Retention over time/);assert.match(root.innerHTML,/Not enough comparable evidence/);assert.match(root.innerHTML,/What to teach next/);assert.match(root.innerHTML,/Sandbox only/);assert.doesNotMatch(root.innerHTML,/Prepare homework|Assign homework/);
});
test('empty selected student period shows concise insufficient evidence, not an all-zero table',()=>{
 const d=minimal(); const select={value:'30',focus(){}}, nav={dataset:{view:'student'}};
 const root={innerHTML:'',querySelector:s=>s==='[data-range]'?select:{focus(){}},querySelectorAll:s=>s==='[data-view]'?[nav]:[]};
 renderRetentionIntelligence(root,d,[row(1,1,-60,true)],{renderPreview:()=>{},renderIntervals:()=>''});
 nav.onclick();select.onchange();
 assert.match(root.innerHTML,/Insufficient evidence: no completed independent recall in this period/);
 assert.doesNotMatch(root.innerHTML,/Student vocabulary evidence|Student detailed recall/);
});
