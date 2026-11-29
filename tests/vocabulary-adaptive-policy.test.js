import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateAdaptiveChallenge as decide} from '../supabase/functions/_shared/vocabulary-adaptive-policy.js';
const members=Array.from({length:10},(_,i)=>'word'+i);
const fixture=(stage='recall')=>({unit:4,pathway:'meaning',stage,members,priorRecallVerified:stage==='mastery',attempts:members.map(targetId=>({targetId,stage,correct:true,firstResponse:true,unassisted:true,typed:true}))});
test('clean recall and mastery decisions',()=>{assert.equal(decide(fixture()),'challenge-mastery');assert.equal(decide(fixture('mastery')),'verified-completion');});
test('pilot scope and prior recall required',()=>{assert.equal(decide({...fixture(),unit:3}),'standard');assert.equal(decide({...fixture(),pathway:'paraphrasing'}),'standard');assert.equal(decide({...fixture('mastery'),priorRecallVerified:false}),'standard');});
test('missing, repeated, incorrect, assisted or nonproductive evidence fails closed',()=>{for(const patch of [{correct:false},{firstResponse:false},{unassisted:false},{typed:false},{targetId:members[1]},{stage:'apply'},{unassisted:undefined}]){const f=fixture();Object.assign(f.attempts[0],patch);assert.equal(decide(f),'supported');}const f=fixture();f.attempts.pop();assert.equal(decide(f),'supported');assert.equal(decide({...fixture(),members:[] }),'invalid');});
