import test from 'node:test';
import assert from 'node:assert/strict';
import {filterCurrentVerifiedAdaptiveEvidence} from '../src/vocabulary/adaptive-current-membership.js';

const membership=Array.from({length:10},(_,i)=>({
  unit_number:4,pathway_id:'meaning',set_number:1,occurrence_id:'word_'+i
}));
const evidence={
  student_id:'synthetic_student',unit_number:4,pathway_id:'meaning',set_number:1,
  route_version:1,classification:'verified_accelerated',
  membership_snapshot:membership.map(r=>r.occurrence_id)
};
const matching=(rows,sets=membership)=>filterCurrentVerifiedAdaptiveEvidence(rows,sets);

test('only exact published Set membership can earn current accelerated credit',()=>{
 assert.deepEqual(matching([evidence]),[evidence]);
 assert.deepEqual(matching([{...evidence,membership_snapshot:[...evidence.membership_snapshot].reverse()}]),[
   {...evidence,membership_snapshot:[...evidence.membership_snapshot].reverse()}]);
});
test('missing, additional and substituted vocabulary targets invalidate current credit',()=>{
 assert.deepEqual(matching([evidence],membership.slice(1)),[]);
 assert.deepEqual(matching([evidence],[...membership,{...membership[0],occurrence_id:'extra'}]),[]);
 assert.deepEqual(matching([evidence],[...membership.slice(1),{...membership[0],occurrence_id:'substitute'}]),[]);
});
test('post-issue and post-completion curriculum drift excludes old evidence without mutating it',()=>{
 const history=structuredClone(evidence);
 const current=[...membership.slice(0,9),{...membership[9],occurrence_id:'new_word'}];
 assert.deepEqual(matching([evidence],current),[]);
 assert.deepEqual(evidence,history);
});
test('wrong Unit, Set, pathway, duplicate targets and unsupported outcome fail closed',()=>{
 assert.deepEqual(matching([{...evidence,set_number:2}]),[]);
 assert.deepEqual(matching([{...evidence,unit_number:5}]),[]);
 assert.deepEqual(matching([{...evidence,pathway_id:'context'}]),[]);
 assert.deepEqual(matching([{...evidence,membership_snapshot:[...evidence.membership_snapshot.slice(0,9),'word_0']}]),[]);
 assert.deepEqual(matching([{...evidence,classification:'supported'}]),[]);
 assert.deepEqual(matching([{...evidence,route_version:3}]),[]);
});
test('duplicate completion records cannot inflate unique covered Sets',()=>{
 const unique=new Set(matching([evidence,evidence]).map(row=>JSON.stringify([
   row.student_id,row.unit_number,row.pathway_id,row.set_number
 ])));
 assert.equal(unique.size,1);
});
