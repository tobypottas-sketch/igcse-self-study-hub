import test from 'node:test';
import assert from 'node:assert/strict';
import {markAssessment,publicAssessment,validateAssessment} from '../supabase/functions/_shared/supervised-assessment-marking.js';
const items=[{id:'a',type:'spelling',prompt:'Word 1',accepted:['honour']},{id:'b',type:'context',prompt:'Complete the sentence',accepted:['travelled','traveled']}];
test('exact spelling, case and outer whitespace only',()=>{
 assert.equal(markAssessment(items,[{id:'a',answer:' HONOUR '}]).score,1);
 for(const answer of ['honor','honur','honour!','hon our']) assert.equal(markAssessment(items,[{id:'a',answer}]).score,0);
});
test('explicit variants and blanks',()=>{
 assert.equal(markAssessment(items,[{id:'b',answer:'traveled'}]).score,1);
 assert.deepEqual(markAssessment(items,[]),{score:0,total:2,results:[{id:'a',type:'spelling',answered:false,correct:false},{id:'b',type:'context',answered:false,correct:false}]});
});
test('public projection excludes private keys',()=>{
 assert.deepEqual(publicAssessment(items),items.map(({id,type,prompt})=>({id,type,prompt})));
});
test('reject forged, duplicate and malformed responses',()=>{
 for(const responses of [[{id:'x',answer:'honour'}],[{id:'a',answer:'honour'},{id:'a',answer:'honour'}],[{id:'a',answer:123}],[{id:'a',answer:'x'.repeat(501)}]]) assert.throws(()=>markAssessment(items,responses));
});
test('reject invalid marking schemes',()=>{
 for(const bad of [[],[items[0],items[0]],[{...items[0],accepted:[]}],[{...items[0],accepted:[' ']}],[{...items[0],type:'unknown'}]]) assert.throws(()=>validateAssessment(bad));
});

test('dictation projection cannot accidentally expose teacher word or example',()=>{
 const privateItem={id:'opaque-id',type:'spelling',prompt:'honour',accepted:['honour'],example:'Show honour.'};
 assert.deepEqual(publicAssessment([privateItem]),[{id:'opaque-id',type:'spelling',prompt:'Word 1'}]);
});
