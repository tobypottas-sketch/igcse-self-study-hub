import test from 'node:test';
import assert from 'node:assert/strict';
import {validSandboxRetentionReport,renderSandboxRetentionReport,loadSandboxRetentionReport} from '../src/reporting/vocabulary-retention-report.js';
const fixture=()=>({scope:'administrator-synthetic',startDay:'2026-09-29',endDay:'2026-12-27',allocated:5,attempts:3,correct:1,failures:2,open:1,missed:1,knownIntervals:2,unknownIntervals:1,
 intervals:Array.from({length:7},(_,bucket)=>({bucket,attempts:bucket===1?2:0,correct:bucket===1?1:0,failures:bucket===1?1:0,min_seconds:bucket===1?86400:null,max_seconds:bucket===1?172800:null})),
 reinforcement:[{term:'<img onerror=x>',occurrence_id:'sandbox-1',content_id:'a',content_version:1,attempts:2,failures:2,delayed_failures:1}]});
test('report reconciles opportunities, missed, first recall and known interval evidence',()=>{
 const data=fixture();assert.equal(validSandboxRetentionReport(data),true);
 const root={innerHTML:'',querySelector:()=>null};renderSandboxRetentionReport(root,data);
 assert.match(root.innerHTML,/60%/);assert.match(root.innerHTML,/Missing evidence, not failed recall/);assert.match(root.innerHTML,/1 unknown intervals/);
 for(const label of ['Under 1 day','1–2 days','3–6 days','7–13 days','14–27 days','28–55 days','56+ days'])assert.ok(root.innerHTML.includes(label));
 assert.doesNotMatch(root.innerHTML,/<img onerror/);assert.match(root.innerHTML,/&lt;img/);
 assert.match(root.innerHTML,/No automatic homework/);
});
test('malformed or genuine-scoped reports fail closed, no inferred zeros',()=>{
 for(const patch of [{scope:'genuine'},{attempts:4},{missed:0},{knownIntervals:3},{intervals:[]},{reinforcement:[]},{intervals:fixture().intervals.map(r=>({...r,correct:3}))}]){
  const data={...fixture(),...patch};assert.equal(validSandboxRetentionReport(data),false);
  const root={innerHTML:'',querySelector:()=>null};renderSandboxRetentionReport(root,data);assert.match(root.innerHTML,/role="alert"/);assert.doesNotMatch(root.innerHTML,/Review opportunities/);
 }
});
test('loader requests only existing signed-in sandbox actor scope',async()=>{
 const data=fixture();assert.equal(await loadSandboxRetentionReport({rpc:async(...args)=>{assert.deepEqual(args,['retention_sandbox_report']);return {data};}}),data);
 await assert.rejects(()=>loadSandboxRetentionReport({rpc:async()=>({data:{scope:'genuine'}})}),/unavailable/);
});

import {retentionPriorityEvidence} from '../src/reporting/vocabulary-retention-report.js';
test('exact independent follow-up identity supports individual and class review without assignments',()=>{
 const one={student_id:'a',occurrence_id:'o1',vocabulary_id:'v1',sense_id:'sense',term:'retain',content_id:'hash',content_version:1,reviewed_at:'2026-12-27T00:00:00Z',bucket:2,gap_seconds:259200};
 const r=retentionPriorityEvidence({followUp:[one,one,{...one,student_id:'b'},{...one,occurrence_id:'o2'},{...one,student_id:'z',bucket:null}]});
 assert.equal(r.individuals.length,2);assert.equal(r.classTargets.length,2);assert.deepEqual(r.classTargets[0].studentIds,['a','b']);assert.equal(r.classTargets[0].occurrenceId,'o1');
 assert.deepEqual(retentionPriorityEvidence({}),{individuals:[],classTargets:[]});
});
