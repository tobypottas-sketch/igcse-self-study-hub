import test from 'node:test';
import assert from 'node:assert/strict';
import {createDailyReviewSession} from '../src/vocabulary/daily-review-session.js';
const reviewId='00000000-0000-4000-8000-000000000001',attemptId='00000000-0000-4000-8000-000000000002';
const queue={questions:[{reviewId,prompt:'Able to continue without exhausting resources.',questionType:'type_word_from_definition'}]};
test('session consumes server result and completes once',async()=>{
 const s=createDailyReviewSession({newId:()=>attemptId,invoke:async b=>b.action==='queue'?queue:{reviewId,correct:false,outcome:'review_failure',correctWord:'sustainable'}});
 assert.equal(await s.load(),true);assert.equal(s.view().phase,'question');
 assert.equal(await s.submit('sustainable'),true);assert.equal(s.view().correct,0);
 assert.equal(await s.submit('again'),false);assert.equal(s.next(),true);assert.equal(s.view().phase,'complete');
});
test('lost response retains exact request and never accepts a replacement answer',async()=>{
 const seen=[];const s=createDailyReviewSession({newId:()=>attemptId,invoke:async b=>{
 if(b.action==='queue')return queue;seen.push(b);if(seen.length===1)throw Error('timeout');
 return {reviewId,correct:true,outcome:'independent_success',correctWord:'sustainable'};
 }});
 await s.load();assert.equal(await s.submit('sustainable'),false);assert.equal(s.view().canRetry,true);
 assert.equal(await s.submit('changed'),false);assert.equal(await s.retry(),true);
 assert.deepEqual(seen[0],seen[1]);assert.equal(s.view().completed,1);
});
test('invalid or answer-bearing queue rejected without fallback',async()=>{
 const s=createDailyReviewSession({invoke:async()=>({questions:[{...queue.questions[0],answer:'secret'}]})});
 assert.equal(await s.load(),false);assert.equal(s.view().total,0);assert.equal(s.view().phase,'idle');
});
test('empty queue is distinct from transport failure',async()=>{
 const s=createDailyReviewSession({invoke:async()=>({questions:[]})});
 assert.equal(await s.load(),true);assert.equal(s.view().phase,'empty');
});
test('wrong review receipt cannot advance session',async()=>{
 const s=createDailyReviewSession({newId:()=>attemptId,invoke:async b=>b.action==='queue'?queue:{reviewId:attemptId,correct:true,outcome:'independent_success',correctWord:'sustainable'}});
 await s.load();assert.equal(await s.submit('word'),false);assert.equal(s.view().completed,0);
});

test('refresh resumes exact unconfirmed response even if server queue no longer contains it',async()=>{
 let snapshot, requests=[];
 const journal={read:()=>snapshot,write:x=>snapshot=JSON.parse(JSON.stringify(x))};
 const invoke=async b=>{
  if(b.action==='queue')return queue;
  requests.push(b);
  if(requests.length===1)throw Error('lost response');
  return {reviewId,correct:true,outcome:'independent_success',correctWord:'sustainable'};
 };
 let s=createDailyReviewSession({invoke,journal,newId:()=>attemptId});
 await s.load();await s.submit('sustainable');
 s=createDailyReviewSession({invoke,journal,newId:()=>attemptId});
 assert.equal(s.view().canRetry,true);assert.equal(await s.retry(),true);
 assert.deepEqual(requests[0],requests[1]);
 s=createDailyReviewSession({invoke,journal});
 assert.equal(s.view().phase,'feedback');assert.equal(s.next(),true);assert.equal(s.view().correct,1);
});
test('answer-bearing or malformed saved queue is ignored',()=>{
 const s=createDailyReviewSession({invoke:async()=>queue,journal:{read:()=>({questions:[{...queue.questions[0],answer:'spoof'}],index:0,results:[],phase:'question'})}});
 assert.equal(s.view().phase,'idle');
});
