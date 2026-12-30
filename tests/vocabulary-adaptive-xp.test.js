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

test('home and Unit screens use the same verified adaptive completion evidence', async () => {
 const {readFile} = await import('node:fs/promises');
 const app = await readFile(new URL('../src/vocabulary/app.js',import.meta.url),'utf8');
 const calls = [...app.matchAll(/progressSnapshot\(\{([\s\S]*?)\}\)/g)].map(match=>match[1]);
 assert.ok(calls.length >= 3, 'all app-level progress snapshot consumers are covered');
 for (const call of calls) {
   assert.match(call,/adaptiveCompletions\s*:/,'every snapshot must receive authoritative adaptive evidence');
 }
 const home = progressSnapshot({occurrences,adaptiveCompletions:[evidence('meaning')]});
 const unit = progressSnapshot({occurrences,adaptiveCompletions:[evidence('meaning')]});
 assert.equal(unit.units[4].masteredPathways,home.units[4].masteredPathways);
 assert.deepEqual(computeXp({missions:[],snapshot:unit}),computeXp({missions:[],snapshot:home}));
});

test('first adaptive completion cannot replace the standard XP coverage', async () => {
 const {registerPathwayCoverage}=await import('../src/vocabulary/pathway-coverage-store.js');
 const {coverageFromServerSetMembers}=await import('../supabase/functions/_shared/vocabulary-pathway-sets.js');
 const held={occurrence_id:'u4_held',vocabulary_id:'held',unit_number:4};
 const live=[...occurrences,held];
 const pathways=['meaning','context','word_families','paraphrasing','precision_use','spelling_recall'];
 const unitMastery={u4_held:{contextual_evidence:{pathwayProgress:Object.fromEntries(
   pathways.slice(1).map(path=>[path,{completedStages:stages.slice(0,4)}])
 )}}};
 clearPathwayCoverage();
 assert.equal(computeXp({snapshot:progressSnapshot({occurrences:live,unitMastery})}).total,825);
 const members=pathways.flatMap(pathway_id=>occurrences.map(({occurrence_id},i)=>({
   unit_number:4,pathway_id,occurrence_id,set_number:1,position:i+1
 })));
 registerPathwayCoverage(4,coverageFromServerSetMembers(members,live));
 try {
  const adaptiveCompletions=[evidence('meaning')];
  const inputs={occurrences:live,unitMastery,adaptiveCompletions};
  assert.equal(computeXp({snapshot:progressSnapshot(inputs)}).total,125);
  const verified=computeXp({snapshot:progressSnapshot({...inputs,preserveStandardRewards:true})});
  assert.equal(verified.parts.stageClears,800);
  assert.equal(verified.total,950);
  const {filterCurrentVerifiedAdaptiveEvidence}=await import('../src/vocabulary/adaptive-current-membership.js');
  const revised=members.map(row=>row.pathway_id==='meaning'&&row.position===10
    ? {...row,occurrence_id:held.occurrence_id} : row);
  const current=filterCurrentVerifiedAdaptiveEvidence(adaptiveCompletions,revised);
  assert.deepEqual(current,[]);
  // Reproduces the independent legacy-payments issue. The current evidence
  // filter is correct for learning, but it cannot serve as paid XP history.
  assert.equal(computeXp({snapshot:progressSnapshot({...inputs,adaptiveCompletions:current,preserveStandardRewards:true})}).total,825);
 } finally { clearPathwayCoverage(); }
});
