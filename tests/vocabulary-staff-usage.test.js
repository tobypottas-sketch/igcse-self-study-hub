import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateVocabularyUsage, loadVocabularyStaffUsage, renderVocabularyStaffUsage, updateVocabularyUsageStudentRows } from '../src/vocabulary/staff-usage.js';
import { loadVocabularyTeacherData } from '../src/vocabulary/teacher-data.js';

const data={
 role:'teacher',
 classes:[{id:'c1',class_name:'Grade 9 ESL'},{id:'c2',class_name:'Grade 10 ESL'}],
 profiles:[{id:'s1',display_name:'Learner One'},{id:'s2',display_name:'Learner Two'},{id:'s3',display_name:'Learner Three'}],
 memberships:[{class_id:'c1',student_id:'s1'},{class_id:'c1',student_id:'s2'},{class_id:'c2',student_id:'s2'},{class_id:'c2',student_id:'s3'}],
 events:[
 {id:'e1',user_id:'s1',occurred_at:'2026-11-11T10:00:00Z',event_type:'question_attempt'},
 {id:'e2',user_id:'s1',occurred_at:'2026-11-11T10:01:00Z',event_type:'active_time',active_seconds:60},
 {id:'e3',user_id:'s2',occurred_at:'2026-11-10T10:00:00Z',event_type:'question_attempt'},
 {id:'e4',user_id:'s3',occurred_at:'2026-10-01T10:00:00Z',event_type:'question_attempt'}
 ],
 mastery:[{student_id:'s1',status:'building',vocabulary_id:'word1'},{student_id:'s2',status:'secure',vocabulary_id:'word2'}]
};
const now=new Date('2026-11-13T12:00:00Z');
test('all classes counts overlapping students once',()=>{
 const a=calculateVocabularyUsage(data,{days:0,now});
 assert.equal(a.overview.studentCount,3);
 assert.equal(a.overview.attempts,3);
 assert.equal(a.overview.seconds,60);
 assert.equal(a.overview.wordsLearning,2);
 assert.equal(a.overview.wordsSecure,1);
});
test('date period changes activity but current mastered stays constant',()=>{
 const a=calculateVocabularyUsage(data,{days:7,now});
 assert.equal(a.overview.attempts,2);
 assert.equal(a.overview.studentCount,3);
 assert.equal(a.overview.wordsLearning,2);
 assert.equal(a.overview.wordsSecure,1);
 assert.equal(a.overview.activeStudents,2);
});
test('class filter hides other class students and refuses foreign student details',()=>{
 const a=calculateVocabularyUsage(data,{days:0,now,classId:'c1',studentId:'s3'});
 assert.equal(a.overview.studentCount,2);
 assert.equal(a.student,null);
 assert.equal(a.overview.attempts,2);
});
test('render escapes student names, offers real actions and no demo metrics',()=>{
 const root=usageUiFixture([]).root;
 renderVocabularyStaffUsage(root,{...data,profiles:[{id:'s1',display_name:'<script>danger</script>'}]},{now});
 assert.doesNotMatch(root.innerHTML,/<script>/);
 assert.match(root.innerHTML,/&lt;script&gt;/);
 assert.match(root.innerHTML,/data-action="staff-usage-class"/);
 assert.match(root.innerHTML,/data-action="staff-usage-select-class"/);
 assert.match(root.innerHTML,/data-action="staff-usage-search"/);
 assert.match(root.innerHTML,/data-vocab-usage-student-row/);
 assert.match(root.innerHTML,/Words in progress/);
 assert.match(root.innerHTML,/Words secure/);
 assert.doesNotMatch(root.innerHTML,/Words mastered/);
 assert.match(root.innerHTML,/data-action="staff-usage-student"/);
 assert.match(root.innerHTML,/data-action="staff-usage-back"/);
 assert.doesNotMatch(root.innerHTML,/DEMONSTRATION DATA/);
});
test('admin view includes active users without a class',()=>{
 const a=calculateVocabularyUsage({...data,role:'admin',profiles:[...data.profiles,{id:'unassigned',display_name:'New Learner'}]},{days:30,now});
 assert.equal(a.overview.studentCount,4);
 assert.equal(a.overview.inactive,2);
});
test('teacher class permissions constrain the user and event query before loading',async()=>{
 const calls=[];
 const allClasses=[{id:'c1',class_name:'Owned',active:true},{id:'c2',class_name:'Not owned',active:true}];
 const allMemberships=[{class_id:'c1',student_id:'s1',ended_at:null},{class_id:'c2',student_id:'s2',ended_at:null}];
 const results={
  classes:allClasses,student_class_memberships:allMemberships,teacher_classes:[{teacher_id:'teacher1',class_id:'c1'}],
  profiles:[{id:'s1',role:'student',active:true,display_name:'One'},{id:'s2',role:'student',active:true,display_name:'Two'}],
  activity_events:[...data.events.map(e=>({...e,app_key:'vocabulary_paraphrase'})),{id:'boundary',user_id:'s1',app_key:'vocabulary_paraphrase',event_type:'question_attempt',occurred_at:'2026-10-14T12:00:00Z'},{id:'old',user_id:'s1',app_key:'vocabulary_paraphrase',event_type:'question_attempt',occurred_at:'2026-10-14T11:59:59Z'},{id:'irrelevant',user_id:'s1',app_key:'vocabulary_paraphrase',event_type:'page_view',occurred_at:'2026-11-10T00:00:00Z'},{id:'future',user_id:'s1',app_key:'vocabulary_paraphrase',event_type:'question_attempt',occurred_at:'2026-11-14T00:00:00Z'}],
  vocabulary_global_mastery:[]
 };
 const client={from(table){
  const filters=[];
  const builder={
   select(){return builder},eq(k,v){filters.push([k,'eq',v]);return builder},
   is(k,v){filters.push([k,'is',v]);return builder},
   in(k,vs){filters.push([k,'in',vs]);return builder},gte(k,v){filters.push([k,'gte',v]);return builder},lte(k,v){filters.push([k,'lte',v]);return builder},
   order(){return builder},
   range(from,to){
    calls.push({table,filters:[...filters]});
    const data=results[table].filter(row=>filters.every(([k,op,v])=>op==='eq'||op==='is'?row[k]===v:op==='gte'?Date.parse(row[k])>=Date.parse(v):op==='lte'?Date.parse(row[k])<=Date.parse(v):v.includes(row[k])));
    return Promise.resolve({data:data.slice(from,to+1),count:data.length,error:null});
   }
  };
  return builder;
 }};
 const loaded=await loadVocabularyStaffUsage(client,{id:'teacher1',role:'teacher'},{days:30,now});
 const historical=await loadVocabularyStaffUsage(client,{id:'teacher1',role:'teacher'},{days:0,now});
 assert.deepEqual(loaded.events.map(e=>e.id),['e1','e2','boundary']);
 assert.ok(historical.events.some(e=>e.id==='old'));
 for(const days of [7,30])assert.deepEqual(calculateVocabularyUsage(loaded,{days,now}),calculateVocabularyUsage(historical,{days,now}));
 assert.deepEqual(loaded.classes.map(row=>row.id),['c1']);
 assert.deepEqual(loaded.profiles.map(row=>row.id),['s1']);
 const eventCall=calls.find(row=>row.table==='activity_events');
 assert.ok(eventCall.filters.some(([k,op,v])=>k==='user_id'&&op==='in'&&v.length===1&&v[0]==='s1'));
 assert.ok(!calls.some(row=>row.table==='activity_events'&&row.filters.some(([k,op,v])=>k==='user_id'&&v.includes('s2'))));
});

test('seven-day chart partitions dates without duplicating attempts',()=>{
 const root=usageUiFixture([]).root;
 renderVocabularyStaffUsage(root,data,{days:7,now});
 const chart=root.innerHTML.match(/<div class="vocab-usage-chart"[\s\S]*?<\/div><\/article>/)?.[0] ?? '';
 assert.match(chart,/vocab-usage-bar/);
 // The fixture has two attempts in the selected week, not duplicated across buckets.
 assert.ok(chart.includes('>1</strong>'));
 assert.doesNotMatch(chart,/>2<\/strong>/);
});

test('existing Teacher Analytics loads names and data only from owned classes',async()=>{
 const calls=[];
 const fixtures={
  student_class_memberships:[{class_id:'c1',student_id:'s1',ended_at:null},{class_id:'c2',student_id:'s2',ended_at:null}],
  classes:[{id:'c1',class_name:'Owned',active:true},{id:'c2',class_name:'Unassigned',active:true}],
  vocabulary_items:[], vocabulary_unit_occurrences:[],
  teacher_classes:[{teacher_id:'t1',class_id:'c1'}],
  profiles:[{id:'s1',role:'student',active:true,display_name:'Owned learner'},{id:'s2',role:'student',active:true,display_name:'Other learner'}],
  vocabulary_global_mastery:[], vocabulary_unit_mastery:[], activity_events:[],
  vocabulary_merit_awards:[],vocabulary_missions:[]
 };
 const client={from(table){
   const filters=[];
   const b={select(){return b},eq(k,v){filters.push([k,'eq',v]);return b},
     in(k,v){filters.push([k,'in',v]);return b},gte(k,v){filters.push([k,'gte',v]);return b},
     order(){return b},range(from,to){
       calls.push({table,filters:[...filters]});
       const data=(fixtures[table]??[]).filter(row=>filters.every(([k,op,v])=>
         op==='eq'?row[k]===v:op==='in'?v.includes(row[k]):String(row[k])>=String(v)));
       return Promise.resolve({data:data.slice(from,to+1),count:data.length,error:null});
     }};
   return b;
 }};
 const result=await loadVocabularyTeacherData(client,{profile:{role:'teacher',id:'t1'},now:new Date('2026-11-13T00:00:00Z')});
 assert.deepEqual(result.classes.map(c=>c.id),['c1']);
 assert.deepEqual(result.classes[0].students.map(st=>[st.id,st.displayName]),[['s1','Owned learner']]);
 for(const table of ['profiles','vocabulary_global_mastery','vocabulary_unit_mastery','activity_events','vocabulary_missions','vocabulary_merit_awards']){
   const matches=calls.filter(call=>call.table===table);
   assert.ok(matches.length > 0, table);
   assert.ok(matches.every(call=>call.filters.some(([k,op,v])=>op==='in'&&Array.isArray(v)&&v.length===1&&v[0]==='s1')));
 }
});


test('class summary uses one selected class rather than school-wide class count',()=>{
 const root=usageUiFixture([]).root;
 renderVocabularyStaffUsage(root,{...data,role:'admin'},{days:7,classId:'c1',now});
 assert.match(root.innerHTML,/1<\/strong><span><b>Selected class<\/b>/);
 assert.doesNotMatch(root.innerHTML,/2<\/strong><span><b>Active classes/);
 const selected=calculateVocabularyUsage(data,{days:7,classId:'c1',now});
 assert.equal(selected.overview.studentCount,2);
 assert.equal(selected.overview.wordsLearning,2);
 assert.equal(selected.overview.wordsSecure,1);
});
test('student activity offers filtered paginated views without an enormous expanded list',()=>{
 const root=usageUiFixture([]).root;
 renderVocabularyStaffUsage(root,data,{days:7,classId:'c2',now});
 assert.match(root.innerHTML,/data-action="staff-usage-view"/);
 assert.match(root.innerHTML,/data-value="active"/);
 assert.match(root.innerHTML,/data-value="inactive"/);
 assert.match(root.innerHTML,/data-value="all"/);
 assert.match(root.innerHTML,/data-action="staff-usage-more-students"/);
 assert.match(root.innerHTML,/data-usage-empty hidden/);
 assert.doesNotMatch(root.innerHTML,/data-usage-inactive/);
 updateVocabularyUsageStudentRows(root,{view:'inactive'});
 assert.match(root.innerHTML,/data-activity="inactive"/);
});
test('building and secure are learning evidence, not mastered',()=>{
 const a=calculateVocabularyUsage(data,{days:7,now});
 assert.equal(a.overview.wordsLearning,2);
 assert.equal(a.overview.wordsSecure,1);
 assert.equal(a.students.find(x=>x.id==='s1').wordsLearning,1);
 assert.equal(a.students.find(x=>x.id==='s1').wordsSecure,0);
 assert.equal(a.students.find(x=>x.id==='s2').wordsSecure,1);
});

test('polished insight copy preserves scope, meaning and date window',()=>{
 const root=usageUiFixture([]).root;
 renderVocabularyStaffUsage(root,{...data,role:'admin'},{days:30,now});
 assert.match(root.innerHTML,/Participation and progress/);
 assert.match(root.innerHTML,/Words in progress/);
 assert.match(root.innerHTML,/Building or secure/);
 assert.match(root.innerHTML,/Current status/);
 assert.match(root.innerHTML,/all recorded activity|selected reporting period/i);
 assert.match(root.innerHTML,/seven date ranges · 30 calendar days through today/);
 assert.match(root.innerHTML,/Peak ·/);
 assert.match(root.innerHTML,/About these figures/);
 assert.match(root.innerHTML,/data-action="staff-usage-days"/);
 assert.match(root.innerHTML,/data-action="staff-usage-select-class"/);
 assert.match(root.innerHTML,/data-action="staff-usage-student"/);
});
test('seven-day copy accurately describes daily bars',()=>{
 const root=usageUiFixture([]).root;
 renderVocabularyStaffUsage(root,data,{days:7,now});
 assert.match(root.innerHTML,/Daily question attempts/);
 assert.match(root.innerHTML,/Question submissions/);
});

test('class chooser is compact but all classes remain accessible',()=>{
 const root=usageUiFixture([]).root;
 const classes=Array.from({length:16},(_,i)=>({id:'class'+i,class_name:'G'+(9+i%3)+' ESL '+(i+1)}));
 renderVocabularyStaffUsage(root,{...data,classes,role:'admin'},{days:30,now});
 assert.equal((root.innerHTML.match(/data-action="staff-usage-class"/g)||[]).length,16);
 assert.match(root.innerHTML,/Show all 16 classes/);
 assert.match(root.innerHTML,/data-action="staff-usage-toggle-classes"/);
 assert.match(root.innerHTML,/data-class-extra hidden/);
 assert.doesNotMatch(root.innerHTML,/vocab-usage-more-classes/);
 assert.match(root.innerHTML,/vocab-usage-class-grid/);
 assert.equal((root.innerHTML.match(/class="vocab-usage-class-grid"/g)||[]).length,1);
 assert.match(root.innerHTML,/data-action="staff-usage-select-class"/);
});
test('compact insight labels retain accurate time and status meaning',()=>{
 const root=usageUiFixture([]).root;
 renderVocabularyStaffUsage(root,data,{days:7,now});
 assert.match(root.innerHTML,/Not yet practising/);
 assert.match(root.innerHTML,/In this period/);
 assert.match(root.innerHTML,/Words in progress/);
 assert.match(root.innerHTML,/Building or secure/);
 assert.match(root.innerHTML,/Words secure/);
 assert.match(root.innerHTML,/Current status/);
 assert.match(root.innerHTML,/About these figures/);
});

function usageUiFixture(activities) {
 const buttons=['active','inactive','all'].map(value=>({dataset:{value},classList:{toggle(k,v){this.selected=v;}},setAttribute(k,v){this[k]=v;}}));
 const counter={textContent:''},more={hidden:true,textContent:''},empty={hidden:true},body={innerHTML:''};
 const panel={dataset:{},querySelectorAll(selector){return selector==='[data-action="staff-usage-view"]'?buttons:[];},querySelector(selector){return selector==='tbody'?body:selector==='[data-usage-search-count]'?counter:selector==='[data-action="staff-usage-more-students"]'?more:selector==='[data-usage-empty]'?empty:null;}};
 let html='';
 const root={get innerHTML(){const start=html.indexOf('<tbody>'),end=html.indexOf('</tbody>');return start<0||end<0?html:html.slice(0,start+7)+body.innerHTML+html.slice(end);},set innerHTML(value){html=value;body.innerHTML='';panel.dataset={};},querySelector(sel){return sel==='[data-staff-usage]'?panel:null;}};
 if(activities.length)renderVocabularyStaffUsage(root,{role:'teacher',classes:[],memberships:[],mastery:[],profiles:activities.map(([name],i)=>({id:'s'+i,display_name:name})),events:activities.flatMap(([,activity],i)=>activity==='active'?[{user_id:'s'+i,event_type:'question_attempt',occurred_at:now.toISOString()}]:[])},{now});
 return {root,body,buttons,counter,more,get rows(){return [...body.innerHTML.matchAll(/<tr data-vocab-usage-student-row[^>]*>/g)];}};
}
test('student views display just ten rows, with load-more revealing the next ten',()=>{
 const fixture=usageUiFixture([...Array.from({length:43},(_,i)=>['active'+i,'active']),...Array.from({length:226},(_,i)=>['inactive'+i,'inactive'])]);
 updateVocabularyUsageStudentRows(fixture.root);
 assert.equal(fixture.rows.length,10);
 assert.equal(fixture.more.hidden,false);
 assert.equal(fixture.counter.textContent,'Showing 10 of 43 students');
 updateVocabularyUsageStudentRows(fixture.root,{more:true});
 assert.equal(fixture.rows.length,20);
 updateVocabularyUsageStudentRows(fixture.root,{view:'inactive'});
 assert.equal(fixture.rows.length,10);
 assert.equal(fixture.counter.textContent,'Showing 10 of 226 students');
 updateVocabularyUsageStudentRows(fixture.root,{view:'all'});
 assert.equal(fixture.rows.length,10);
 assert.equal(fixture.counter.textContent,'Showing 10 of 269 students');
});
test('search matches students beyond first ten and handles empty results',()=>{
 const fixture=usageUiFixture(Array.from({length:269},(_,i)=>[i===256?'find this student':'learner '+i,i%3===0?'active':'inactive']));
 updateVocabularyUsageStudentRows(fixture.root,{view:'all',query:'find this student'});
 assert.equal(fixture.rows.length,1);
 assert.match(fixture.body.innerHTML,/find this student/);
 assert.match(fixture.body.innerHTML,/data-student-number>1<\/td>/);
 assert.equal(fixture.more.hidden,true);
 updateVocabularyUsageStudentRows(fixture.root,{query:'not present'});
 assert.equal(fixture.rows.length,0);
 assert.match(fixture.counter.textContent,/No students match/);
});

test('chart labels include complete date ranges through the current China calendar day',()=>{
 const root=usageUiFixture([]).root;
 const now=new Date('2026-12-09T17:00:00Z');
 const model={...data,events:[{user_id:'s1',event_type:'question_attempt',occurred_at:'2026-12-09T16:30:00Z'}]};
 for(const days of [0,30,7]){
   renderVocabularyStaffUsage(root,model,{days,now});
   assert.match(root.innerHTML,/Question submissions · China time/);
   assert.match(root.innerHTML,days===7?/10 Dec <span class="vocab-usage-today">Today included/:/6–10 Dec <span class="vocab-usage-today">Today included/);
   assert.match(root.innerHTML,days===7?/title="10 Dec: 1 attempts"/:/title="6–10 Dec: 1 attempts"/);
 }
 assert.equal(calculateVocabularyUsage(model,{days:7,now}).daily[0].day,'2026-12-10');
});
test('legacy aggregate snapshots explicitly retain UTC labels until migration',()=>{
 const root=usageUiFixture([]).root;
 renderVocabularyStaffUsage(root,{...data,totals:[],daily:[]},{days:7,now:new Date('2026-12-09T17:00:00Z')});
 assert.match(root.innerHTML,/Question submissions · UTC/);
 assert.match(root.innerHTML,/9 Dec <span class="vocab-usage-today">Today included/);
});
