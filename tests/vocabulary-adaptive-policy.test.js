import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateAdaptiveChallenge as evaluate} from '../supabase/functions/_shared/vocabulary-adaptive-policy.js';
const members=Array.from({length:10},(_,i)=>'word'+i);
function fixture(stage='recall',pathway='meaning') {
 const family={meaning:{recall:'type_word_from_definition',mastery:'gloss_in_context_type'},context:{recall:'type_missing_word',mastery:'type_in_passage'}}[pathway][stage];
 const assignments=members.map((targetId,i)=>({targetId,questionId:'q'+i,family}));
 return {unit:4,pathway,stage,members:[...members],assignments,priorRecallVerified:stage==='mastery',attempts:assignments.map((q,i)=>({...q,sequence:i+1,correct:true,typed:true,assisted:false,retry:false,revealed:false,hinted:false,servedStage:stage}))};
}
test('clean first-response typed challenges pass for both pilot pathways',()=>{
 for(const p of ['meaning','context']){assert.equal(evaluate(fixture('recall',p)),'challenge-mastery');assert.equal(evaluate(fixture('mastery',p)),'verified-completion');}
});
test('pilot restrictions and prior Recall',()=>{
 assert.equal(evaluate({...fixture(),unit:3}),'standard');
 assert.equal(evaluate({...fixture(),pathway:'paraphrasing'}),'standard');
 assert.equal(evaluate({...fixture('mastery'),priorRecallVerified:false}),'invalid');
});
test('ten unique issued identities and correct family are mandatory',()=>{
 for(const mutate of [f=>f.assignments[0].questionId='q1',f=>f.assignments[0].targetId='word1',f=>f.assignments[0].family='meaning_match',f=>f.members.pop(),f=>f.attempts[0].questionId='not-issued',f=>f.attempts[0].targetId='word1',f=>f.attempts[0].family='meaning_match']){
  const f=fixture();mutate(f);assert.equal(evaluate(f),'invalid');
 }
});
test('wrong answers, assistance, retries and wrong stage never accelerate',()=>{
 for(const patch of [{correct:false},{typed:false},{assisted:true},{retry:true},{hinted:true},{revealed:true},{servedStage:'apply'}]){
  const f=fixture();Object.assign(f.attempts[0],patch);assert.equal(evaluate(f),'supported');
 }
});
test('duplicate question attempt disqualifies; missing attempt does not falsely complete',()=>{
 const duplicate=fixture();duplicate.attempts.push({...duplicate.attempts[0],sequence:11});
 assert.equal(evaluate(duplicate),'supported');
 const missing=fixture();missing.attempts.pop();assert.equal(evaluate(missing),'incomplete');
 const duplicateSequence=fixture();duplicateSequence.attempts[1].sequence=1;assert.equal(evaluate(duplicateSequence),'invalid');
});
