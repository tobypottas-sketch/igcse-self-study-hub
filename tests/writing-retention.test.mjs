import test from 'node:test';import assert from 'node:assert/strict';
import {createWritingVersionController} from '../src/writing/retention.js';
test('default disabled sends no RPC',async()=>{let calls=0;const c=createWritingVersionController({rpc(){calls++}});await assert.rejects(c.submit({appKey:'review_writing',task:'Task',response:'Text'}));assert.equal(calls,0)});
test('server gate disabled fails closed',async()=>{const calls=[];const c=createWritingVersionController({rpc:async(name)=>{calls.push(name);return {data:false}}},{enabled:true});await assert.rejects(c.submit({appKey:'review_writing',task:'Task',response:'Text'}));assert.deepEqual(calls,['writing_retention_status'])});
test('retry reuses request; revision preserves parent; stale receipt not attached',async()=>{
 const calls=[];let retry=true,seq=0;const c=createWritingVersionController({rpc:async(name,p)=>{if(name==='writing_retention_status')return {data:true};calls.push(p);if(retry){retry=false;return {error:true}}return {data:'version-'+calls.length}}},{enabled:true,uuid:()=>String(++seq)});
 const draft={appKey:'email_writing',task:'Task',response:'Text\n\nParagraph'};
 c.remember({...draft,receipt:{body:'signed',mac:'signature'}});
 await assert.rejects(c.submit(draft));await c.submit(draft);assert.equal(calls[0].p_request_id,calls[1].p_request_id);assert.equal(calls[1].p_receipt,'signed');
 await c.submit({...draft,response:'Revised'});assert.equal(calls[2].p_parent,'version-2');assert.equal(calls[2].p_receipt,null);assert.notEqual(calls[2].p_request_id,calls[1].p_request_id);
});

test('a reopened app can link a specific earlier version without duplicating it',async()=>{const calls=[];const c=createWritingVersionController({rpc:async(name,p)=>{if(name==='writing_retention_status')return {data:true};calls.push(p);return {data:'new-version'};}},{enabled:true,uuid:()=> 'next'});const draft={appKey:'review_writing',task:'Exact task',response:'Original'};c.selectParent({id:'old-version',...draft});assert.equal(await c.submit(draft),'old-version');assert.equal(calls.length,0);assert.equal(await c.submit({...draft,response:'Improved'}),'new-version');assert.equal(calls[0].p_parent,'old-version');await c.submit({appKey:'review_writing',task:'Different task',response:'Different'});assert.equal(calls[1].p_parent,null);});
