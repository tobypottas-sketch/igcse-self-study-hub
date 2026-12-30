import test from 'node:test';
import assert from 'node:assert/strict';
import {generateSupervisedAssessment as generate} from '../supabase/functions/_shared/supervised-assessment-generation.js';
import {publicAssessment} from '../supabase/functions/_shared/supervised-assessment-marking.js';
const bank=Array.from({length:30},(_,i)=>({occurrenceKey:'sense-'+i,catalogueVersion:'v1',active:true,moderated:true,
 age:i<15?'recent':i<24?'previous':'older',questions:{
 spelling:{teacherWord:'term'+i,accepted:['term'+i]},
 meaning:{prompt:'Define the target concept '+i,accepted:['definition'+i],reviewedUnambiguous:true},
 context:{prompt:'Fill the gap '+i,accepted:['term'+i],reviewedUnambiguous:true}
 }}));
function form(options={}){let id=0;return generate({bank,idFactory:()=>String(++id),random:()=>0.5,...options});}
test('default exact 10/5/5 and 50/30/20 with distinct active senses',()=>{
 const items=form();
 assert.equal(items.length,20);
 assert.equal(new Set(items.map(i=>i.occurrenceKey)).size,20);
 for(const [type,n] of Object.entries({spelling:10,meaning:5,context:5}))assert.equal(items.filter(i=>i.type===type).length,n);
 for(const [age,n] of Object.entries({recent:10,previous:6,older:4}))assert.equal(items.filter(i=>bank.find(c=>c.occurrenceKey===i.occurrenceKey).age===age).length,n);
});
test('fixed benchmark overrides cumulative percentages, spelling-only works',()=>{
 const items=form({counts:{spelling:3,meaning:0,context:0},benchmark:['sense-0','sense-1','sense-2']});
 assert.deepEqual(items.map(i=>i.occurrenceKey),['sense-0','sense-1','sense-2']);
 assert.ok(publicAssessment(items).every(i=>/^Word \d+$/.test(i.prompt)&&!('teacherWord' in i)&&!('accepted' in i)));
});
test('reject insufficient, inactive and unmoderated content without changing blueprint',()=>{
 assert.throws(()=>form({bank:bank.slice(0,1)}));
 assert.throws(()=>form({bank:bank.map(c=>({...c,moderated:false}))}));
 assert.throws(()=>form({bank:bank.map(c=>({...c,active:false}))}));
});
test('reject unsafe answer-bearing prompts and duplicate keys',()=>{
 assert.throws(()=>form({bank:[bank[0],bank[0]]}));
 const c={...bank[0],questions:{meaning:{prompt:'definition0',accepted:['definition0'],reviewedUnambiguous:true}}};
 assert.throws(()=>form({bank:[c],counts:{spelling:0,meaning:1,context:0},benchmark:['sense-0']}));
});
