import test from 'node:test';
import assert from 'node:assert/strict';
import { createAttemptJournal, createAttemptPersistence } from '../src/vocabulary/attempt-persistence.js';

function storage() {
  const map=new Map();
  return {get length(){return map.size;},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
const answer = (attemptId,rawAnswer='launch') => ({payload:{attemptId,rawAnswer},localCorrect:true,context:{occurrenceId:'u4-launch'}});
const wait=async()=>{};
test('lost response survives reload, replays same id, and never credits another account',async()=>{
  const disk=storage(), committed=new Map(), ids=[];
  const journal=createAttemptJournal('student-a',()=>disk);
  const submit=async payload=>{ids.push(payload.attemptId);committed.set(payload.attemptId,payload);throw Error('offline after commit');};
  const first=createAttemptPersistence({journal,submit,wait,autoRetries:0});
  await first.enqueue(answer('a1'));
  assert.equal(first.blocked,true);
  assert.equal(journal.read().length,1);
  const other=createAttemptPersistence({journal:createAttemptJournal('student-b',()=>disk),submit:async()=>{throw Error('wrong account replay');}});
  assert.equal(other.pending,0);
  const restored=createAttemptPersistence({journal,submit:async payload=>{ids.push(payload.attemptId);assert.ok(committed.has(payload.attemptId));return {ok:true,duplicate:true,correct:true};}});
  assert.equal(restored.pending,1);
  assert.equal(await restored.retry(),true);
  assert.deepEqual(ids,['a1','a1']);
  assert.equal(committed.size,1);
  assert.equal(journal.read().length,0);
});
test('write-ahead journal is populated before submission and retains independent tab records',async()=>{
  const disk=storage(), journal=createAttemptJournal('student-a',()=>disk);
  const first=createAttemptPersistence({journal,autoRetries:0,submit:async p=>{assert.ok(journal.read().some(e=>e.attemptId===p.attemptId));throw Error('offline');}});
  const second=createAttemptPersistence({journal,autoRetries:0,submit:async()=>{throw Error('offline');}});
  await first.enqueue(answer('a1'));await second.enqueue(answer('a2'));
  assert.deepEqual(journal.read().map(e=>e.attemptId).sort(),['a1','a2']);
  assert.equal(first.reset({force:true}),false);
});
test('storage failure cannot enqueue or submit an unchecked answer',()=>{
  const disk=storage();disk.setItem=()=>{throw Error('quota');};
  let calls=0;
  const q=createAttemptPersistence({journal:createAttemptJournal('student-a',()=>disk),submit:async()=>{calls++;}});
  assert.throws(()=>q.enqueue(answer('a1')),/quota/);
  assert.equal(q.pending,0);assert.equal(calls,0);
});
test('failed local acknowledgement keeps stable id for idempotent reconciliation',async()=>{
  const disk=storage(), journal=createAttemptJournal('student-a',()=>disk), calls=[];
  let fail=true;
  const q=createAttemptPersistence({journal,submit:async p=>{calls.push(p.attemptId);return {correct:true};},apply(){if(fail)throw Error('cache failed');}});
  await q.enqueue(answer('a1'));assert.equal(q.blocked,true);assert.equal(journal.read().length,1);
  fail=false;assert.equal(await q.retry(),true);assert.deepEqual(calls,['a1','a1']);assert.equal(journal.read().length,0);
});
test('corrupt journal blocks submission without deleting evidence',async()=>{
  const disk=storage();disk.setItem('vocab.attempt.v1.student-a.bad','{bad');
  let sent=0;const q=createAttemptPersistence({journal:createAttemptJournal('student-a',()=>disk),submit:async()=>{sent++;}});
  assert.equal(q.blocked,true);assert.equal(await q.retry(),false);assert.equal(sent,0);assert.equal(disk.length,1);
});

test('mission cache is not abandoned on an unconfirmed settlement',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../src/vocabulary/app.js',import.meta.url),'utf8');
 assert.match(app,/if \(!settled\) throw new Error\('Mission answers are saved/);
 assert.match(app,/loadMission\(state.userKey, settlementSlot\)\?\.missionId === missionId/);
});

test('settlement intentions survive question cache expiry and remain account isolated',async()=>{
 const {createMissionSettlementJournal}=await import('../src/vocabulary/mission-cache.js');
 const disk=storage(),a=createMissionSettlementJournal('student-a',disk),b=createMissionSettlementJournal('student-b',disk);
 a.write('mission-a',{unitNumber:4,kind:'pathway'});b.write('mission-b',{unitNumber:4,kind:'pathway'});
 assert.deepEqual(createMissionSettlementJournal('student-a',disk).read().map(x=>x.missionId),['mission-a']);
 assert.deepEqual(b.read().map(x=>x.missionId),['mission-b']);a.remove('mission-a');assert.equal(b.read().length,1);
});
