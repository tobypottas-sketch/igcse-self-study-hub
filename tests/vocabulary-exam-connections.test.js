import test from 'node:test';
import assert from 'node:assert/strict';
import { EXAM_CONNECTIONS, EXAM_OBJECTIVES, examConnection } from '../src/vocabulary/exam-connections.js';
import { VOCABULARY_PATHWAYS, PATHWAY_STAGES } from '../src/vocabulary/pathway-model.js';
import { renderPracticeSheet, renderVocabularyQuestion } from '../src/vocabulary/views.js';

test('all six pathways have distinct exam connections and all five stages have objectives',()=>{
  assert.deepEqual(Object.keys(EXAM_CONNECTIONS).sort(),VOCABULARY_PATHWAYS.map(p=>p.id).sort());
  for(const {id} of VOCABULARY_PATHWAYS){
    for(const stage of PATHWAY_STAGES){
      const c=examConnection(id,stage.id);
      assert.ok(c.skill && c.purpose && c.objective.startsWith('I can'));
    }
    const sheet=renderPracticeSheet({pathwayId:id});
    assert.match(sheet,/data-exam-connection="before"/);
    assert.match(sheet,/class="vocab-exam-course"/);
    assert.match(sheet,/class="vocab-exam-skill"/);
    assert.match(sheet,/data-study-icon=/);
    assert.doesNotMatch(renderPracticeSheet({pathwayId:id,offline:true}),/data-exam-connection/);
  }
  assert.equal(examConnection('unknown','mastery'),null);
  assert.equal(examConnection('constructor','recall'),null);
  assert.equal(examConnection('meaning','unknown').objective,null);
});

test('adaptive signposts appear during learning and after verified completion, not on reconnect',()=>{
  const root={innerHTML:''};
  const base={unitNumber:4,unitTitle:'Transport',pathwayId:'meaning',pathwayStage:'recall'};
  renderVocabularyQuestion(root,{...base,adaptive:{setNumber:1,status:{title:'Reconnect',message:'Retry',action:'retry'},presentation:{instruction:'Reconnect'}}});
  assert.doesNotMatch(root.innerHTML,/data-exam-connection/);
  renderVocabularyQuestion(root,{...base,adaptive:{setNumber:1,status:{title:'Complete',message:'You completed Recall and Mastery.',action:'return',completed:true},presentation:{instruction:'Complete'}}});
  assert.match(root.innerHTML,/data-exam-connection="after"/);
  assert.doesNotMatch(root.innerHTML,/data-exam-connection="during"/);
});

test('30 unique objectives cover every permitted pathway-stage and use explicit exam references',()=>{
 const objectives=Object.values(EXAM_OBJECTIVES).flatMap(Object.values);
 assert.equal(objectives.length,30);
 assert.equal(new Set(objectives).size,30);
 for(const {id} of VOCABULARY_PATHWAYS){
  for(const {id:stage} of PATHWAY_STAGES){
   const c=examConnection(id,stage);
   assert.match(c.objective,/^I can /);
   assert.match(c.reference,/^[RWL][1-4]/);
   assert.match(c.transfer,/Paper 1/);
  }
 }
 assert.match(examConnection('spelling_recall','match').objective,/spelling errors/);
 assert.match(examConnection('meaning','mastery').objective,/contextual meaning/);
});
