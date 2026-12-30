import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeSupervisedImpact as summarize} from '../supabase/functions/_shared/supervised-assessment-impact.js';
const forms=[{id:'b',phase:'baseline',benchmark:'A',total:2},{id:'f',phase:'delayed',benchmark:'A',total:2}];
const a=(studentId,formId,score)=>({studentId,formId,score,total:2,source:'supervised',released:true,status:'submitted',items:[{type:'spelling',correct:score>0},{type:'meaning',correct:score>1}]});
const input={cohort:['s1','s2','s3'],forms,attempts:[a('s1','b',0),a('s1','f',2),a('s2','b',1),{studentId:'s2',formId:'f',status:'incomplete',source:'supervised',released:true}]};
test('paired improved scores, missingness and sensitivity are separate',()=>{
 const r=summarize(input);const c=r.comparisons[0];
 assert.equal(c.paired,1);assert.equal(c.missing,2);assert.equal(c.changePercentagePoints,100);
 assert.equal(c.baselineAverage,0);assert.equal(r.forms[0].average,25);
 assert.equal(r.forms[1].incomplete,1);assert.equal(r.forms[1].notStarted,1);
 assert.equal(c.missingSensitivity.lower,-100/3);assert.equal(c.missingSensitivity.upper,100);
});
test('family accuracy uses actual independent items',()=>{
 const r=summarize(input);assert.deepEqual(r.forms[0].breakdown.spelling,{correct:1,total:2,accuracy:50});
 assert.equal(r.forms[0].breakdown.context.accuracy,null);
});
test('incomparable benchmarks yield no change claim',()=>{
 assert.deepEqual(summarize({...input,forms:[forms[0],{...forms[1],benchmark:'B'}]}).comparisons,[]);
});
test('no paired results produces null not zero',()=>{
 const r=summarize({...input,attempts:[]});assert.equal(r.comparisons[0].changePercentagePoints,null);assert.equal(r.forms[0].average,null);
});
test('reject non-supervised, unreleased, duplicated, foreign, and malformed results',()=>{
 for(const patch of [{source:'practice'},{released:false},{studentId:'other'},{score:3},{items:[]},{status:'incomplete'}]){
  assert.throws(()=>summarize({...input,attempts:[{...input.attempts[0],...patch}]}));
 }
 assert.throws(()=>summarize({...input,attempts:[input.attempts[0],input.attempts[0]]}));
});
test('class transfers do not inflate baseline or follow-up eligibility',()=>{
 const result=summarize({...input,forms:[{...forms[0],eligibleIds:['s1','s2']},{...forms[1],eligibleIds:['s1','s2','s3']}]});
 assert.equal(result.forms[0].eligible,2);
 assert.equal(result.forms[1].eligible,3);
 assert.equal(result.comparisons[0].missing,1);
});
test('observed exposure and unit retention stay separate from supervised paired evidence',()=>{
 const result=summarize({...input,usage:[{studentId:'s1',practiceDays:5}],retention:[{formId:'f',unit:4,gap:'unknown',correct:false},{formId:'f',unit:4,gap:'7_13d',correct:true}]});
 assert.equal(result.comparisons[0].usageGroups[2].n,1);
 assert.equal(result.comparisons[0].confidence95,null);
 assert.equal(result.retentionByUnit[0].accuracy,50);
 assert.equal(result.retentionByObservedGap.find(g=>g.key==='unknown').accuracy,0);
});


test('Phase 3E reconciles matched distribution, zeros, attrition and eligibility',()=>{
 const cohort=['a','b','c','d','e','f','g','h','i'];
 const b={...forms[0],eligibleIds:cohort.slice(0,8)}, f={...forms[1],eligibleIds:['a','b','c','e','f','g','h','i']};
 const row=(id,form,status)=>({studentId:id,formId:form,status,source:'supervised',released:true});
 const r=summarize({cohort,forms:[b,f],attempts:[a('a','b',0),a('a','f',2),a('b','b',2),a('b','f',1),a('c','b',0),a('c','f',0),a('d','b',1),row('e','b','incomplete'),a('e','f',1),a('f','f',1),a('g','b',1),row('g','f','incomplete'),a('h','b',1),a('i','f',2)]});
 const c=r.comparisons[0];assert.deepEqual(c.distribution,{improved:1,unchanged:1,declined:1});assert.equal(c.paired,3);assert.equal(c.missing,5);
 assert.deepEqual(c.coverage,{baselineEligible:8,followupEligible:8,baselineCompleted:6,followupCompleted:6,followupOnlyEligible:1,excluded:{notEligibleAtFollowup:1,baselineIncomplete:1,baselineNotStarted:1,followupIncomplete:1,followupNotStarted:1}});
 assert.equal(c.baselineAverage,100/3);assert.equal(c.followupAverage,50);assert.equal(c.changePercentagePoints,50/3);assert.deepEqual(c.matchedMarks,{maximum:2,baseline:2/3,followup:1});
});
test('Phase 3E does not combine absolute marks across changed scoring scales',()=>{
 const f={...forms[1],total:4};const follow={...a('s1','f',2),total:4,items:[{type:'spelling',correct:true},{type:'meaning',correct:true},{type:'context',correct:false},{type:'context',correct:false}]};
 const c=summarize({cohort:['s1'],forms:[forms[0],f],attempts:[a('s1','b',1),follow]}).comparisons[0];
 assert.equal(c.matchedMarks,null);assert.equal(c.distribution.unchanged,1);
});
