import test from 'node:test';
import assert from 'node:assert/strict';
import {classTargetedDraft,individualTargetedDraft,reconcileTargetedRecipients,validateTargetedSelection} from '../src/reporting/targeted-practice.js';
const period={start:Date.parse('2026-11-24T00:00:00+08:00'),end:Date.parse('2026-12-25T00:00:00+08:00'),asOf:Date.parse('2026-12-24T10:00:00+08:00')};
const data={evidenceContract:'phase3b-v1',classId:'c',eligibleStudents:['a','b'],paths:[{unit_number:7,pathway_id:'paraphrasing',foundation:['a'],consolidation:['b'],extension:[]}],targets:[{unit_number:7,pathway_id:'paraphrasing',students:['a'],term:'acquire',vocabulary_id:'v',occurrence_id:'o'},{unit_number:6,pathway_id:'paraphrasing',students:['a'],term:'unrelated',vocabulary_id:'v2',occurrence_id:'o2'}]};
const state={classId:'c',scope:'mine',tab:'overview',period,classIntelligence:{classId:'c',scope:'mine',...period,data},snapshot:{students:[{classId:'c',studentId:'a'},{classId:'c',studentId:'b'}]}};
const selection={unit:7,pathway:'paraphrasing',studentIds:['a','a']};
test('class evidence handoff retains actual selected recipients and stable target identities',()=>{
 const d=classTargetedDraft(state,selection);
 assert.deepEqual(d.studentIds,['a']);assert.equal(d.classId,'c');assert.equal(d.unitNumber,7);assert.equal(d.pathwayId,'paraphrasing');
 assert.deepEqual(d.targets,[{vocabularyId:'v',occurrenceId:'o',term:'acquire'}]);assert.match(d.instructions,/teacher-selected vocabulary targets/);assert.doesNotMatch(d.instructions,/unrelated/);
 assert.equal(d.evidence.condition,'first-response-no-presented-support');
});
test('rejects stale, unauthorised, preview, loading and unrelated report contexts',()=>{
 for(const s of [{...state,period:{...period,end:period.end+1}},{...state,classId:'another'},{...state,scope:'all'},{...state,refreshing:true},{...state,snapshot:{preview:true}},{...state,studentId:'a'}]) assert.equal(classTargetedDraft(s,selection),null);
 assert.equal(classTargetedDraft(state,{...selection,studentIds:['a','outside']}),null);
 assert.equal(classTargetedDraft(state,{...selection,studentIds:[]}),null);
 assert.equal(classTargetedDraft(state,{...selection,unit:8}),null);
});
test('Homework Centre revalidates the entire selected roster, not silently shrinking or broadening it',()=>{
 const d=classTargetedDraft(state,selection);
 assert.deepEqual(reconcileTargetedRecipients(d,[{id:'c'}],[{id:'a'},{id:'b'}]),['a']);
 assert.throws(()=>reconcileTargetedRecipients(d,[{id:'c'}],[{id:'b'}]),/membership changed/);
 assert.throws(()=>reconcileTargetedRecipients(d,[{id:'outside'}],[{id:'a'}]),/no longer available/);
});
test('individual handoff selects only the supported active report learner',()=>{
 const s={...state,studentId:'a',studentIntelligence:{data:{evidenceContract:'phase3a-v1'}}};
 const priority={kind:'target',unit_number:7,pathway_id:'paraphrasing',term:'acquire',vocabulary_id:'v',occurrence_id:'o'};
 const d=individualTargetedDraft(s,priority);assert.deepEqual(d.studentIds,['a']);assert.equal(d.source,'individual');assert.equal(d.targets[0].occurrenceId,'o');
 assert.equal(individualTargetedDraft({...s,studentId:'outside'},priority),null);
 assert.equal(individualTargetedDraft(s,null),null);
});

test('one-click preparation defaults to Foundation; explicit group or manual selections override it',()=>{
 assert.deepEqual(classTargetedDraft(state,{unit:7,pathway:'paraphrasing'}).studentIds,['a']);
 assert.deepEqual(classTargetedDraft(state,{unit:7,pathway:'paraphrasing',group:'consolidation'}).studentIds,['b']);
 assert.deepEqual(classTargetedDraft(state,{unit:7,pathway:'paraphrasing',studentIds:['b']}).studentIds,['b']);
 assert.equal(classTargetedDraft(state,{unit:7,pathway:'paraphrasing',group:'insufficient'}),null);
 assert.equal(classTargetedDraft(state,{unit:7,pathway:'paraphrasing',group:'extension'}),null);
});

test('recipient exclusions cannot silently retain words supported only by a removed learner',()=>{
 const d=classTargetedDraft(state,{unit:7,pathway:'paraphrasing',studentIds:['a','b']});
 assert.doesNotThrow(()=>validateTargetedSelection(d,['a'],d.targets));
 assert.throws(()=>validateTargetedSelection(d,['b'],d.targets),/Remove vocabulary targets.*acquire/);
});
