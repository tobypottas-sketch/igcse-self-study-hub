import test from 'node:test';
import assert from 'node:assert/strict';
import { pathwayStatus,renderStudentIntelligence,renderStudentEvidenceNotes,MIN_PATHWAY_EVIDENCE,learningPriorities } from '../src/reporting/student-intelligence.js';

const base=()=>({
 evidenceContract:'phase3a-v1',comparisonCondition:'descriptive_only',
 summary:{attempts:12,correct:8,incorrect:2,known:10,independent_correct:6,
   assistance_known:8,assisted:1,first_known:8,first_correct:7},
 pathways:[],daily:[],troubleSpots:[],homework:[],history:[],historyTotal:12
});
test('diagnostic minimum evidence threshold is enforced',()=>{
 assert.equal(MIN_PATHWAY_EVIDENCE,10);
 assert.equal(pathwayStatus({attempts:2,known:2,correct:2}),'Insufficient evidence');
 assert.equal(pathwayStatus({attempts:10,known:10,correct:9}),'Strong');
 assert.equal(pathwayStatus({attempts:10,known:10,correct:7}),'Developing');
 assert.equal(pathwayStatus({attempts:10,known:10,correct:5}),'Needs attention');
});
test('no attempts, missing correctness and missing coverage are not marked weak',()=>{
 assert.equal(pathwayStatus(null),'Not attempted');
 assert.equal(pathwayStatus({attempts:0,known:0}),'Not attempted');
 assert.equal(pathwayStatus({attempts:20,known:10,correct:10}),'Evidence unavailable');
});
test('question denominator excludes attempts with missing correctness',()=>{
 const html=renderStudentIntelligence(base());
 assert.match(renderStudentEvidenceNotes(base()),/10 of 12 attempts have usable correctness evidence/);
 assert.doesNotMatch(html,/sp-evidence-card|sp-intel-segments|Evidence details/);
 assert.match(html,/80%/);
 assert.match(html,/Includes retries/);
 assert.doesNotMatch(html,/predicted Cambridge/);
});
test('first-attempt accuracy uses only identifiable first attempts',()=>{
 const html=renderStudentIntelligence(base());
 assert.match(renderStudentEvidenceNotes(base()),/First-attempt accuracy: 88% \(8 identifiable first attempts\)/);
 assert.match(html,/88%/);
});
test('unknown assistance is not described as independent',()=>{
 const data=base();data.summary.assistance_known=0;data.summary.independent_correct=0;
 const html=renderStudentIntelligence(data);
 assert.match(html,/No presented support/);
 assert.doesNotMatch(html,/12 independent/);
});
test('empty daily evidence and missing time remain distinct from zero',()=>{
 const data=base();data.daily=[{day:'2026-12-09',attempts:1,known:0,correct:0,estimated_seconds:null}];
 assert.match(renderStudentIntelligence(data,{intelTrend:'accuracy'}),/accuracy unavailable|evidence unavailable/);
 assert.match(renderStudentIntelligence(data,{intelTrend:'time'}),/evidence unavailable/);
});
test('untrusted vocabulary and homework titles are HTML escaped',()=>{
 const data=base();
 data.troubleSpots=[{term:'<img src=x onerror=alert(1)>',unit_number:2,pathway_id:'meaning',incorrect:3,known:3}];
 data.homework=[{title:'<script>alert(1)</script>',unit_number:2,pathway_id:'meaning',
   progress:0,mission_target:3,status:'not_started',due_at:'2026-12-09T04:00:00Z'}];
 const html=renderStudentIntelligence(data);
 assert.doesNotMatch(html,/<script>|<img src=x/);
 assert.match(html,/&lt;script&gt;/);
 assert.match(html,/&lt;img/);
});
test('trouble spot filters preserve unit and pathway distinctions',()=>{
 const data=base();data.troubleSpots=[
  {term:'one',unit_number:1,pathway_id:'meaning',incorrect:3,known:5},
  {term:'two',unit_number:2,pathway_id:'context',incorrect:3,known:5},
  {term:'three',unit_number:2,pathway_id:'meaning',incorrect:3,known:5}
 ];
 const html=renderStudentIntelligence(data,{intelUnit:'2',intelPathway:'meaning'});
 assert.match(html,/three/);
 assert.doesNotMatch(html,/>one</);
 assert.doesNotMatch(html,/>two</);
});
test('homework completion counts follow existing statuses, not raw mission counts',()=>{
 const data=base();data.homework=[
   {title:'A',status:'completed',progress:3,mission_target:3},
   {title:'B',status:'completed_late',progress:3,mission_target:3},
   {title:'C',status:'overdue',progress:1,mission_target:3},
   {title:'D',status:'cancelled',progress:0,mission_target:3}
 ];
 const html=renderStudentIntelligence(data);
 assert.match(html,/>3<\/strong> assigned/);
 assert.match(html,/>2<\/strong> completed/);
 assert.match(html,/>1<\/strong> overdue/);
 assert.match(html,/50%<\/strong> on-time/);
});
test('history is not displayed before requested and supports pagination',()=>{
 const data=base();data.history=[{recorded_at:'2026-12-09T10:00:00Z',unit_number:4,pathway_id:'context',
  correct:false,assisted:null}];
 const initial=renderStudentIntelligence(data);
 assert.match(initial,/Load question history/);
 assert.doesNotMatch(initial,/9 Dec, 18:00/);
 const loaded=renderStudentIntelligence(data,{intelHistoryLoaded:true,intelHistoryOpen:true,intelOffset:0});
 assert.match(loaded,/Incorrect/);
 assert.match(loaded,/Unavailable/);
 assert.match(loaded,/Next/);
});
test('error and loading states never invent scores',()=>{
 assert.match(renderStudentIntelligence(null),/Loading evidence-based diagnostics/);
 assert.match(renderStudentIntelligence({error:true}),/Diagnostic evidence unavailable/);
});

test('tab views expose only relevant analytics',()=>{const data=base();const overview=renderStudentIntelligence(data,{studentIntelTab:'overview'});assert.match(overview,/Overall accuracy/);assert.doesNotMatch(overview,/Individual homework history|Detailed attempt history|Vocabulary pathway performance/);const homework=renderStudentIntelligence(data,{studentIntelTab:'homework'});assert.match(homework,/Individual homework history/);assert.doesNotMatch(homework,/Daily performance/);});

test('daily chart uses British dates including cross-year labels',()=>{
 const data=base();data.daily=[{day:'2026-12-08',attempts:1},{day:'2027-01-02',attempts:2}];
 const html=renderStudentIntelligence(data,{studentIntelTab:'overview'});
 assert.match(html,/<small>08\/12<\/small>/);assert.match(html,/<small>02\/01<\/small>/);
 assert.match(html,/08\/12\/2026/);assert.match(html,/02\/01\/2027/);
});

test('priorities require qualifying first responses and recurring errors across distinct sessions',()=>{
 const data=base(),state={studentIntelTab:'overview'};
 data.pathways=[{unit_number:4,pathway_id:'paraphrasing',diagnostic_known:9,diagnostic_total:10,diagnostic_correct:3}];
 data.troubleSpots=[{unit_number:4,pathway_id:'paraphrasing',occurrence_id:'o',vocabulary_id:'v',term:'synthetic phrase',known:3,correct:1,incorrect:2,error_sessions:2}];
 assert.equal(learningPriorities(data,state).length,0);
 data.pathways[0].diagnostic_known=10;
 assert.equal(learningPriorities(data,state)[0].vocabulary_id,'v');
 assert.match(renderStudentIntelligence(data,state),/1 \/ 3 correct · first responses, no presented support/);
 data.pathways[0].diagnostic_correct=9;
 data.troubleSpots[0].error_sessions=1;
 assert.equal(learningPriorities(data,state).length,0);
 assert.doesNotMatch(renderStudentIntelligence(data,state),/Improving · recheck/);
 delete data.evidenceContract;
 assert.equal(learningPriorities(data,state).length,0);
});
test('comparison is descriptive only, never inferred independent growth',()=>{
 const data=base();data.currentComparable={attempts:20,known:20,correct:16};data.previousComparable={attempts:20,known:20,correct:8};
 assert.match(renderStudentIntelligence(data),/descriptive accuracy difference \+40 percentage points .*not evidence of growth/);
});
test('filter exception is explicit and history scope is shown without a misleading denominator',()=>{
 const html=renderStudentIntelligence(base(),{intelUnit:'4',intelPathway:'context'});
 assert.match(html,/Vocabulary practice · all units and pathways/);
 assert.match(html,/On-demand · Unit 4 · Context · load to see count/);
});
