import test from 'node:test';
import assert from 'node:assert/strict';
import {loadVerifiedAdaptiveCompletions} from '../src/vocabulary/data.js';

const members=Array.from({length:10},(_,i)=>({unit_number:4,pathway_id:'meaning',set_number:1,occurrence_id:'id_'+i}));
const evidence={student_id:'fake-student',unit_number:4,pathway_id:'meaning',set_number:1,route_version:1,
 classification:'verified_accelerated',membership_snapshot:members.map(x=>x.occurrence_id)};
function client(rows,sets=members,{error=null,memberError=null}={}){
 const calls=[];
 return {calls,from(table){
  calls.push(table);
  let q={select(){return this},eq(){return this},order(){return this},
    then(resolve,reject){return Promise.resolve(table==='vocabulary_verified_adaptive_evidence'
      ?{data:rows,error}:{data:sets,error:memberError}).then(resolve,reject)}};
  return q;
 }};
}
test('student dashboard reads current published Set identity before allowing mastery evidence',async()=>{
 const c=client([evidence]);
 assert.deepEqual(await loadVerifiedAdaptiveCompletions(c),[evidence]);
 assert.deepEqual(c.calls,['vocabulary_verified_adaptive_evidence','vocabulary_set_members']);
});
test('student dashboard drops changed Set without erasing historical challenge',async()=>{
 const changed=[...members.slice(1),{...members[0],occurrence_id:'replacement'}];
 const c=client([evidence],changed);
 assert.deepEqual(await loadVerifiedAdaptiveCompletions(c),[]);
 assert.equal(evidence.membership_snapshot.length,10);
});
test('missing pilot schema is safe, but unexpected or unauthorised reads are not silent zero',async()=>{
 const absent=client([],members,{error:{code:'PGRST205'}});
 assert.deepEqual(await loadVerifiedAdaptiveCompletions(absent),[]);
 assert.deepEqual(absent.calls,['vocabulary_verified_adaptive_evidence']);
 const denied=client([],members,{error:{code:'42501'}});
 await assert.rejects(loadVerifiedAdaptiveCompletions(denied),/Unable to load verified adaptive mastery evidence/);
 const missingMembership=client([evidence],members,{memberError:{code:'42501'}});
 await assert.rejects(loadVerifiedAdaptiveCompletions(missingMembership),/Unable to validate current adaptive Set membership/);
});
