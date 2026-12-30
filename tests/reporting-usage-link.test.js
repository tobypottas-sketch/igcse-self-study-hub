import test from 'node:test';
import assert from 'node:assert/strict';
import { takeVocabularyUsageLink } from '../src/reporting/usage-link.js';
test('only the fixed vocabulary reporting destination is accepted',()=>{
 const calls=[];const history={replaceState:(...args)=>calls.push(args)};
 for(const search of ['', '?report=other','?report=https://example.invalid','?preview=1'])assert.equal(takeVocabularyUsageLink({search,pathname:'/hub/'},history),false);
 assert.equal(takeVocabularyUsageLink(undefined,history),false);
 assert.deepEqual(calls,[]);
 assert.equal(takeVocabularyUsageLink({search:'?report=vocabulary',pathname:'/hub/'},history),true);
 assert.deepEqual(calls,[[null,'','/hub/']]);
});
