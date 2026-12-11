import assert from 'node:assert/strict';
import test from 'node:test';
import { startHomeworkRevisionMission } from '../src/vocabulary/data.js';

const id='00000000-0000-4000-8000-000000000001';
const ids=Array.from({length:10},(_,i)=>`u4_word_${i}`);
const issued={mission_id:id,mission_seed:'server-issued-mission-seed',started_at:'2026-12-11T09:00:00Z',target_ids:ids,resumed:false};
test('server-issued homework revision contains exactly ten authorised targets',async()=>{
  const calls=[];
  const client={rpc:async(name,args)=>{calls.push({name,args});return {data:issued,error:null};}};
  const result=await startHomeworkRevisionMission(client,id);
  assert.deepEqual(result.targetIds,ids);
  assert.equal(result.pathwayStage,'mastery');
  assert.equal(result.setNumber,null);
  assert.deepEqual(calls,[{name:'homework_start_revision',args:{p_assignment:id,p_new:false}}]);
});
test('continuing homework requests a new revision only when explicitly required',async()=>{
  let args;
  const client={rpc:async(name,payload)=>{args=payload;return {data:{...issued,resumed:true}};}};
  const result=await startHomeworkRevisionMission(client,id,true);
  assert.equal(args.p_new,true);
  assert.equal(result.resumed,true);
});
test('client rejects missing, duplicate and incorrectly sized server-issued targets',async()=>{
  for(const target_ids of [undefined,ids.slice(1),[...ids.slice(0,9),ids[0]]]){
    const client={rpc:async()=>({data:{...issued,target_ids}})};
    await assert.rejects(()=>startHomeworkRevisionMission(client,id),/Unable to start assigned revision/);
  }
});
test('client never falls back to locally generated mission identifiers',async()=>{
  await assert.rejects(()=>startHomeworkRevisionMission({rpc:async()=>({error:{message:'service unavailable'}})},id),/service unavailable/);
  await assert.rejects(()=>startHomeworkRevisionMission({rpc:async()=>({data:null,error:null})},id),/Unable to start assigned revision/);
  await assert.rejects(()=>startHomeworkRevisionMission({rpc:async()=>({data:{...issued,mission_seed:null}})},id),/Unable to start assigned revision/);
});
