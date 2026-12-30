import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeModeratedCycle as summarize} from '../supabase/functions/_shared/supervised-assessment-cycle.js';
const iso=day=>new Date(Date.UTC(2026,11,day)).toISOString();
const cycle={id:'c',practicePlan:'Targeted vocabulary practice',moderatedAt:iso(1),delayMinDays:7,delayMaxDays:14,baselineId:'b',followupId:'f',delayedId:'d',coverageFingerprint:'target-senses:ABC',durationSeconds:600,total:2,condition:'supervised-independent',scoringVersion:'strict-correct-v1',fingerprints:{baseline:'form-a',followup:'form-b',delayed:'form-c'}};
const forms=[['b','baseline','form-a',2],['f','followup','form-b',4],['d','delayed','form-c',12]].map(([id,phase,benchmark,day])=>({id,phase,benchmark,cycleId:'c',released:true,coverageFingerprint:cycle.coverageFingerprint,durationSeconds:600,total:2,condition:cycle.condition,scoringVersion:cycle.scoringVersion,openedAt:iso(day),closedAt:new Date(Date.parse(iso(day))+600000).toISOString(),eligibleIds:id==='b'?['s1','s2','s3']:['s1','s2','s4']}));
const a=(studentId,formId,score)=>({studentId,formId,score,total:2,source:'supervised',released:true,status:'submitted',items:[{type:'spelling',correct:score>0},{type:'meaning',correct:score>1}]});
const input={cycle,forms,cohort:['s1','s2','s3','s4'],attempts:[a('s1','b',0),a('s1','f',2),a('s1','d',1),a('s2','b',2),a('s2','f',1),a('s2','d',0),a('s3','b',1),a('s4','f',2)]};
test('matches exact prospectively moderated checkpoints, true zero and negative retention; transfers remain missing',()=>{
 const r=summarize(input);assert.equal(r.status,'available');assert.equal(r.comparison.paired,2);assert.equal(r.comparison.missing,1);assert.equal(r.comparison.changePercentagePoints,25);assert.equal(r.delayedComparison.changePercentagePoints,-50);assert.equal(r.delayedComparison.missing,1);assert.equal(r.formRelationship,'teacher-moderated forms');assert.equal('usageGroups' in r.comparison,false);assert.equal('baselineAdjustedUsage' in r.comparison,false);
});
test('excludes missing or retrospectively moderated, edited or incomparable forms',()=>{
 for(const patch of [{benchmark:'edited'},{cycleId:'other'},{durationSeconds:300},{total:1},{condition:'assisted'},{scoringVersion:'other'},{coverageFingerprint:'other'},{released:false},{openedAt:iso(1)}])assert.equal(summarize({...input,forms:[forms[0],{...forms[1],...patch},forms[2]]}).status,'insufficient_evidence',JSON.stringify(patch));
 assert.equal(summarize({...input,cycle:{...cycle,moderatedAt:iso(3)}}).status,'insufficient_evidence');
 assert.equal(summarize({...input,forms:forms.slice(0,2)}).reason,'missing_checkpoint');
});
test('checks ordering and delayed window; no automatic reinterpretation of evidence',()=>{
 assert.equal(summarize({...input,forms:[forms[0],forms[1],{...forms[2],openedAt:iso(5),closedAt:iso(6)}]}).reason,'outside_delayed_window');
 assert.equal(summarize({...input,forms:[forms[0],{...forms[1],openedAt:iso(2)},forms[2]]}).reason,'invalid_chronology');
});
test('missing results are null, not zero and unrelated forms are ignored',()=>{
 const r=summarize({...input,attempts:[]});assert.equal(r.status,'insufficient_evidence');assert.equal(r.comparison.changePercentagePoints,null);assert.equal(r.delayedComparison.changePercentagePoints,null);
 assert.deepEqual(summarize({...input,forms:[...forms,{id:'other'}]}),summarize(input));
});

test('moderated cycle returns only aggregate reconciled coverage and direction',()=>{
 const r=summarize(input);assert.equal(r.comparison.moderatedComparable,true);
 assert.deepEqual(r.comparison.distribution,{improved:1,unchanged:0,declined:1});
 assert.equal(r.comparison.coverage.excluded.notEligibleAtFollowup,1);
 assert.equal(r.comparison.coverage.followupOnlyEligible,1);
 assert.deepEqual(r.comparison.matchedMarks,{maximum:2,baseline:1,followup:1.5});
 assert.equal(JSON.stringify(r.comparison).includes('s1'),false);
});
