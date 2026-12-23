import { escapeHtml } from '../views/html.js';
import { fetchAllRows, fetchAllRowsForIds } from './teacher-paging.js?v=bounded-reporting-pages-v1';

const APP='vocabulary_paraphrase';
const DAY_MS=86400000;
const validDays=new Set([7,30,0]);
const number = value => Math.max(0,Number(value)||0).toLocaleString('en-GB');
const dateKey = date => new Date(date).toISOString().slice(0,10);
const schoolDateKey=date=>dateKey(new Date(new Date(date).getTime()+8*3600000));
const usageTimeZone=data=>data.totals&&data.dateTimeZone!=='Asia/Shanghai'?'UTC':'Asia/Shanghai';
const formatDuration = seconds => {
  const minutes=Math.floor(Math.max(0,Number(seconds)||0)/60);
  const hours=Math.floor(minutes/60);
  return hours ? hours+'h '+String(minutes%60).padStart(2,'0')+'m' : minutes+'m';
};
function uniqueIds(rows,key) {return [...new Set(rows.map(row=>row[key]).filter(Boolean))];}
function scopeClassRows(classes,memberships,teacherAssignments,profile) {
  if(profile.role==='admin')return classes;
  const allowed=new Set(teacherAssignments.filter(row=>row.teacher_id===profile.id).map(row=>row.class_id));
  return classes.filter(row=>allowed.has(row.id));
}
export async function loadVocabularyStaffUsage(client,profile,{scope=profile?.role==='admin'?'all':'mine',days=0,now=new Date(),summaryResult}={}) {
  if(!client || !profile?.id || profile.active===false || profile.must_change_password || !['teacher','admin'].includes(profile.role))throw Error('Staff authorisation required.');
  const all=profile.role==='admin'&&scope==='all';
  if(typeof client.rpc==='function'){
    const {data,error}=summaryResult??await client.rpc('vocabulary_usage_summary',{p_assigned_only:!all,p_as_of:new Date(now).toISOString()});
    if(!error){
      if(!data || !Array.isArray(data.totals) || !Array.isArray(data.daily))throw Error('Invalid vocabulary reporting summary.');
      return data;
    }
    // Existing deployments can serve the previous reader until the migration is installed.
    if(!['PGRST202','42883'].includes(error.code))throw Object.assign(Error('Unable to load vocabulary usage.'),{code:error.code});
  }
  const scopedProfile={...profile,role:all?'admin':'teacher'};
  const [classRows,membershipRows,assignments]=await Promise.all([
    fetchAllRows(()=>client.from('classes').select('id,class_name,active',{count:'exact'}).eq('active',true).order('id'),{label:'classes'}),
    fetchAllRows(()=>client.from('student_class_memberships').select('class_id,student_id,ended_at',{count:'exact'}).is('ended_at',null).order('class_id').order('student_id'),{label:'class memberships'}),
    all?Promise.resolve([]):
      fetchAllRows(()=>client.from('teacher_classes').select('teacher_id,class_id',{count:'exact'}).eq('teacher_id',profile.id).order('class_id'),{label:'teacher assignments'})
  ]);
  // Scope data before the student/event queries, never after the events have been fetched.
  const classes=scopeClassRows(classRows,membershipRows,assignments,scopedProfile);
  const permittedClassIds=new Set(classes.map(row=>row.id));
  const memberships=membershipRows.filter(row=>permittedClassIds.has(row.class_id));
  const permittedIds=uniqueIds(memberships,'student_id');
  const profiles=all
    ?await fetchAllRows(()=>client.from('profiles').select('id,display_name,role,active',{count:'exact'}).eq('role','student').eq('active',true).order('id'),{label:'student profiles'})
    :await fetchAllRowsForIds(permittedIds,ids=>client.from('profiles').select('id,display_name,role,active',{count:'exact'}).in('id',ids).eq('role','student').eq('active',true).order('id'),{label:'assigned class students'});
  const studentIds=uniqueIds(profiles,'id');
  const end=new Date(now).toISOString();
  const windowDays=Number(days)===0?0:30;
  const start=windowDays?new Date(new Date(now).getTime()-windowDays*DAY_MS).toISOString():null;
  const [events,mastery]=await Promise.all([
    fetchAllRowsForIds(studentIds,ids=>{
      let query=client.from('activity_events').select('id,user_id,event_type,occurred_at,active_seconds',{count:'exact'})
        .eq('app_key',APP).in('user_id',ids).in('event_type',['question_attempt','active_time']).lte('occurred_at',end);
      if(start)query=query.gte('occurred_at',start);
      return query.order('occurred_at').order('id');
    },{label:'Vocabulary activity'}),
    fetchAllRowsForIds(studentIds,ids=>client.from('vocabulary_global_mastery')
      .select('student_id,vocabulary_id,status',{count:'exact'})
      .in('student_id',ids).in('status',['building','secure']).order('student_id').order('vocabulary_id'),{label:'Vocabulary mastery'})
  ]);
  return {role:scopedProfile.role,classes,profiles,memberships,events,mastery,windowDays,asOf:end};
}
function buildVocabularyUsage(data,{days=30,classId='all',now=new Date()}={}) {
  const dayCount=validDays.has(Number(days))?Number(days):30;
  const classes=data.classes??[];
  const chosenClass=classes.find(row=>row.id===classId)??null;
  const classStudents=new Set((data.memberships??[]).filter(row=>row.class_id===chosenClass?.id).map(row=>row.student_id));
  const scoped=(data.profiles??[]).filter(row=>!chosenClass||classStudents.has(row.id));
  const ending=new Date(now).getTime();
  const since=dayCount ? ending-dayCount*DAY_MS : -Infinity;
  const students=new Map(scoped.map(row=>[row.id,{
    id:row.id,name:row.display_name||'Unnamed student',attempts:0,seconds:0,
    lastActive:null,activeDays:new Set(),wordsLearning:row.wordsLearning??0,wordsSecure:row.wordsSecure??0
  }]));
  // Current global status is not the same as complete five-stage mastery.
  for(const row of data.mastery??[])if(students.has(row.student_id)) {
    const student=students.get(row.student_id);
    if(row.status==='building'||row.status==='secure') student.wordsLearning++;
    if(row.status==='secure') student.wordsSecure++;
  }
  const daily=new Map();
  for(const row of data.events??[]) {
    const user=students.get(row.user_id);
    if(!user)continue;
    const stamp=new Date(row.occurred_at);
    if(!Number.isFinite(stamp.getTime())||stamp.getTime()<since||stamp.getTime()>ending)continue;
    const day=schoolDateKey(stamp);
    const isAttempt=row.event_type==='question_attempt';
    const activeSeconds=row.event_type==='active_time'?Math.max(0,Number(row.active_seconds)||0):0;
    if(!isAttempt&&!activeSeconds)continue;
    user.attempts+=isAttempt?1:0;
    user.seconds+=activeSeconds;
    user.activeDays.add(day);
    if(!user.lastActive||stamp>new Date(user.lastActive))user.lastActive=row.occurred_at;
    const bucket=daily.get(day)??{day,attempts:0,seconds:0,users:new Set()};
    bucket.attempts+=isAttempt?1:0;
    bucket.seconds+=activeSeconds;
    bucket.users.add(user.id);
    daily.set(day,bucket);
  }
  for(const [period,id,attempts,seconds,activeDays,lastActive] of data.totals??[]){
    if(period===dayCount&&students.has(id))Object.assign(students.get(id),{attempts,seconds,activeDays,lastActive});
  }
  const studentRows=[...students.values()].map(row=>({...row,activeDays:row.activeDays.size??row.activeDays}));
  studentRows.sort((a,b)=>b.attempts-a.attempts||b.seconds-a.seconds||a.name.localeCompare(b.name));
  const activeStudents=studentRows.filter(row=>row.lastActive!==null).length;
  const overview={
    studentCount:studentRows.length,activeStudents,
    attempts:studentRows.reduce((n,row)=>n+row.attempts,0),
    seconds:studentRows.reduce((n,row)=>n+row.seconds,0),
    wordsLearning:studentRows.reduce((n,row)=>n+row.wordsLearning,0),
    wordsSecure:studentRows.reduce((n,row)=>n+row.wordsSecure,0),
    inactive:studentRows.length-activeStudents
  };
  const dailyRows=data.totals ? data.daily.filter(row=>row[0]===dayCount&&row[1]===(chosenClass?.id??null))
    .map(([, ,day,attempts,seconds,activeStudents])=>({day,attempts,seconds,activeStudents})) : [...daily.values()].sort((a,b)=>a.day.localeCompare(b.day))
    .map(row=>({day:row.day,attempts:row.attempts,seconds:row.seconds,activeStudents:row.users.size}));
  return {days:dayCount,classId:chosenClass?.id??'all',className:chosenClass?.class_name??null,
    role:data.role,classes,overview,students:studentRows,daily:dailyRows,student:null};
}
const usageModels=new WeakMap();
export function calculateVocabularyUsage(data,{days=30,classId='all',studentId=null,now=new Date()}={}){
  let models=usageModels.get(data);
  if(!models){models=new Map();usageModels.set(data,models);}
  const key=JSON.stringify([days,classId,new Date(now).getTime()]);
  let model=models.get(key);
  if(!model){
    model=buildVocabularyUsage(data,{days,classId,now});
    if(models.size>=12)models.delete(models.keys().next().value);
    models.set(key,model);
  }
  return studentId?{...model,student:model.students.find(row=>row.id===studentId)??null}:model;
}
function metric(title,value,caption,tone) {
  return '<article class="vocab-usage-metric" data-tone="'+tone+'"><span class="vocab-usage-metric__label">'+escapeHtml(title)+'</span><strong class="vocab-usage-metric__value">'+escapeHtml(value)+'</strong><small class="vocab-usage-metric__caption">'+escapeHtml(caption)+'</small></article>';
}
function heading(text,sub) {return '<div class="vocab-usage-heading"><h2>'+escapeHtml(text)+'</h2><p>'+escapeHtml(sub)+'</p></div>';}
function action(text,kind,value,selected=false) {
  return '<button type="button" class="vocab-usage-pill'+(selected?' is-selected':'')+'" data-action="'+kind+'" data-value="'+escapeHtml(value)+'" aria-pressed="'+String(selected)+'">'+escapeHtml(text)+'</button>';
}
function dailyChart(daily,days,now=new Date(),zone='Asia/Shanghai') {
  // Seven contiguous buckets spanning the last 7 or 30 calendar days (also for All time).
  const windowDays=days===7?7:30;
  const today=new Date((zone==='Asia/Shanghai'?schoolDateKey(now):dateKey(now))+'T00:00:00.000Z');
  const buckets=Array.from({length:7},(_,i)=>{
    const startOffset=Math.floor(i*windowDays/7);
    const endOffset=Math.floor((i+1)*windowDays/7);
    const from=new Date(today.getTime()-(windowDays-1-startOffset)*DAY_MS);
    const to=new Date(today.getTime()-(windowDays-1-endOffset)*DAY_MS);
    const rows=daily.filter(row=>row.day>=dateKey(from)&&row.day<dateKey(to));
    const label=date=>date.toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
    const last=new Date(to.getTime()-DAY_MS);
    const range=days===7?label(from):from.getUTCMonth()===last.getUTCMonth()?from.getUTCDate()+'–'+label(last):label(from)+'–'+label(last);
    return {label:range,range,current:i===6,
      attempts:rows.reduce((n,row)=>n+row.attempts,0)};
  });
  const max=Math.max(1,...buckets.map(row=>row.attempts));
  const peak=buckets.reduce((best,row)=>row.attempts>best.attempts?row:best,buckets[0]);
  const lead='<div class="vocab-usage-chart-meta"><span>Question submissions · '+escapeHtml(zone==='Asia/Shanghai'?'China time':'UTC')+'</span><strong>'+(peak.attempts?('Peak · '+escapeHtml(peak.range)+' · '+number(peak.attempts)):'No attempts recorded')+'</strong></div>';
  return lead+'<div class="vocab-usage-chart" role="img" aria-label="Question attempts in seven consecutive time buckets">'+
    buckets.map(row=>'<div class="vocab-usage-bar'+(row.attempts?'':' is-empty')+'" title="'+escapeHtml(row.range)+': '+number(row.attempts)+' attempts"><strong>'+number(row.attempts)+'</strong><span class="vocab-usage-bar__track"><i style="height:'+Math.round(row.attempts/max*100)+'%"></i></span><small>'+escapeHtml(row.label)+(row.current?' <span class="vocab-usage-today">Today included</span>':'')+'</small></div>').join('')+'</div>';
}
const usageRowModels=new WeakMap();
const tableRow=(s,index,embedded)=>'<tr data-vocab-usage-student-row data-activity="'+(s.lastActive===null?'inactive':'active')+'" data-name="'+escapeHtml(s.name.toLowerCase())+'"><td class="vocab-student-number" data-student-number>'+(index+1)+'</td><td><button class="vocab-usage-student-link" data-action="'+(embedded?'staff-usage-open-student':'staff-usage-student')+'" data-value="'+escapeHtml(s.id)+'">'+escapeHtml(s.name)+'</button>'+(embedded?' <button type="button" class="vu-row-spotlight" data-action="staff-usage-student" data-value="'+escapeHtml(s.id)+'" aria-label="Spotlight: '+escapeHtml(s.name)+'">Spotlight</button>':'')+'</td>'+
    '<td>'+number(s.attempts)+'</td><td>'+formatDuration(s.seconds)+'</td><td>'+number(s.wordsLearning)+'</td><td>'+number(s.wordsSecure)+'</td><td>'+
    escapeHtml(s.lastActive?new Date(s.lastActive).toLocaleDateString('en-GB',{day:'numeric',month:'short'}):'No recorded practice')+'</td></tr>';

function renderSpotlight(student){
  const spotlightIcon=path=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+path+'</svg>';
  return student?'<section class="vocab-usage-detail" aria-label="Individual vocabulary activity"><header class="vu-spotlight-header"><span class="vu-spotlight-avatar" aria-hidden="true">'+escapeHtml(student.name.trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]||'').join('').toUpperCase())+'</span><div class="vu-spotlight-identity"><h3>'+escapeHtml(student.name)+'</h3><span>Individual vocabulary activity</span></div><button type="button" class="vu-spotlight-close" data-action="staff-usage-student" data-value="" aria-label="Close detail">'+spotlightIcon('<path d="m6 6 12 12M18 6 6 18"/>')+'</button></header><dl class="vu-spotlight-stats">'+[
    ['Attempts',number(student.attempts),'blue','<path d="m4 4 7 17 2-8 8-2L4 4zM14 14l5 5"/>'],
    ['Practice time',formatDuration(student.seconds),'blue','<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'],
    ['In progress',number(student.wordsLearning),'amber','<path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14"/>'],
    ['Words secure',number(student.wordsSecure),'green','<path d="m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6zM8 12l3 3 5-6"/>'],
    ['Active days',number(student.activeDays),'blue','<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M8 14h2M14 14h2M8 17h2"/>']
  ].map(([label,value,tone,icon])=>'<div class="vu-spotlight-stat" data-tone="'+tone+'">'+spotlightIcon(icon)+'<dt>'+label+'</dt><dd>'+escapeHtml(String(value))+'</dd></div>').join('')+'</dl><p class="vu-spotlight-note">'+spotlightIcon('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>')+'<span>Usage evidence only — not an English attainment grade. Practice time is an estimate.</span></p></section>':'';
}

export function renderVocabularyStaffUsage(root,model,{days=30,classId='all',studentId=null,now=new Date(),embedded=false}={}) {
  const usage=calculateVocabularyUsage(model,{days,classId,studentId,now});
  const {overview,student}=usage;
  const labels=usage.role==='admin'?['School-wide usage','Vocabulary activity across active student accounts']:['My classes · usage','Vocabulary activity in your assigned classes'];
  const options=[['7','7 days'],['30','30 days'],['0','All recorded']].map(([value,label])=>action(label,'staff-usage-days',value,usage.days===Number(value))).join('');
  const classOptions='<select class="vocab-usage-class-select" data-action="staff-usage-select-class" aria-label="Select a class">'+
    '<option value="all"'+(usage.classId==='all'?' selected':'')+'>'+(usage.role==='admin'?'All students':'All my classes')+'</option>'+
    usage.classes.map(row=>'<option value="'+escapeHtml(row.id)+'"'+(row.id===usage.classId?' selected':'')+'>'+escapeHtml(row.class_name)+'</option>').join('')+
    '</select>';
  const summary=metric('Students',number(overview.studentCount),'Active accounts in this view','blue')+
    metric('Practising',number(overview.activeStudents),'Students active in this period','green')+
    metric('Question attempts',number(overview.attempts),'All attempts, including retries','violet')+
    metric('Recorded time',formatDuration(overview.seconds),'Legacy practice time estimate','orange');
  // A short first scan, with the full class list available on demand.
  const classCounts=new Map(),visibleIds=new Set(usage.students.map(s=>s.id));
  if(usage.classId==='all')for(const m of model.memberships??[]){if(!visibleIds.has(m.student_id))continue;const ids=classCounts.get(m.class_id)??new Set();ids.add(m.student_id);classCounts.set(m.class_id,ids);}
  const classCards=usage.classId==='all' ? usage.classes.map(row=>{
    const inClass=classCounts.get(row.id)??new Set();
    return '<button type="button" class="vocab-usage-class" data-action="staff-usage-class" data-value="'+escapeHtml(row.id)+'"><strong>'+escapeHtml(row.class_name)+'</strong><span>'+number(inClass.size)+' students</span><small aria-hidden="true">→</small></button>';
  }):[];
  const classGrid=classCards.map((html,index)=>index<8?html:html.replace('class="vocab-usage-class"','class="vocab-usage-class" data-class-extra hidden')).join('');
  const activeRows=usage.students.filter(s=>s.lastActive!==null);
  const inactiveRows=usage.students.filter(s=>s.lastActive===null);
  const tableHead='<thead><tr><th class="vocab-student-number">#</th><th>Student</th><th>Attempts</th><th>Time · est.</th><th>Words in progress</th><th>Words secure</th><th>Last active</th></tr></thead>';
  const studentTable='<div class="vocab-usage-tablewrap"><table>'+tableHead+'<tbody>'+
    ''+'</tbody></table></div>';
  const studentTabs='<div class="vocab-usage-student-tabs" role="group" aria-label="Student activity filter">'+
    '<button type="button" data-action="staff-usage-view" data-value="active" class="vocab-usage-tab is-selected" aria-pressed="true">Practised <span>'+number(activeRows.length)+'</span></button>'+
    '<button type="button" data-action="staff-usage-view" data-value="inactive" class="vocab-usage-tab" aria-pressed="false">Not yet active <span>'+number(inactiveRows.length)+'</span></button>'+
    '<button type="button" data-action="staff-usage-view" data-value="all" class="vocab-usage-tab" aria-pressed="false">All students <span>'+number(usage.students.length)+'</span></button></div>';
  root.innerHTML='<section class="vocab-shell vocab-usage-shell" data-staff-usage>'+
    (embedded?'':'<header class="vocab-topbar"><button type="button" class="vocab-back" data-action="staff-usage-back">← Teacher analytics</button>'+
    '<span>'+escapeHtml(usage.role==='admin'?'Admin overview':'Teacher overview')+'</span></header>')+
    '<section class="vocab-usage-hero"><span>VOCABULARY · LEARNING ACTIVITY</span><h1>'+escapeHtml(labels[0])+'</h1><p>'+escapeHtml(labels[1])+'</p></section>'+
    '<div class="vocab-usage-controls" aria-label="Usage filters"><div><strong>Reporting period</strong><div class="vocab-usage-pills" role="group" aria-label="Reporting period">'+options+'</div></div>'+
    '<div><strong>Class</strong><div class="vocab-usage-pills">'+classOptions+'</div></div></div>'+
    '<section class="vocab-usage-metrics" aria-label="Recorded usage summary">'+summary+'</section>'+
    '<section class="vocab-usage-panels"><article class="vocab-usage-panel vocab-usage-panel--chart">'+heading('Practice over time',usage.days===0?'Last 30 calendar days through today · summary cards include all recorded activity':usage.days===7?'Daily question attempts · 7 calendar days through today':'Question attempts in seven date ranges · 30 calendar days through today')+
    dailyChart(usage.daily,usage.days,now,usageTimeZone(model))+'</article><article class="vocab-usage-panel">'+
    heading('At a glance','Participation and progress')+
    '<div class="vocab-usage-facts"><div class="vocab-usage-fact" title="No question attempts or recorded active time in the selected period"><strong>'+number(overview.inactive)+'</strong><span><b>Not yet practising</b><small>In this period</small></span></div>'+
    '<div class="vocab-usage-fact" title="Current building or secure vocabulary records"><strong>'+number(overview.wordsLearning)+'</strong><span><b>Words in progress</b><small>Building or secure</small></span></div>'+
    '<div class="vocab-usage-fact" title="Vocabulary records currently marked secure"><strong>'+number(overview.wordsSecure)+'</strong><span><b>Words secure</b><small>Current status</small></span></div>'+
    '<div class="vocab-usage-fact" title="Number of classes in the current selection"><strong>'+(usage.classId==='all'?number(usage.classes.length):'1')+'</strong><span><b>'+(usage.classId==='all'?(usage.role==='admin'?'Active classes':'Assigned classes'):'Selected class')+'</b><small>'+(usage.classId==='all'?'In this view':'Current filter')+'</small></span></div></div></article></section>'+
    (classCards.length?'<section class="vocab-usage-classes">'+heading('Choose a class','Select a class to view its students')+
      '<div class="vocab-usage-class-grid" data-usage-class-grid>'+classGrid+'</div>'+
      (classCards.length>8?'<button type="button" class="vocab-usage-class-toggle" data-action="staff-usage-toggle-classes" aria-expanded="false" data-total="'+number(classCards.length)+'">Show all '+number(classCards.length)+' classes <span aria-hidden="true">⌄</span></button>':'')+'</section>':'')+
    '<section class="vocab-usage-panel vocab-usage-people">'+heading('Student activity','Select a student to see their recorded practice and progress')+
    '<div class="vocab-usage-search"><label for="vocab-usage-search">Find a student</label><input id="vocab-usage-search" type="search" data-action="staff-usage-search" placeholder="Search any student in this view…" autocomplete="off"></div>'+
    '<div data-usage-spotlight>'+renderSpotlight(student)+'</div>'+studentTabs+
    '<div class="vocab-usage-student-list-head"><span data-usage-search-count role="status" aria-live="polite"></span></div>'+
    studentTable+'<p class="vocab-usage-no-results" data-usage-empty hidden>No students match this search and filter.</p>'+
    '<div class="vocab-usage-student-footer"><button type="button" class="vocab-usage-more-students" data-action="staff-usage-more-students" hidden>Show next 10 students</button></div></section>'+
    '<details class="vocab-usage-foot"><summary>About these figures</summary><p>Date buckets use '+escapeHtml(usageTimeZone(model)==='Asia/Shanghai'?'China time (Asia/Shanghai)':'UTC until the reporting migration is deployed')+'. Today is incomplete. Summary totals retain their existing reporting windows. Activity totals use the selected reporting period; question attempts include retries, and recorded time may omit short intervals. Vocabulary statuses describe current learning evidence, independent of the date filter—not attainment grades. Students belonging to more than one class are counted once in combined totals.</p></details></section>';
  const panel=root.querySelector('[data-staff-usage]');
  panel.dataset.embedded=String(embedded);
  usageRowModels.set(panel,usage.students);
  updateVocabularyUsageStudentRows(root);
}
export function updateVocabularyUsageSpotlight(root,studentId){
  const panel=root.querySelector('[data-staff-usage]');
  const mount=panel?.querySelector('[data-usage-spotlight]');
  if(!mount)return;
  const student=usageRowModels.get(panel)?.find(row=>row.id===studentId);
  mount.innerHTML=renderSpotlight(student);
}

export function updateVocabularyUsageStudentRows(root,{view=null,query=null,more=false}={}) {
  const panel=root?.querySelector?.('[data-staff-usage]');
  if(!panel)return;
  const state=panel.dataset;
  const allowedViews=new Set(['active','inactive','all']);
  if(view!==null){state.studentView=allowedViews.has(view)?view:'active';state.studentLimit='10';}
  if(!allowedViews.has(state.studentView))state.studentView='active';
  if(query!==null){state.studentQuery=String(query).trim().toLowerCase();state.studentLimit='10';}
  const limit=Math.max(10,Number(state.studentLimit)||10);
  if(more)state.studentLimit=String(limit+10);
  const activeLimit=more?limit+10:limit;
  const q=state.studentQuery??'';
  const students=usageRowModels.get(panel)??[];
  const matches=students.filter(row=>(state.studentView==='all'||(row.lastActive===null?'inactive':'active')===state.studentView)&&row.name.toLowerCase().includes(q));
  const matched=matches.length,shown=Math.min(activeLimit,matched);
  const body=panel.querySelector('tbody');
  if(body)body.innerHTML=matches.slice(0,shown).map((s,i)=>tableRow(s,i,state.embedded==='true')).join('');
  for(const tab of panel.querySelectorAll('[data-action="staff-usage-view"]')){
    const selected=tab.dataset.value===state.studentView;
    tab.classList.toggle('is-selected',selected);
    tab.setAttribute('aria-pressed',String(selected));
  }
  const counter=panel.querySelector('[data-usage-search-count]');
  if(counter)counter.textContent=matched?('Showing '+shown+' of '+matched+' students'):'No students match these filters';
  const empty=panel.querySelector('[data-usage-empty]');
  if(empty)empty.hidden=matched!==0;
  const next=panel.querySelector('[data-action="staff-usage-more-students"]');
  if(next){
    next.hidden=shown>=matched;
    next.textContent='Show next '+Math.min(10,matched-shown)+' students';
  }
}