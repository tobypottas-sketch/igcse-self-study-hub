import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMeritStatus, countMasteredPathways} from '../src/vocabulary/merits.js';
const ids=Array.from({length:10},(_,i)=>'u4_'+i);
const occurrences=ids.map(occurrenceId=>({occurrenceId,unitNumber:4}));
const coverageByUnit={4:Object.fromEntries(['meaning','context','word_families','paraphrasing','precision_use','spelling_recall'].map(p=>[p,{available:p==='meaning',occurrenceIds:ids}]))};
const completion={student_id:'a',unit_number:4,pathway_id:'meaning',route_version:1,set_number:1,classification:'verified_accelerated',membership_snapshot:ids};
const base={occurrences,coverageByUnit,students:[{id:'a'},{id:'b'}]};
test('verified pathway earns one mastery merit without invented missions',()=>{
 const [a,b]=buildMeritStatus({...base,adaptiveCompletions:[completion,completion]});
 assert.equal(a.completedPathways,1);assert.equal(a.passedMissions,0);
 assert.deepEqual(a.pendingNumbers,[1]);assert.equal(b.earned,0);
});
test('unverified, unsupported, malformed and wrong-path records do not earn mastery',()=>{
 for(const patch of [{classification:'supported'},{route_version:2},{pathway_id:'context'},{unit_number:3},{membership_snapshot:ids.slice(1)},{membership_snapshot:Array(10).fill(ids[0])}]){
 assert.equal(countMasteredPathways({...base,adaptiveCompletions:[{...completion,...patch}]}),0);
 }
});
test('changed curriculum targets cannot be credited from old membership',()=>{
 const changed=[...ids.slice(1),'new'];
 assert.equal(countMasteredPathways({occurrences:changed.map(occurrenceId=>({occurrenceId,unitNumber:4})),coverageByUnit:{4:{...coverageByUnit[4],meaning:{available:true,occurrenceIds:changed}}},adaptiveCompletions:[completion]}),0);
});
test('existing award high-water mark prevents duplicate merit',()=>{
 const [a]=buildMeritStatus({...base,adaptiveCompletions:[completion],awards:[{studentId:'a',meritNumber:1}]});
 assert.deepEqual(a.pendingNumbers,[]);assert.equal(a.earned,1);
});

test('replaying verified accelerated evidence cannot multiply entitlement or cross student boundaries',()=>{
 const replay=Array.from({length:100},()=>({...completion,membership_snapshot:[...ids].reverse()}));
 const [a,b]=buildMeritStatus({...base,adaptiveCompletions:replay,awards:[{studentId:'a',meritNumber:1}]});
 assert.equal(a.completedPathways,1);
 assert.equal(a.passedMissions,0);
 assert.equal(a.earned,1);
 assert.deepEqual(a.pendingNumbers,[]);
 assert.equal(b.earned,0);
});
test('adaptive and conventional completion of the same pathway count mastery only once',()=>{
 const unitMastery=ids.map(occurrenceId=>({studentId:'a',occurrenceId,contextualEvidence:{pathwayProgress:{meaning:{completedStages:['recognise','match','apply','recall','mastery']}}}}));
 const [a]=buildMeritStatus({...base,unitMastery,adaptiveCompletions:[completion]});
 assert.equal(a.completedPathways,1);
 assert.equal(a.earned,1);
});
