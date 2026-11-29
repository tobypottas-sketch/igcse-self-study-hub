import test from 'node:test';
import assert from 'node:assert/strict';
import {progressSnapshot,computeXp,XP_RULES} from '../src/vocabulary/engagement-model.js';
import {clearPathwayCoverage} from '../src/vocabulary/pathway-coverage-store.js';

const stages=['recognise','match','apply','recall','mastery'];
const occurrences=Array.from({length:10},(_,i)=>({
  occurrence_id:'u4_x'+i,vocabulary_id:'vocab_x'+i,unit_number:4
}));
const evidence=pathway=>({
  student_id:'student_a',unit_number:4,pathway_id:pathway,set_number:1,route_version:1,
  classification:'verified_accelerated',membership_snapshot:occurrences.map(x=>x.occurrence_id)
});
function fullMastery(pathway,ids){
 const rows={};
 for(const id of ids)rows[id]={contextual_evidence:{pathwayProgress:{
   [pathway]:{completedStages:stages}
 }}};
 return rows;
}
test('verified accelerated mastery earns existing pathway XP, not five invented stage clears',()=>{
 clearPathwayCoverage();
 const snapshot=progressSnapshot({occurrences,adaptiveCompletions:[evidence('meaning')]});
 const xp=computeXp({missions:[],snapshot});
 assert.equal(snapshot.masteredPathwayCount,1);
 assert.equal(snapshot.passedStages,0);
 assert.equal(xp.parts.pathwayMasteries,XP_RULES.pathwayMastery);
 assert.equal(xp.parts.stageClears,0);
 assert.equal(xp.parts.missions,0);
});
test('hybrid standard and accelerated evidence earns one pathway, never double',()=>{
 clearPathwayCoverage();
 const mastery=fullMastery('meaning',occurrences.slice(0,5).map(x=>x.occurrence_id));
 const snapshot=progressSnapshot({occurrences,unitMastery:mastery,adaptiveCompletions:[evidence('meaning'),evidence('meaning')]});
 assert.equal(snapshot.masteredPathwayCount,1);
 assert.equal(computeXp({missions:[],snapshot}).parts.pathwayMasteries,XP_RULES.pathwayMastery);
});
test('two pilot pathways can both qualify while incomplete and unsupported evidence cannot',()=>{
 clearPathwayCoverage();
 const both=progressSnapshot({occurrences,adaptiveCompletions:[evidence('meaning'),evidence('context')]});
 assert.equal(both.masteredPathwayCount,2);
 const unsupported=progressSnapshot({occurrences,adaptiveCompletions:[{...evidence('meaning'),classification:'supported'}]});
 assert.equal(unsupported.masteredPathwayCount,0);
 const drift=progressSnapshot({occurrences,adaptiveCompletions:[{...evidence('meaning'),membership_snapshot:occurrences.slice(1).map(x=>x.occurrence_id).concat('retired')}]});
 assert.equal(drift.masteredPathwayCount,0);
});
