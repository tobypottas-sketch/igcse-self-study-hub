import test from 'node:test';
import assert from 'node:assert/strict';
import {createSandboxDailyReview} from '../src/admin/sandbox-daily-review.js';
test('preview exposes no answer before submission and requires nonblank first response',()=>{
 const s=createSandboxDailyReview();assert.equal(s.view().total,10);assert.equal(s.view().feedback,null);
 assert.equal(s.submit(' '),false);assert.equal(s.next(),false);
 assert.equal(s.submit('Congestion.'),true);assert.equal(s.view().correct,1);
 assert.equal(s.submit('other'),false);assert.equal(s.view().completed,1);
});
test('preview completes all ten questions and reports first response weaknesses',()=>{
 const s=createSandboxDailyReview();for(let i=0;i<10;i++){assert.equal(s.submit('wrong'),true);assert.equal(s.next(),true);}
 assert.equal(s.view().done,true);assert.equal(s.view().correct,0);assert.equal(s.view().reinforcement.length,10);
 assert.equal(s.submit('anything'),false);
});
test('new sessions do not retain previous learning records',()=>{
 const s=createSandboxDailyReview();s.submit('wrong');assert.equal(createSandboxDailyReview().view().completed,0);
});
