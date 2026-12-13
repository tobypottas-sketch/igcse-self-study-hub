import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRetention,settleRetention,selectDueReviews} from '../supabase/functions/_shared/vocabulary-retention-policy.js';
const t0='2026-12-13T00:00:00Z', t1='2026-12-14T00:00:00Z';
const e={active:true,occurrenceId:'word-a',correct:true,firstAttempt:true,supportLevel:'none',retryUsed:false,recovery:false,productive:true};
const s=()=>initialRetention(e,t0);
test('seed only from actual independent correct evidence',()=>{
 assert.equal(s().dueAt,'2026-12-14T00:00:00.000Z');
 for(const patch of [{correct:false},{retryUsed:true},{supportLevel:'light'},{active:false},{recovery:true},{firstAttempt:false}]) assert.equal(initialRetention({...e,...patch},t0),null);
});
test('due independent productive review advances',()=>{
 const r=settleRetention(s(),{...e,scheduledReview:true},t1);
 assert.equal(r.state.stage,1);assert.equal(r.state.dueAt,'2026-12-16T00:00:00.000Z');assert.equal(r.evidence.gapMs,86400000);
});
test('recognition and supported review do not advance',()=>{
 for(const patch of [{productive:false},{supportLevel:'light'}]){
 const r=settleRetention(s(),{...e,...patch,scheduledReview:true},t1);
 assert.equal(r.outcome,'reinforcement');assert.equal(r.state.stage,0);
 }
});
test('failure resets advanced stage',()=>{
 const advanced=settleRetention(s(),{...e,scheduledReview:true},t1).state;
 const r=settleRetention(advanced,{...e,correct:false,scheduledReview:true},advanced.dueAt);
 assert.equal(r.state.stage,0);assert.equal(r.outcome,'review_failure');
});
test('early practice, ordinary practice and retries never postpone due date',()=>{
 for(const [patch,at] of [[{scheduledReview:true},'2026-12-13T12:00:00Z'],[{scheduledReview:false},t1],[{scheduledReview:true,retryUsed:true},t1],[{scheduledReview:true,recovery:true},t1]]){
 const r=settleRetention(s(),{...e,...patch},at);assert.equal(r.state.dueAt,s().dueAt);assert.equal(r.outcome,'exposure_only');
 }
});
test('out of order and mismatched target rejected',()=>{
 assert.throws(()=>settleRetention(s(),e,'2026-12-12T00:00:00Z'));
 assert.throws(()=>settleRetention(s(),{...e,occurrenceId:'other'},t1));
});
test('oldest due first, deduplicated, inactive and future excluded, cap enforced',()=>{
 const records=Array.from({length:15},(_,i)=>({...s(),active:true,occurrenceId:'word-'+String(i).padStart(2,'0')}));
 records.push({...records[0]},{...s(),active:false,occurrenceId:'inactive'},{...s(),active:true,occurrenceId:'future',dueAt:'2026-12-15T00:00:00Z'});
 const selected=selectDueReviews(records,t1);
 assert.equal(selected.length,10);assert.equal(selected[0].occurrenceId,'word-00');assert.equal(new Set(selected.map(x=>x.occurrenceId)).size,10);
 assert.throws(()=>selectDueReviews(records,t1,11));
});
