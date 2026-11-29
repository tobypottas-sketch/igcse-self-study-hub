import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAdaptiveMaterial} from '../supabase/functions/_shared/vocabulary-adaptive-material.js';
import {evaluateAdaptiveChallenge} from '../supabase/functions/_shared/vocabulary-adaptive-policy.js';
import unit4 from '../content/vocabulary/releases/unit-04.js';
import {membershipRowsForUnit} from '../scripts/generate-set-membership-sql.mjs';

function contentFixture() {
 const members=[],occurrences=[],items=[],contexts=[];
 for(let i=0;i<10;i++) {
  const term='voyage'+i, occurrenceId='u4_'+String(i+1).padStart(2,'0')+'_'+term;
  const vocabularyId='vocab_'+term,senseId=term+'_1';
  const meaning='a distinctive travel quality associated with number '+i;
  const masterId=occurrenceId+'_meaning';
  const g1=occurrenceId+'_gap_1', g2=occurrenceId+'_gap_2';
  members.push(occurrenceId);
  occurrences.push({occurrence_id:occurrenceId,vocabulary_id:vocabularyId,sense_id:senseId});
  items.push({vocabulary_id:vocabularyId,term,senses:[{
   senseId,meaning,
   masteryContexts:[{contextId:masterId,text:'The passengers described the journey as '+term+' after stop '+i+'.',
    meaning:'very pleasant and comfortable on route '+i}],
   masteryPassages:[{contextId:g2,passageId:occurrenceId+'_passage',
    text:'After station '+i+', the journey became ____ for everyone on board.',answer:term}]
  }]});
  contexts.push(
   {context_id:masterId,occurrence_id:occurrenceId,status:'live',context_type:'meaning_context',
    prompt_text:'A trip was '+term+'.',accepted_answers:[term]},
   {context_id:g1,occurrence_id:occurrenceId,status:'live',context_type:'gap_fill',
    prompt_text:'The travellers said the ride was '+term+' at station '+i+'.',accepted_answers:[term]},
   {context_id:g2,occurrence_id:occurrenceId,status:'live',context_type:'gap_fill',
    prompt_text:'Everyone called the adventure '+term+' at departure '+i+'.',accepted_answers:[term]}
  );
 }
 return {members,occurrences,items,contexts};
}
test('twenty suitable, distinct, blinded tasks are issued for each pilot pathway',async()=>{
 for(const pathway of ['meaning','context']) {
  const m=await buildAdaptiveMaterial({...contentFixture(),pathway});
  assert.equal(m.eligible,true,JSON.stringify(m));
  assert.equal(m.assignments.length,20);
  assert.equal(m.prompts.length,20);
  assert.equal(new Set(m.assignments.map(a=>a.prompt_fingerprint)).size,20);
  assert.equal(m.assignments.filter(a=>a.stage==='recall').length,10);
  assert.equal(m.assignments.filter(a=>a.stage==='mastery').length,10);
  for (const p of m.prompts) {
   const target=p.occurrenceId.split('_').at(-1);
   assert.equal(p.prompt.toLowerCase().includes(target.toLowerCase()),false,
      'Typed answer must not leak in question prompt');
  }
 }
});
test('invalid membership and missing transfer material remain on standard route',async()=>{
 const x=contentFixture();
 assert.equal((await buildAdaptiveMaterial({...x,pathway:'precision_use'})).eligible,false);
 assert.equal((await buildAdaptiveMaterial({...x,pathway:'meaning',members:[...x.members.slice(0,9),x.members[0]]})).eligible,false);
 x.items[0].senses[0].masteryPassages=[];
 assert.equal((await buildAdaptiveMaterial({...x,pathway:'context'})).eligible,false);
});
test('answer leakage and repeated answer occurrences prevent acceleration',async()=>{
 const x=contentFixture();
 x.items[0].senses[0].meaning='voyage0 is a kind of trip';
 assert.equal((await buildAdaptiveMaterial({...x,pathway:'meaning'})).reason,'definition_leaks_answer');
 const y=contentFixture();
 y.contexts.find(c=>c.context_id.endsWith('_gap_1')).prompt_text='voyage0 is also called voyage0';
 assert.equal((await buildAdaptiveMaterial({...y,pathway:'context'})).eligible,true,
   'Another distinct clean first gap may still be used if available');
});
test('any failed partial answer disqualifies even before ten responses',()=>{
 const members=Array.from({length:10},(_,i)=>'target'+i);
 const assignments=members.map((targetId,i)=>({questionId:'q'+i,targetId,family:'type_word_from_definition'}));
 const base={unit:4,pathway:'meaning',stage:'recall',routeVersion:1,members,assignments};
 assert.equal(evaluateAdaptiveChallenge({...base,attempts:[]}), 'incomplete');
 assert.equal(evaluateAdaptiveChallenge({...base,attempts:[{
  questionId:'q0',targetId:'target0',family:'type_word_from_definition',
  sequence:1,correct:false,typed:true,assisted:false,retry:false,revealed:false,hinted:false,servedStage:'recall'
 }]}),'supported');
 assert.equal(evaluateAdaptiveChallenge({...base,routeVersion:2,attempts:[]}), 'invalid');
});

test('actual released Unit 4 sets have a server-markable challenge or explicitly fail closed',async()=>{
 const release={
  occurrences:unit4.occurrences.map(o=>({
   occurrence_id:o.occurrenceId,vocabulary_id:o.vocabularyId,sense_id:o.senseId
  })),
  items:unit4.items.map(i=>({vocabulary_id:i.vocabularyId,term:i.term,senses:i.senses})),
  contexts:unit4.contexts.map(x=>({
   context_id:x.contextId,occurrence_id:x.occurrenceId,context_type:x.contextType,
   prompt_text:x.promptText,accepted_answers:x.acceptedAnswers,status:x.status
  }))
 };
 const membership=membershipRowsForUnit(4).filter(r=>['meaning','context'].includes(r.pathway));
 const routes=new Map();
 for(const row of membership){
  const k=row.pathway+':'+row.set;
  if(!routes.has(k)) routes.set(k,[]);
  routes.get(k).push(row);
 }
 assert.equal(routes.size,8,'four Meaning and four Context sets are the targeted scope');
 const results=[];
 for(const [key,rows] of routes) {
  rows.sort((a,b)=>a.position-b.position);
  const pathway=rows[0].pathway;
  const result=await buildAdaptiveMaterial({
    ...release,pathway,members:rows.map(x=>x.occurrenceId)
  });
  results.push({key,eligible:result.eligible,reason:result.reason,target:result.target});
  if(result.eligible){
   assert.equal(result.assignments.length,20,key);
   assert.equal(new Set(result.assignments.map(a=>a.occurrence_id)).size,10,key);
  }
 }
 assert.ok(results.every(result=>result.eligible),
  'Some Unit 4 sets must retain the standard route until material is fixed: '+JSON.stringify(results));
});
