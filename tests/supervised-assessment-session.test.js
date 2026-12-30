import test from 'node:test';
import assert from 'node:assert/strict';
import {createAssessmentSession,createAssessmentJournal} from '../src/assessment/session.js';
const now=Date.parse('2026-12-14T00:00:00Z');
function fixture(){
 const storage=new Map();const adapter={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
 const journal=createAssessmentJournal(adapter,'s1','a1');let offline=false,submitted=false,answers=[],requests=[];
 const invoke=async b=>{
  requests.push(b);
  if(offline)throw Error('offline');
  if(['status','start'].includes(b.action))return {id:'a1',state:'live',serverTime:new Date(now).toISOString(),deadlineAt:new Date(now+300000).toISOString(),questions:[{id:'q1',type:'spelling',prompt:'Word 1'}],answers,submitted};
  if(b.action==='save'){answers=[{id:b.itemId,answer:b.answer,revision:b.revision}];return {saved:true,revision:b.revision};}
  if(b.action==='submit'){submitted=true;return {submitted:true};}
 };
 const make=()=>createAssessmentSession({sessionId:'a1',invoke,journal,clock:()=>now,makeId:()=>'stable-request'});
 return {make,requests,offline:v=>offline=v};
}
test('offline answer recovery survives refresh and flushes exact revision',async()=>{
 const f=fixture();let s=f.make();await s.refresh(true);s.edit('q1','honour');f.offline(true);assert.equal(await s.flush(),false);
 s=f.make();f.offline(false);await s.refresh();assert.equal(s.view().answers.q1,'honour');assert.equal(await s.flush(),true);assert.equal(s.view().unsynced,0);
});
test('submission flushes first and never replaces confirmed submission',async()=>{
 const f=fixture();const s=f.make();await s.refresh(true);s.edit('q1','honour');
 assert.equal(await s.submit(),true);assert.equal(await s.submit(),true);assert.equal(s.edit('q1','changed'),false);
 assert.deepEqual(f.requests.map(r=>r.action),['start','save','submit']);
});
test('failed submission retains same request id for retry',async()=>{
 const f=fixture();const s=f.make();await s.refresh(true);s.edit('q1','honour');f.offline(true);assert.equal(await s.submit(),false);
 f.offline(false);assert.equal(await s.submit(),true);assert.equal(f.requests.at(-1).requestId,'stable-request');
});
