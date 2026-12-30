import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const view=readFileSync(new URL('../src/vocabulary/daily-review-view.js',import.meta.url),'utf8');
test('review view distinguishes server-confirmation retry from new answer',()=>{
 assert.match(view,/v\.canRetry/);assert.match(view,/session\.retry/);assert.match(view,/session\.submit\(draft\)/);
 assert.match(view,/v\.busy\|\|v\.canRetry/);
});
test('review view explicitly distinguishes empty queue and completed session',()=>{
 assert.match(view,/v\.phase==='empty'/);assert.match(view,/v\.phase==='complete'/);
 assert.match(view,/not overall vocabulary mastery/);
});
