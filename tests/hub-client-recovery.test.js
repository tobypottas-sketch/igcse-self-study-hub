import test from 'node:test';
import assert from 'node:assert/strict';
import {createFactoryLoader} from '../src/supabase.js';
const factory=()=>({}); const wait=async()=>{};
test('shared factory promise retries failed import at a distinct URL once',async()=>{
 let loads=0;const retries=[];
 const get=createFactoryLoader({load:async()=>{loads++;throw Error('interrupted download');},reload:async n=>{retries.push(n);return {createClient:factory};},wait});
 assert.deepEqual(await Promise.all([get(),get()]),[factory,factory]);assert.equal(loads,1);assert.deepEqual(retries,[1]);assert.equal(await get(),factory);
});
test('persistent failure is bounded and a later explicit retry uses a fresh URL',async()=>{
 let healthy=false;const retries=[];
 const get=createFactoryLoader({load:async()=>{throw Error('unavailable');},reload:async n=>{retries.push(n);if(!healthy)throw Error('offline');return {createClient:factory};},wait});
 await assert.rejects(get(),{code:'HUB-START-01-DEPENDENCY'});healthy=true;assert.equal(await get(),factory);assert.deepEqual(retries,[1,2]);
});
test('an incompatible module is classified separately from failed download',async()=>{
 const get=createFactoryLoader({load:async()=>({}),reload:async()=>{throw Error('unexpected retry');},wait});
 await assert.rejects(get(),{code:'HUB-START-01-EXPORT'});
});
