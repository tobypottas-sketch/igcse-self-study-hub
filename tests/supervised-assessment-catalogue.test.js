import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogueCandidates} from '../supabase/functions/_shared/supervised-assessment-catalogue.js';
const occurrence={occurrence_id:'u4-test',sense_id:'s',unit_number:4,active:true,status:'live',updated_at:'v1',vocabulary_items:{term:'honour',status:'live',updated_at:'v1',senses:[{senseId:'s',meaning:'Respect for others'}]}};
const context={occurrence_id:'u4-test',sense_id:'s',status:'live',context_type:'gap_fill',prompt_text:'Show honour in all circumstances.',accepted_answers:['honour']};
test('catalogue resolution keeps canonical spelling, live sense and masked context',()=>{
 const [c]=catalogueCandidates([occurrence],[context],{4:'recent'});
 assert.equal(c.questions.meaning.prompt,'Respect for others');
 assert.equal(c.questions.context.prompt,'Show _____ in all circumstances.');
 assert.deepEqual(c.questions.spelling.accepted,['honour']);
});
test('inactive material, wrong sense and rejected context not used',()=>{
 assert.deepEqual(catalogueCandidates([{...occurrence,active:false}],[context],{4:'recent'}),[]);
 const [c]=catalogueCandidates([occurrence],[{...context,sense_id:'wrong'}],{4:'recent'});
 assert.equal(c.questions.context,undefined);
});
