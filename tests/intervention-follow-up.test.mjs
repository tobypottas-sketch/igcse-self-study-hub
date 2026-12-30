import test from 'node:test';import assert from 'node:assert/strict';
import {proposeInterventionOutcomes as propose} from '../supabase/functions/_shared/intervention-follow-up.js';
const time=day=>new Date(Date.UTC(2026,11,day)).toISOString();
const cycle={id:'synthetic-cycle',baselineId:'b',followupId:'f',practicePlan:'Exact target practice',moderatedAt:time(1),condition:'supervised-independent',scoringVersion:'strict-correct-v1',coverageFingerprint:'fixed-coverage',durationSeconds:300,total:5,fingerprints:{baseline:'different-prompt-a',followup:'different-prompt-b'}};
const cohort=['one','two','three','four'];
const forms=['baseline','followup'].map((phase,i)=>({id:i?'f':'b',phase,cycleId:cycle.id,released:true,benchmark:cycle.fingerprints[phase],coverageFingerprint:cycle.coverageFingerprint,condition:cycle.condition,scoringVersion:cycle.scoringVersion,durationSeconds:cycle.durationSeconds,total:5,openedAt:time(i?5:2),closedAt:time(i?6:3),eligibleIds:cohort}));
const a=(studentId,formId,score)=>({studentId,formId,score,total:5,source:'supervised',released:true,status:'submitted',items:Array.from({length:5},(_,i)=>({type:'meaning',correct:i<score}))});
const input={cycle,forms,cohort,attempts:[a('one','b',0),a('one','f',4),a('two','b',1),a('two','f',2),a('three','b',2),a('three','f',3),a('four','b',1)]};
test('prospective synthetic independent pair offers review proposals, not automatic classifications',()=>{
 const result=propose(input);
 assert.equal(result.status,'teacher_review_required');
 assert.deepEqual(result.rows.map(x=>x.proposal),['improved','persistent_weakness','inconclusive','insufficient_evidence']);
 assert.equal(result.rows[0].baseline,0);assert.equal(result.rows[0].change,80);assert.equal(result.rows[3].followup,null);
});
test('does not mistake supported practice, changed coverage, missing supervision, repeated forms or short tests for improvement',()=>{
 for(const patch of [{condition:'assisted'},{released:false},{coverageFingerprint:'changed'},{benchmark:forms[0].benchmark},{openedAt:time(1)}]){
  assert.equal(propose({...input,forms:[forms[0],{...forms[1],...patch}]}).status,'insufficient_evidence');
 }
 assert.equal(propose({...input,cycle:{...cycle,total:4}}).reason,'too_few_matched_items');
 assert.equal(propose({...input,attempts:[{...input.attempts[0],source:'practice'},...input.attempts.slice(1)]}).reason,'invalid_independent_results');
});
