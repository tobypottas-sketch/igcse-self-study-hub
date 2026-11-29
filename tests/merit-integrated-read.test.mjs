import test from 'node:test';
import assert from 'node:assert/strict';
import {publishMeritCoverage} from '../scripts/publish-merit-coverage.mjs';
import {loadFastMeritSnapshot} from '../src/admin/fast-merit-snapshot.js';
const revision='11111111-1111-4111-8111-111111111111';
test('publisher retries obsolete revision and accepts only trusted acknowledgement',async()=>{
 let calls=0;
 const result=await publishMeritCoverage(async(name,args)=>{
  if(name==='export_merit_catalogue')return {revision,catalogue:{occurrences:[],items:[],contexts:[],activities:[]}};
  assert.equal(args.p_revision,revision);assert.equal(args.p_version,'canonical-readiness-v1');return ++calls===2;
 });
 assert.equal(calls,2);assert.equal(result.units,0);
});
test('stale read falls back; authorization errors never fall back',async()=>{
 let calls=0;const fallback=()=>{calls++;return 'legacy'};
 assert.equal(await loadFastMeritSnapshot({rpc:async()=>({data:{state:'stale'}})},{fallback}),'legacy');
 await assert.rejects(loadFastMeritSnapshot({rpc:async()=>({error:new Error('42501')})},{fallback}),/42501/);
 assert.equal(calls,1);
});
test('ready read preserves mission count, award high-water and assigned scope',async()=>{
 const input={students:[{id:'a',display_name:'A',class_name:'C'}],occurrences:[],mastery:[],awards:[],assignedClassCount:1,missions:['recognise','match','apply'].map(pathway_stage=>({student_id:'a',unit_number:1,pathway_id:'meaning',pathway_stage,mission_kind:'pathway',outcome:'pass',completed_at:'2026-11-29T00:00:00Z'}))};
 const client={rpc:async(name,args)=>{assert.equal(name,'read_fast_merit_inputs');assert.equal(args.p_all,false);return {data:{state:'ready',version:'canonical-readiness-v1',coverage:{},inputs:input}}}};
 assert.equal((await loadFastMeritSnapshot(client)).pendingMerits,1);
 input.awards=[{student_id:'a',merit_number:1}];
 assert.equal((await loadFastMeritSnapshot(client)).pendingMerits,0);
});
