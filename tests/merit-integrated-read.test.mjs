import test from 'node:test';
import assert from 'node:assert/strict';
import {publishMeritCoverage} from '../scripts/publish-merit-coverage.mjs';
import {loadFastMeritSnapshot,refreshFastMeritSnapshot} from '../src/admin/fast-merit-snapshot.js';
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
test('missing read RPC falls back; other errors propagate without fallback',async()=>{
 let calls=0;const fallback=()=>{calls++;return 'legacy'};
 assert.equal(await loadFastMeritSnapshot({rpc:async()=>({error:{code:'PGRST202'}})},{fallback}),'legacy');
 await assert.rejects(loadFastMeritSnapshot({rpc:async()=>({error:{code:'PGRST301',message:'jwt'}})},{fallback}));
 await assert.rejects(loadFastMeritSnapshot({rpc:async()=>({data:{state:'ready',version:'canonical-readiness-v0',coverage:{},inputs:{students:[],missions:[],mastery:[],awards:[],occurrences:[],assignedClassCount:0}}})},{fallback}),/Invalid merit coverage/);
 assert.equal(calls,1);
});
test('homepage notifier uses the scoped fast read with legacy fallback and cache-busted modules',async()=>{
 const fs=await import('node:fs');
 const app=fs.readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
 assert.match(app,/import \{ refreshFastMeritSnapshot \} from '\.\/admin\/fast-merit-snapshot\.js\?v=merit-notification-revision-v1-merit-integrity-v1-numbered-merits-v2-merit-dates-v1'/);
 assert.match(app,/refreshFastMeritSnapshot\(client,\{all:false,fallback:legacyMerits,previous:meritSnapshot,revision:meritRevision,onScopeChange\}\)/);
 assert.match(fs.readFileSync(new URL('../index.html',import.meta.url),'utf8'),/src\/app\.js\?v=battle-invitations-release-v1-homework/);
 assert.match(fs.readFileSync(new URL('../src/vocabulary/merits.js',import.meta.url),'utf8'),/pathway-view-model\.js\?v=merit-fast-v1/);
});

test('conditional refresh retains only a validated in-memory snapshot',async()=>{
 const revision='a'.repeat(64)+'.'+'b'.repeat(64);
 const previous={students:[{studentId:'s'}],pendingMerits:1,assignedClassCount:1};
 const options={previous,revision};
 const client={rpc:async(name,args)=>{
  assert.equal(name,'read_conditional_merit_inputs');
  assert.deepEqual(args,{p_all:false,p_revision:revision});
  return {data:{state:'unchanged',revision}};
 }};
 const response=await refreshFastMeritSnapshot(client,options);
 assert.equal(response.snapshot,previous);
 assert.equal(response.revision,revision);
 const invalid={rpc:async()=>({data:{state:'unchanged',revision:'b'.repeat(64)}})};
 await assert.rejects(refreshFastMeritSnapshot(invalid,options),/Invalid unchanged/);
 await assert.rejects(refreshFastMeritSnapshot({rpc:async()=>({data:{state:'unchanged',revision}})}),/Invalid unchanged/);
});

test('conditional refresh supports legacy deployments and propagates revoked permissions',async()=>{
 const previous={students:[],pendingMerits:0,assignedClassCount:1};
 const ready={state:'ready',version:'canonical-readiness-v1',coverage:{},inputs:{students:[],missions:[],mastery:[],awards:[],occurrences:[],assignedClassCount:1}};
 const names=[];
 const client={rpc:async name=>{
  names.push(name);
  return name==='read_conditional_merit_inputs' ? {error:{code:'PGRST202'}} : {data:ready};
 }};
 assert.deepEqual(await refreshFastMeritSnapshot(client),{snapshot:previous,revision:null});
 assert.deepEqual(names,['read_conditional_merit_inputs','read_fast_merit_inputs']);
 const error={code:'42501'};
 await assert.rejects(refreshFastMeritSnapshot({rpc:async()=>({error})},{
  fallback:()=>assert.fail('authorization errors must not fall back')
 }),failure=>failure===error);
 const revision='a'.repeat(64)+'.'+'b'.repeat(64);
 assert.deepEqual(await refreshFastMeritSnapshot({rpc:async()=>({data:{...ready,revision}})}),{snapshot:previous,revision});
 assert.deepEqual(await refreshFastMeritSnapshot({rpc:async()=>({data:{state:'stale'}})},{
  previous,revision,fallback:()=>previous
 }),{snapshot:previous,revision:null});
});

test('a changed scope is cleared before a replacement read that can fail',async()=>{
 const revision='a'.repeat(64)+'.'+'b'.repeat(64);
 const failure={code:'57014'};
 const calls=[];
 const client={rpc:async(_,args)=>{
  calls.push(args.p_revision);
  return args.p_revision?{data:{state:'scope_changed'}}:{error:failure};
 }};
 await assert.rejects(refreshFastMeritSnapshot(client,{
  previous:{students:[{studentId:'revoked'}]},revision,onScopeChange:()=>calls.push('clear')
 }),error=>error===failure);
 assert.deepEqual(calls,[revision,'clear',null]);
});

test('numbered staff snapshot preserves pending earning metadata',async()=>{
 const entry={number:2,earnedAt:'2026-12-11T01:00:00Z',source:'earned'};
 const data={state:'numbered',numbered:{assignedClassCount:1,students:[{studentId:'s1',displayName:'Fixture',className:'Class',pendingNumbers:[2],pendingEarnings:[entry]}]}};
 const result=await refreshFastMeritSnapshot({rpc:async()=>({data})});
 assert.deepEqual(result.snapshot.students[0].pendingMeritEarnings,[entry]);
 assert.deepEqual(result.snapshot.students[0].pendingMeritNumbers,[2]);
});
