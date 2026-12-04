import test from 'node:test';
import assert from 'node:assert/strict';
import {reportUnitPathways} from '../src/reporting/vocabulary.js';
import {buildActivityDashboard} from '../src/admin/activity-model.js';
import {unitProgress} from '../src/views/student-progress.js';

const members=Array.from({length:10},(_,i)=>'u4_word_'+i);
const occurrences=members.map((occurrenceId,i)=>({occurrenceId,vocabularyId:'vocab_'+i,unitNumber:4,unitTitle:'Transport'}));
const completion={student_id:'student_a',unit_number:4,pathway_id:'meaning',set_number:1,
  route_version:1,classification:'verified_accelerated',membership_snapshot:members,
  verified_at:'2026-11-28T08:00:00Z'};
const coverage={4:{meaning:{available:true,occurrenceIds:members},
  context:{available:false},word_families:{available:false},paraphrasing:{available:false},
  precision_use:{available:false},spelling_recall:{available:false}}};

test('teacher reporting shows independent mastery coverage without fabricated stage completions',()=>{
 const [unit]=reportUnitPathways(occurrences,[],[],coverage,[completion]);
 const p=unit.pathways.meaning;
 assert.equal(p.mastered,true);
 assert.equal(p.masteredWords,10);
 assert.equal(p.serviceableWords,10);
 assert.equal(p.verifiedAcceleratedSets,1);
 assert.equal(p.completedWordStages,0);
 assert.equal(p.learningWordStages,0);
 assert.equal(p.totalWordStages,50);
});
test('content drift and unsupported evidence do not overstate mastery',()=>{
 for(const row of [{...completion,membership_snapshot:[...members.slice(1),'retired']},
                   {...completion,classification:'supported'}]){
 const units=reportUnitPathways(occurrences,[],[],coverage,[row]);
 if(row.classification==='supported'){assert.deepEqual(units,[]);continue;}
 const p=units[0].pathways.meaning;
 assert.equal(p.masteredWords,0);
 assert.equal(p.verifiedAcceleratedSets,0);
 }
});
test('student progress and teacher merit use exactly the same authorised evidence',()=>{
 const students=[{id:'student_a',classId:'class_a',displayName:'A'}];
 const rows=buildActivityDashboard({students,occurrences,coverageByUnit:coverage,adaptiveCompletions:[completion],missions:[]});
 const student=rows.students[0];
 assert.equal(student.unitPathways[0].pathways.meaning.mastered,true);
 assert.equal(student.passedMissions,0);
 assert.equal(student.eligibleMerits,2); // one equivalent-achievement merit + one mastery bonus
 assert.equal(student.pendingMerits,2);
 assert.equal(student.completedActivities,null); // no sufficient activity history; never invent a completed activity
});

test('Student Progress displays 100% verified coverage with zero fabricated stage completion',()=>{
 const units=reportUnitPathways(occurrences,[],[],coverage,[completion]);
 const html=unitProgress(units[0]);
 assert.match(html,/100%/);
 assert.match(html,/10 \/ 10 vocabulary targets mastered/);
 assert.match(html,/0 \/ 50 actual recorded stage-equivalents/);
 assert.match(html,/verified accelerated Sets, with skipped stages excluded/);
 assert.doesNotMatch(html,/50 \/ 50 actual recorded stage/);
});
