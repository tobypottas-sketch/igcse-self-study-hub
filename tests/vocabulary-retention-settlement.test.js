import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRetention} from '../supabase/functions/_shared/vocabulary-retention-policy.js';
import {buildReviewAssignment,settleAssignedReview} from '../supabase/functions/_shared/vocabulary-retention-settlement.js';
const start='2026-12-13T00:00:00Z',now='2026-12-14T00:00:00Z';
const evidence={active:true,occurrenceId:'word-a',correct:true,firstAttempt:true,supportLevel:'none',retryUsed:false,recovery:false,productive:true,contentId:'content-a',contentVersion:1,responseFingerprint:'digest-a'};
function fixture(){
 const state=initialRetention(evidence,start);
 const assignment=buildReviewAssignment({reviewId:'review-a',studentId:'student-a',state,contentId:'content-a',contentVersion:1,issuedAt:now});
 return {assignment,state,evidence,actorId:'student-a',attemptId:'attempt-a',now};
}
test('assignment cannot issue before due',()=>{
 const {state}=fixture();
 assert.throws(()=>buildReviewAssignment({reviewId:'r',studentId:'s',state,contentId:'c',contentVersion:1,issuedAt:start}));
});
test('settlement binds evidence and returns immutable receipt data',()=>{
 const r=settleAssignedReview(fixture());
 assert.equal(r.duplicate,false);assert.equal(r.state.stage,1);
 assert.equal(r.receipt.reviewId,'review-a');assert.equal(r.receipt.gapMs,86400000);
});
test('identical replay returns receipt without another state change',()=>{
 const f=fixture(),r=settleAssignedReview(f);
 const replay=settleAssignedReview({...f,state:r.state,receipt:r.receipt});
 assert.equal(replay.duplicate,true);assert.deepEqual(replay.receipt,r.receipt);assert.equal(replay.state,undefined);
});
test('conflicting attempt or fingerprint rejected',()=>{
 const f=fixture(),r=settleAssignedReview(f);
 assert.throws(()=>settleAssignedReview({...f,receipt:r.receipt,attemptId:'other'}),/ALREADY_SETTLED/);
 assert.throws(()=>settleAssignedReview({...f,receipt:r.receipt,evidence:{...evidence,responseFingerprint:'other'}}),/ALREADY_SETTLED/);
});
test('wrong actor, target or content version rejected',()=>{
 const f=fixture();
 for(const patch of [{actorId:'other'},{evidence:{...evidence,occurrenceId:'other'}},{evidence:{...evidence,contentVersion:2}}])
 assert.throws(()=>settleAssignedReview({...f,...patch}),/BINDING_INVALID/);
});
test('stale schedule and non-first response rejected',()=>{
 const f=fixture(),r=settleAssignedReview(f);
 assert.throws(()=>settleAssignedReview({...f,state:r.state}),/STALE/);
 assert.throws(()=>settleAssignedReview({...f,evidence:{...evidence,retryUsed:true}}),/FIRST_RESPONSE_REQUIRED/);
});
