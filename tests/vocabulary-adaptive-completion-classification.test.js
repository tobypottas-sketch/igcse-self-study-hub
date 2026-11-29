import test from 'node:test';
import assert from 'node:assert/strict';
import {COMPLETION,classifySetCompletion,satisfiesLearningRequirement} from '../src/vocabulary/completion-classification.js';
const members=Array.from({length:10},(_,i)=>'u4_'+i);
const evidence={student_id:'student_a',unit_number:4,pathway_id:'meaning',set_number:1,
  route_version:1,classification:'verified_accelerated',membership_snapshot:members};
const classify=(overrides={})=>classifySetCompletion({adaptiveCompletion:evidence,currentMembership:members,...overrides});
test('canonical: standard historical completion stays standard and never becomes accelerated',()=>{
 const row=classify({standardSet:{status:'maintain'}});
 assert.equal(row.kind,COMPLETION.STANDARD);
 assert.equal(row.completed,true);
 assert.equal(row.masteryVerified,false);
});
test('canonical: accelerated completion has verified mastery without invented stages',()=>{
 const row=classify();
 assert.equal(row.kind,COMPLETION.ACCELERATED);
 assert.equal(row.completed,true);
 assert.equal(row.masteryVerified,true);
 assert.equal(row.completedStandardStages,0);
 assert.equal(row.actualMissionCount,0);
});
test('canonical: invalid membership, supported and inactive evidence fail closed',()=>{
 assert.equal(classify({currentMembership:[...members.slice(1),'retired']}).completed,false);
 assert.equal(classify({adaptiveCompletion:{...evidence,classification:'supported'}}).completed,false);
 for(const status of ['supported','expired','disabled','open','recall_verified'])
   assert.equal(classify({adaptiveCompletion:null,challenge:{status}}).completed,false);
});
test('homework: verified accelerated Set meets Set/mastery objective but not specific standard stages',()=>{
 const row=classify();
 assert.equal(satisfiesLearningRequirement(row,{type:'set_completion'}),true);
 assert.equal(satisfiesLearningRequirement(row,{type:'pathway_mastery'}),true);
 assert.equal(satisfiesLearningRequirement(row,{type:'specific_stage',stage:'recognise'}),false);
 assert.equal(satisfiesLearningRequirement(row,{type:'specific_activity',activityId:'mission_123'}),false);
 assert.equal(satisfiesLearningRequirement(row,{type:'specific_activity',activityId:'mission_123'},['mission_123']),true);
});
test('homework: standard Set completion does not auto-fulfil independent mastery or unrecorded activity',()=>{
 const row=classify({standardSet:{status:'maintain'}});
 assert.equal(satisfiesLearningRequirement(row,{type:'set_completion'}),true);
 assert.equal(satisfiesLearningRequirement(row,{type:'pathway_mastery'}),false);
 assert.equal(satisfiesLearningRequirement(row,{type:'specific_stage',stage:'apply'}),false);
});

test('verified accelerated evidence cannot be reused for a different Set or pathway',()=>{
 assert.equal(classify({expectedUnitNumber:4,expectedPathwayId:'meaning',expectedSetNumber:1}).completed,true);
 for(const options of [
   {expectedUnitNumber:5},
   {expectedPathwayId:'context'},
   {expectedSetNumber:2}
 ])assert.equal(classify(options).completed,false);
 assert.equal(classify({adaptiveCompletion:{...evidence,set_number:2},expectedSetNumber:1}).completed,false);
 assert.equal(classify({adaptiveCompletion:{...evidence,pathway_id:'context'},expectedPathwayId:'meaning'}).completed,false);
});
