import test from 'node:test';
import assert from 'node:assert/strict';
import { buildClassOverview } from '../src/reporting/student-progress-overview.js';
import { reportingPeriod } from '../src/reporting/periods.js';
import { summarizeEngagement } from '../src/reporting/engagement.js';
import { renderStudentProgress } from '../src/views/student-progress.js';

const row=(id,cls,days,extra={})=>({studentId:id,classId:cls,className:cls,displayName:id,activeDays:days,practiceState:days===null?'retrieval-failure':days?'recorded':'no-records',pendingMerits:0,learningAreas:days?['reading']:[],...extra});
const data={students:[row('a','G9',2,{pendingMerits:2,activeDateKeys:['2026-11-23','2026-11-24']}),row('b','G9',0),row('c','G10',1,{pendingMerits:1}),row('c','G10',1)]};
const period=reportingPeriod('custom',{now:new Date('2026-11-27T12:00:00Z'),from:'2026-11-23',to:'2026-11-24'});
test('unique roster and class participation',()=>{const m=buildClassOverview(data);assert.equal(m.totals.enrolled,3);assert.equal(m.classes.length,2);assert.equal(m.classes[0].participation,.5);assert.equal(m.totals.pendingMerits,3)});
test('unknown evidence is not inactivity',()=>{assert.equal(buildClassOverview({students:[row('a','G9',1),row('b','G9',null)]}).totals.participation,null);assert.equal(buildClassOverview(null).available,false)});
test('Shanghai dates',()=>{assert.equal(new Date(period.start).toISOString(),'2026-11-22T16:00:00.000Z');assert.equal(new Date(period.end).toISOString(),'2026-11-24T16:00:00.000Z')});
test('transfer and heartbeat exclusion',()=>{const events=[{id:1,appKey:'reading',eventType:'question_attempt',occurredAt:'2026-11-23T00:00:00Z',classId:'old'},{id:2,appKey:'reading',eventType:'question_attempt',occurredAt:'2026-11-24T00:00:00Z',classId:'G9'},{id:3,appKey:'reading',eventType:'active_time',activeSeconds:30,occurredAt:'2026-11-23T08:00:00Z',classId:'G9'}];assert.equal(summarizeEngagement(events,period,{classId:'G9',startedAt:'2026-11-23T06:00:00Z'}).activeDays,1)});
test('overview and student search',()=>{const root={innerHTML:''};renderStudentProgress(root,{snapshot:data,period,kind:'custom',tab:'overview'});assert.match(root.innerHTML,/50%/);renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',tab:'students',search:'a'});assert.match(root.innerHTML,/data-student-id="a"/);assert.doesNotMatch(root.innerHTML,/data-student-id="b"/)});
test('module coverage and pending custom period',()=>{const root={innerHTML:''};renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',tab:'learning'});assert.equal((root.innerHTML.match(/class="sp-area-tile /g)||[]).length,7);assert.equal((root.innerHTML.match(/data-action="writing-activity"/g)||[]).length,3);assert.match(root.innerHTML,/Academy pilot separate/);assert.doesNotMatch(root.innerHTML,/Limited coverage/);renderStudentProgress(root,{snapshot:data,kind:'custom',awaitingDates:true});assert.doesNotMatch(root.innerHTML,/50%/);assert.match(root.innerHTML,/Apply dates/)});

test('empty authorised classes remain visible',()=>{const model=buildClassOverview({students:[],classes:[{classId:'empty',className:'Empty class'}]});assert.equal(model.totals.classes,1);assert.equal(model.classes[0].enrolled,0);assert.equal(model.classes[0].participation,null);const root={innerHTML:''};renderStudentProgress(root,{snapshot:{students:[],classes:[{classId:'empty',className:'Empty class'}]},period,kind:'custom',classId:'empty',tab:'overview'});assert.match(root.innerHTML,/No enrolled students/)});

test('selected student renders an immediate individual snapshot',()=>{const root={innerHTML:''};renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',studentId:'a',tab:'students'});assert.match(root.innerHTML,/Individual student sections/);assert.doesNotMatch(root.innerHTML,/Recent learning activity/);assert.equal((root.innerHTML.match(/‹ Back to class/g)||[]).length,1);assert.doesNotMatch(root.innerHTML,/data-action="sp-full-student"/);assert.doesNotMatch(root.innerHTML,/class="sp-card sp-learning-areas"/);assert.match(root.innerHTML,/class="sp-muted sp-student-last-practice">Last recorded practice:/);assert.doesNotMatch(root.innerHTML,/data-student-id="b"/)});

test('class insights distinguish unknown evidence from no practice and link leaders',()=>{const root={innerHTML:''};const snapshot={students:[row('a','G9',2,{estimatedSeconds:180}),row('b','G9',0),row('c','G9',null)]};renderStudentProgress(root,{snapshot,period,kind:'custom',classId:'G9',tab:'overview'});assert.match(root.innerHTML,/Class insights/);assert.match(root.innerHTML,/1 students with unavailable practice evidence/);assert.match(root.innerHTML,/3 min/);renderStudentProgress(root,{snapshot,period,kind:'custom',classId:'G9',tab:'students',inactiveOnly:true});assert.match(root.innerHTML,/data-student-id="b"/);assert.doesNotMatch(root.innerHTML,/data-student-id="c"/);assert.doesNotMatch(root.innerHTML,/data-student-id="a"/)});

test('V3 class cards replace ranking table while class overview retains accessible chart',()=>{const root={innerHTML:''};renderStudentProgress(root,{snapshot:data,period,kind:'custom'});assert.match(root.innerHTML,/sp-warm-summary/);assert.doesNotMatch(root.innerHTML,/sp-sidebar/);assert.equal((root.innerHTML.match(/class="sp-card sp-class-card sp-warm-card/g)||[]).length,2);assert.match(root.innerHTML,/data-action="sp-grade"/);assert.doesNotMatch(root.innerHTML,/sp-ranking-table/);assert.match(root.innerHTML,/Participation 50%/);renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',tab:'overview'});assert.match(root.innerHTML,/sp-sidebar/);assert.match(root.innerHTML,/sp-axis/);assert.match(root.innerHTML,/Engagement snapshot/);assert.doesNotMatch(root.innerHTML,/sp-table-wrap/)});

test('partial dashboard renders usage during loading and labels unavailable pending merits',()=>{const root={innerHTML:''};const snapshot={...data,detailsPending:true,students:data.students.map(s=>({...s,pendingMerits:null}))};renderStudentProgress(root,{snapshot,period,kind:'custom',loading:true});assert.match(root.innerHTML,/Usage ready/);assert.match(root.innerHTML,/sp-class-card/);assert.match(root.innerHTML,/Merits unavailable/);assert.doesNotMatch(root.innerHTML,/Loading student progress…/);renderStudentProgress(root,{snapshot,period,kind:'custom',loading:true,classId:'G9',tab:'students',meritsOnly:true});assert.match(root.innerHTML,/Pending merit evidence is not available yet/)});

test('class engagement uses class roster and removes redundant self link',()=>{const root={innerHTML:''};renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',tab:'overview'});assert.match(root.innerHTML,/Engagement snapshot/);assert.match(root.innerHTML,/2 enrolled/);assert.match(root.innerHTML,/50%/);assert.doesNotMatch(root.innerHTML,/sp-class-card/)});
test('full Vocabulary record appears only with actual assessment history and retains pathway stages',()=>{const root={innerHTML:''};renderStudentProgress(root,{snapshot:{students:[row('a','G9',1,{unitChecks:[{unitNumber:2,latestScore:8,bestScore:8,attemptsUsed:1,rows:[{attemptNumber:1,formId:'A',score:8,maxScore:10,completedAt:'2026-11-23T12:00:00Z'}]}],unitPathways:[{unitNumber:2,pathways:{meaning:{mastered:true},context:{currentStage:'apply'}}}]})]},period,kind:'custom',classId:'G9',studentId:'a',studentIntelTab:'mastery',fullVocabulary:true});assert.match(root.innerHTML,/id="sp-full-record"/);assert.match(root.innerHTML,/Mastered/);assert.match(root.innerHTML,/Apply/);assert.equal((root.innerHTML.match(/‹ Back to class/g)||[]).length,1)});

test('mastery tab displays measured word-stage bars and excludes raw activity',()=>{const root={innerHTML:''};renderStudentProgress(root,{snapshot:{students:[row('a','G9',1,{unitPathways:[{unitNumber:2,pathways:{meaning:{available:true,completedWordStages:5,totalWordStages:50,masteredWords:1,serviceableWords:10}}}]})]},period,kind:'custom',classId:'G9',studentId:'a',studentIntelTab:'mastery'});assert.match(root.innerHTML,/5 \/ 50 recorded stage credits/);assert.match(root.innerHTML,/10%/);assert.match(root.innerHTML,/1 \/ 10 words mastered/);assert.doesNotMatch(root.innerHTML,/<details class="sp-card sp-recent-details"/)});

test('unit filter and partial learning evidence',()=>{const root={innerHTML:''};const p={available:true,completedWordStages:0,learningWordStages:0.5,totalWordStages:50,masteredWords:0,serviceableWords:10};renderStudentProgress(root,{snapshot:{students:[row('a','G9',1,{unitPathways:[{unitNumber:2,pathways:{meaning:p}},{unitNumber:4,pathways:{meaning:p}}]})]},period,kind:'custom',classId:'G9',studentId:'a',studentIntelTab:'mastery',vocabUnit:'4'});assert.match(root.innerHTML,/data-sp-vocab-unit/);assert.match(root.innerHTML,/0\.5 \/ 50 recorded stage credits/);assert.match(root.innerHTML,/1%/);assert.equal((root.innerHTML.match(/class="sp-unit-progress"/g)||[]).length,1)});

test('default shows exactly one studied unit; unavailable selected unit shows no other unit',()=>{const root={innerHTML:''};const p={available:true,completedWordStages:1,totalWordStages:50,masteredWords:0,serviceableWords:10};const snapshot={vocabUnits:[{unitNumber:1},{unitNumber:3},{unitNumber:4}],students:[row('a','G9',1,{unitPathways:[{unitNumber:3,pathways:{meaning:p}},{unitNumber:4,pathways:{meaning:p}}]})]};const state={snapshot,period,kind:'custom',classId:'G9',studentId:'a',studentIntelTab:'mastery'};renderStudentProgress(root,state);assert.equal((root.innerHTML.match(/class="sp-unit-progress"/g)||[]).length,1);assert.match(root.innerHTML,/value="3" selected/);assert.doesNotMatch(root.innerHTML,/All units/);renderStudentProgress(root,{...state,vocabUnit:'1'});assert.equal((root.innerHTML.match(/class="sp-unit-progress"/g)||[]).length,0);assert.match(root.innerHTML,/No contextual Vocabulary progress recorded for this selection/)});

test('compact overview exposes actionable metrics and selected day learners',()=>{const root={innerHTML:''};renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',tab:'overview',overviewDay:'2026-11-23'});assert.equal((root.innerHTML.match(/class="sp-overview-kpi is-/g)||[]).length,5);assert.match(root.innerHTML,/sp-day-detail/);assert.match(root.innerHTML,/sp-overview-day/);assert.doesNotMatch(root.innerHTML,/sp-engagement-ring/);renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',tab:'students',practiceOnly:true});assert.match(root.innerHTML,/data-student-id="a"/);assert.doesNotMatch(root.innerHTML,/data-student-id="b"/)});

test('class cards show assigned teacher names, escaped and scoped to each card',()=>{const root={innerHTML:''};const snapshot={...data,classes:[{classId:'G9',className:'G9',teacherNames:['A & B','C <D>']},{classId:'G10',className:'G10'}]};assert.deepEqual(buildClassOverview(snapshot).classes[0].teacherNames,['A & B','C <D>']);renderStudentProgress(root,{snapshot,period,kind:'custom'});assert.match(root.innerHTML,/class="sp-class-teachers">A &amp; B · C &lt;D&gt;/);assert.equal((root.innerHTML.match(/class="sp-class-teachers"/g)||[]).length,1)});

test('individual overview keeps last practice and hides redundant usage and empty assessment history',()=>{const root={innerHTML:''};const snapshot={students:[row('a','G9',1,{individualUsage:{attempts:4,daily:[{day:'2026-11-23',attempts:4,completed:1}],areas:[{appKey:'vocabulary_paraphrase',attempts:4,completed:1}]},unitChecks:[],lifetimeLastPractice:'2026-11-23T12:00:00Z'})]};renderStudentProgress(root,{snapshot,period,kind:'custom',classId:'G9',studentId:'a',fullVocabulary:true});assert.doesNotMatch(root.innerHTML,/class="sp-card sp-learning-areas"/);assert.match(root.innerHTML,/class="sp-muted sp-student-last-practice">Last recorded practice:/);assert.match(root.innerHTML,/4 days ago/);assert.doesNotMatch(root.innerHTML,/4 attempts · 1 completed/);assert.doesNotMatch(root.innerHTML,/Unit Check attempt history|Vocabulary unit checks|No recorded unit checks/);assert.doesNotMatch(root.innerHTML,/sp-recent-details/);});

test('teacher reporting displays British dates without changing ISO day selection keys',()=>{
 const root={innerHTML:''};renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',tab:'overview'});
 assert.match(root.innerHTML,/<small>23\/11<\/small>/);assert.match(root.innerHTML,/data-day="2026-11-23"/);
 renderStudentProgress(root,{snapshot:data,period,kind:'custom',classId:'G9',studentId:'a',tab:'students'});
 assert.match(root.innerHTML,/23\/11\/2026 – 24\/11\/2026/);
});

test('mastery design distinguishes all six pathways and preserves measured coverage and unavailable evidence',()=>{
 const root={innerHTML:''};
 const p={available:true,completedWordStages:5,totalWordStages:50,masteredWords:1,serviceableWords:10,currentStage:'recognise'};
 const snapshot={students:[row('a','G9',1,{unitPathways:[{unitNumber:2,unitTitle:'Food',pathways:{meaning:p,context:{...p,completedWordStages:0,masteredWords:0},word_families:{available:false}}}],missionHistory:[{unitNumber:2,outcome:'pass'},{unitNumber:3,outcome:'pass'}]})]};
 renderStudentProgress(root,{snapshot,period,kind:'custom',classId:'G9',studentId:'a',studentIntelTab:'mastery'});
 for(const key of ['meaning','context','word_families','paraphrasing','precision_use','spelling_recall'])assert.match(root.innerHTML,new RegExp('data-pathway="'+key+'"'));
 assert.match(root.innerHTML,/sp-mastery-hero/);
 assert.match(root.innerHTML,/5%<small>Learning coverage/);
 assert.match(root.innerHTML,/1 \/ 20 vocabulary targets mastered/);
 assert.match(root.innerHTML,/<strong>1<\/strong><small>Missions passed/);
 assert.match(root.innerHTML,/Highest coverage:<\/b> Meaning/);
 assert.match(root.innerHTML,/Lowest coverage:<\/b> Context/);
 assert.match(root.innerHTML,/Unavailable/);
 assert.match(root.innerHTML,/No measured completion/);
});

test('individual coverage and reporting notes are compact disclosures, not a persistent footer',()=>{
 const root={innerHTML:''};
 const snapshot={students:[row('a','G9',1,{unitPathways:[{unitNumber:2,pathways:{meaning:{available:true,completedWordStages:5,totalWordStages:50,masteredWords:1,serviceableWords:10}}}]})]};
 renderStudentProgress(root,{snapshot,period,kind:'custom',classId:'G9',studentId:'a',studentIntelTab:'mastery'});
 assert.doesNotMatch(root.innerHTML,/class="sp-report-info"/);
 assert.match(root.innerHTML,/aria-label="About these statistics"/);
 assert.match(root.innerHTML,/aria-label="About learning coverage"/);
 assert.doesNotMatch(root.innerHTML,/missions passed in this unit/);
 assert.match(root.innerHTML,/Unit progress includes partial practice evidence/);
});

test('deferred mastery displays only matching learner, class and period detail and offers retry on failure',()=>{
 const root={innerHTML:''};
 const snapshot={masteryDeferred:true,vocabUnits:[{unitNumber:1}],students:[row('a','G9',1,{unitPathways:null,unitChecks:[]})]};
 const state={snapshot,period,kind:'custom',scope:'mine',classId:'G9',studentId:'a',studentIntelTab:'mastery'};
 const detail={studentId:'a',classId:'G9',scope:'mine',asOf:period.asOf,data:{unitPathways:[],unitChecks:[{unitNumber:1,latestScore:9,bestScore:9,attemptsUsed:1,rows:[]}],missionHistory:[]}};
 renderStudentProgress(root,state);assert.match(root.innerHTML,/Loading Vocabulary progress/);
 renderStudentProgress(root,{...state,studentMastery:detail});assert.match(root.innerHTML,/9\/10/);
 for(const stale of [{...detail,studentId:'b'},{...detail,classId:'G10'},{...detail,scope:'all'},{...detail,asOf:period.asOf-1}]){
  renderStudentProgress(root,{...state,studentMastery:stale});assert.doesNotMatch(root.innerHTML,/9\/10/);assert.match(root.innerHTML,/Loading Vocabulary progress/);
 }
 renderStudentProgress(root,{...state,studentMastery:{...detail,data:null,error:true}});assert.match(root.innerHTML,/Vocabulary progress is unavailable/);assert.match(root.innerHTML,/sp-mastery-retry/);
});
