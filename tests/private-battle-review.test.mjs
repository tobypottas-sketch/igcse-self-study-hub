import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareReview} from '../scripts/prepare-private-battle-review.mjs';
const q=(id,extra={})=>({id,unit:1,kind:'meaning',prompt:'What does “retain” mean?',options:['keep in memory','change over time','lose by chance','find by accident'],correct:0,reviewRequired:true,...extra});
test('matches exposed stems despite punctuation, IDs and option order',()=>{
 const retired=q('old',{prompt:'What does retain mean?',options:['change over time','keep in memory','find by accident','lose by chance'],correct:1});
 const r=prepareReview([q('new')],[retired],[]);
 assert.equal(r.packet.length,0);assert.equal(r.summary.reasons['retired-or-demo-stem'],1);
});
test('rejects duplicates and answer leakage and malformed blanks',()=>{
 const r=prepareReview([q('1'),q('2'),q('3',{kind:'term',prompt:'Which word means retain?',options:['retain','forget','revise','record']}),q('4',{kind:'gap',prompt:'No blank here'})]);
 assert.equal(r.packet.length,1);assert.equal(r.packet[0].reviewStatus,'pending');assert.equal(r.packet[0].reviewDigest.length,64);
 assert.equal(r.summary.reasons.duplicate,1);assert.equal(r.summary.reasons['invalid-blank'],1);assert.equal(r.summary.reasons['answer-leakage-or-distractor-in-prompt'],1);
});
test('rejects incomplete families and preserves pending status for clean complete families',()=>{
 const rows=Array.from({length:4},(_,i)=>q('f'+i,{familyId:'f',prompt:'Meaning of term '+i+'?',correct:i}));
 assert.equal(prepareReview(rows.slice(0,3)).packet.length,0);
 const r=prepareReview(rows);
 assert.equal(r.packet.length,4);assert.equal(r.summary.semanticApproval,false);
 assert.equal(prepareReview(rows,[],[rows[0]]).packet.length,0);
});
