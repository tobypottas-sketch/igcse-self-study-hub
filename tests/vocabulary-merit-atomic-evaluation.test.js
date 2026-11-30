import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateAtomicMeritInputs,isAtomicMeritAwardEligible} from '../src/vocabulary/merit-atomic-evaluation.js';

const proof='a'.repeat(64);
const empty={proof,students:[{id:'synthetic_student'}],missions:[],mastery:[],awards:[],
  adaptiveCompletions:[],setMembers:[],catalogue:{occurrences:[],items:[],contexts:[],activities:[]}};
test('atomic merit evaluation fails closed without a server-generated proof',()=>{
 for(const value of [null,undefined,'',proof.slice(1),'z'.repeat(64)]){
  assert.throws(()=>evaluateAtomicMeritInputs({...empty,proof:value},'synthetic_student'),/Authoritative merit proof required/);
 }
});
test('atomic merit evaluation rejects missing catalogue and evidence inputs',()=>{
 for(const key of ['occurrences','items','contexts','activities']){
  assert.throws(()=>evaluateAtomicMeritInputs({...empty,catalogue:{...empty.catalogue,[key]:null}},'synthetic_student'),/Incomplete live merit catalogue/);
 }
 for(const key of ['students','missions','mastery','awards','adaptiveCompletions','setMembers']){
  assert.throws(()=>evaluateAtomicMeritInputs({...empty,[key]:null},'synthetic_student'),/Incomplete authoritative merit evidence/);
 }
});
test('atomic merit evaluation rejects another student identity',()=>{
 assert.throws(()=>evaluateAtomicMeritInputs(empty,'different_student'),/Student scope mismatch/);
});
test('atomic merit award gate requires exact pending positive merit number',()=>{
 const reviewed={student:{pendingNumbers:[2,3]}};
 assert.equal(isAtomicMeritAwardEligible(reviewed,2),true);
 for(const number of [0,1,4,2.5,1001,'2',null]){
  assert.equal(isAtomicMeritAwardEligible(reviewed,number),false);
 }
 assert.equal(isAtomicMeritAwardEligible({},2),false);
});

test('a batch evaluates each learner against one shared catalogue coverage', async () => {
  const {atomicMeritCoverage, evaluateAtomicMeritInputs:evaluate} = await import('../src/vocabulary/merit-atomic-evaluation.js');
  const student='00000000-0000-0000-0000-0000000000aa';
  const data={proof:'b'.repeat(64),students:[{id:student,display_name:'Synthetic learner'}],
    missions:[],mastery:[],awards:[],adaptiveCompletions:[],setMembers:[],
    catalogue:{occurrences:[],items:[],contexts:[],activities:[]}};
  const shared=atomicMeritCoverage(data.catalogue);
  assert.deepEqual(evaluate(data,student,shared),evaluate(data,student));
});
