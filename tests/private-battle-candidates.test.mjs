import test from 'node:test';
import assert from 'node:assert/strict';
import {collectCandidates} from '../scripts/generate-private-battle-candidates.mjs';

const fixture=()=>({unitNumber:1,occurrences:[{status:'live',occurrenceId:'u1_example',vocabularyId:'v_example',senseId:'s_example'}],
 items:[{vocabularyId:'v_example',term:'retain',senses:[{senseId:'s_example',meaning:'keep something in memory',misleadingDistractors:['lose something over time','find something by chance','change something into another'],
 masteryContexts:[{text:'Students retain new information through practice.',meaning:'keep information in memory',wrongMeanings:['lose information over time','find information by chance','change information into notes']}],
 gapDistractors:[{contextId:'gap1',answer:'retain',wrong:['forget','revise','record']}]}]}],
 contexts:[{contextId:'gap1',occurrenceId:'u1_example',type:'gap_fill',targetRewrite:'retain',text:'Regular practice helps students retain new information.'}],
 activities:[{contentType:'writing_set',activityData:{taskType:'improve_vocabulary',primaryEvidenceTargetId:'v_example',acceptedAnswers:['retain'],distractors:['forget','revise','record'],prompt:'Replace the underlined phrase.',sourceText:'Students can keep information in memory.'}}]});

test('all four candidate routes remain review-only and use curated evidence',()=>{
 const rows=collectCandidates(fixture());
 assert.deepEqual(new Set(rows.map(q=>q.route)),new Set(['definition','contextual-meaning','context-gap','precision']));
 assert.ok(rows.every(q=>q.reviewRequired&&q.options.length===4));
 assert.equal(rows.find(q=>q.route==='context-gap').prompt,'Regular practice helps students ____ new information.');
});
test('reject repeated target, mismatched context, duplicates and biased options',()=>{
 const unit=fixture();
 unit.contexts[0].text='Students retain information and retain notes.';
 unit.items[0].senses[0].misleadingDistractors=['x','y','z'];
 unit.items[0].senses[0].masteryContexts.push(structuredClone(unit.items[0].senses[0].masteryContexts[0]));
 let rows=collectCandidates(unit);
 assert.equal(rows.filter(q=>q.route==='contextual-meaning').length,1);
 assert.ok(!rows.some(q=>q.route==='context-gap'||q.route==='definition'));
 unit.contexts[0].text='Students retain information.';
 unit.contexts[0].occurrenceId='different-occurrence';
 rows=collectCandidates(unit);
 assert.ok(!rows.some(q=>q.route==='context-gap'));
});
