import { renderClassIntelligence } from '../reporting/class-intelligence.js?v=phase3b-v1-ux-v1-phase3c-v1-homework-ux-v1';
import { renderStudentIntelligence, renderStudentEvidenceNotes } from '../reporting/student-intelligence.js?v=student-analytics-design-v1-premium-ui-v1-uk-date-v1-declutter-v1-stable-filters-v1-phase3a-v1-phase3c-v2';
import { PATHS } from '../reporting/activity-checker.js?v=adaptive-v3-2c-v1';
import { escapeHtml as h } from './html.js';
import { buildClassOverview } from '../reporting/student-progress-overview.js?v=class-teacher-names-v1';
import { lifetimePracticeStatus, compareLifetimePractice } from '../reporting/lifetime-practice.js?v=last-practice-v1';
import { schoolDay, SCHOOL_TIME_ZONE, timestampOf } from '../reporting/periods.js';

const displayDay = (day, full=false) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day??'')); return m ? `${m[3]}/${m[2]}${full?'/'+m[1]:''}` : '—'; };
const labels = { vocabulary_paraphrase:'Vocabulary & Paraphrase Builder', email_writing:'Informal Email Writing', essay_writing:'Essay Writing', review_writing:'Review Writing', reading:'Reading', listening:'Listening', paraphrasing:'Standalone Paraphrasing' };
const periods = [['thisWeek','This week'],['today','Today'],['last7','Last 7 days'],['last30','Last 30 days'],['custom','Custom']];
const val = x => x == null ? 'Unavailable' : h(String(x));
const pct = x => x == null ? 'Unavailable' : Math.round(x*100)+'%';
const attr = h;
const duration = s => s == null ? '—' : (s<60 ? '<1 min' : Math.floor(s/60).toLocaleString('en-GB')+' min');
const metric = x => x == null ? '—' : Number(x).toLocaleString('en-GB');
const kpis = g => '<div class="sp-overview-kpis">'+[
 ['time','◷','Recorded time · est.',duration(g.estimatedSeconds),g.timeRecords+' students with time records','sp-insight-time'],
 ['practice','◉','Participation',pct(g.participation),val(g.activeLearners)+' / '+g.enrolled+' students','sp-insight-practice'],
 ['completed','✓','Activities completed',metric(g.completedActivities),'Selected period','sp-insight-completed'],
 ['awarded','★','Merits awarded',metric(g.awardedMerits),'Vocabulary · lifetime','sp-insight-awarded'],
 ['pending','◇','Pending merits',metric(g.pendingMerits),'Vocabulary · lifetime','sp-merits']
 ].map(([key,icon,label,value,detail,action])=>'<button type="button" class="sp-overview-kpi is-'+key+'" data-action="'+action+'" data-class-id="'+attr(g.classId)+'"><span class="sp-kpi-label"><i aria-hidden="true">'+icon+'</i>'+h(label)+'<span aria-hidden="true">↗</span></span><strong>'+h(value)+'</strong><small>'+h(detail)+'</small></button>').join('')+'</div>';
const button = (action,label,extra='') => '<button type="button" class="sp-button" data-action="'+action+'" '+extra+'>'+h(label)+'</button>';
const stat = (label,value,detail='') => '<div class="sp-stat"><span>'+h(label)+'</span><strong>'+val(value)+'</strong><small>'+h(detail)+'</small></div>';
function daily(group,period,selectedDay) {
  if (!group.enrolled) return '<p class="sp-muted">No enrolled students.</p>';
  if (!period || group.unknown) return '<p class="sp-muted">Daily engagement unavailable.</p>';
  const start=Date.parse(schoolDay(period.start)+'T00:00:00+08:00');
  const end=Math.min(period.end-1,period.asOf);
  const days=[];
  for(let t=start;t<=end;t+=86400000) {
    const key=schoolDay(t);
    days.push({key,count:group.students.filter(s=>(s.activeDateKeys??[]).includes(key)).length});
    if(days.length>31) return '<p class="sp-muted">Select a period of up to 31 days for the daily chart.</p>';
  }
  if (!days.length) return '<p class="sp-muted">No elapsed days in this period.</p>';
  const peak=Math.max(0,...days.map(d=>d.count));
  const step=Math.max(1,Math.ceil(peak/4));
  const max=step*4;
  const weekdays=new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'Asia/Shanghai'});
  // Keep every day interactive; sparse date ticks prevent overlapping long-period labels.
  const tickStep=days.length<=7?1:Math.ceil((days.length-1)/6);
  const showTick=i=>i===days.length-1||(i%tickStep===0&&(days.length-1-i>=tickStep||i===0));
  return '<div class="sp-chart'+(days.length>7?' sp-chart-long':'')+'" role="group" aria-label="'+attr(days.map(d=>displayDay(d.key,true)+': '+d.count+' learners').join('; '))+'"><div class="sp-plot" style="--days:'+days.length+'"><div class="sp-axis">'+[4,3,2,1,0].map(n=>'<span>'+n*step+'</span>').join('')+'</div><div class="sp-plot-body"><div class="sp-gridlines" aria-hidden="true">'+[0,1,2,3,4].map(()=>'<i></i>').join('')+'</div><div class="sp-columns">'+days.map((d,i)=>'<button type="button" class="sp-column sp-day-button" data-action="sp-overview-day" data-day="'+attr(d.key)+'" title="'+attr(displayDay(d.key,true)+': '+d.count+' students')+'" aria-pressed="'+(selectedDay===d.key)+'" aria-label="'+attr(displayDay(d.key,true)+': '+d.count+' students')+'"><div class="sp-column-mark" style="--value:'+100*d.count/max+'%"><span class="sp-column-count">'+d.count+'</span><i class="sp-column-bar'+(d.count===peak&&peak>0?' is-peak':'')+'"></i></div><div class="sp-column-date"'+(showTick(i)?'':' aria-hidden="true" hidden')+'>'+(days.length<=7?h(weekdays.format(new Date(d.key+'T12:00:00+08:00')))+'<small>'+h(displayDay(d.key))+'</small>':h(displayDay(d.key)))+'</div></button>').join('')+'</div></div></div></div>';
}
function card(c,period,detail=false) {
  const participation=c.participation==null?'—':pct(c.participation);
  return '<article class="sp-card sp-class-card"><button type="button" class="sp-class-link" data-action="sp-class" data-class-id="'+attr(c.classId)+'"><strong>'+h(c.className??'Class')+'</strong><span aria-hidden="true">›</span></button><div class="sp-class-main"><div><div class="sp-rate">'+participation+'</div><p class="sp-muted">'+val(c.activeLearners)+' / '+c.enrolled+' practising</p></div><div class="sp-ring" role="img" aria-label="'+attr('Participation '+participation)+'" style="--rate:'+Math.round((c.participation??0)*100)+'%"></div></div>'+'<div class="sp-mini"><div><small>Time · est.</small><strong>'+h(duration(c.estimatedSeconds))+'</strong></div><div><small>Completed</small><strong>'+metric(c.completedActivities)+'</strong></div><div><small>Merits awarded</small><strong>'+metric(c.awardedMerits)+'</strong></div></div>'+(detail?'<h3 class="sp-chart-title">Daily participation · students</h3>'+daily(c,period):'')+'<div class="sp-card-foot"><span>'+val(c.learningAreasUsed)+' learning areas</span>'+button('sp-merits',c.pendingMerits==null?'Merits unavailable':c.pendingMerits+' pending merits','data-class-id="'+attr(c.classId)+'"')+'</div></article>';
}
// Overview-only presentation: all numbers remain derived from the authorised reporting model.
const overviewIcons={
 users:'<circle cx="9" cy="7" r="3"/><path d="M2 21v-3a7 7 0 0 1 14 0v3M17 4a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v3"/>',
 cap:'<path d="m2 9 10-5 10 5-10 5-10-5Zm4 2v6q6 5 12 0v-6M22 9v7"/>',
 bars:'<path d="M5 20V13M12 20V8M19 20V3" stroke-width="4"/>',
 award:'<circle cx="12" cy="8" r="5"/><path d="m8 12-2 9 6-4 6 4-2-9"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
 check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
 star:'<path d="m12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z"/>',
 flame:'<path d="M12 2c2 6 7 7 7 13a7 7 0 1 1-14 0c0-3 2-5 4-7 0 3 1 4 2 4 2-3 2-6 1-10Z"/>',
 clipboard:'<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="2" width="6" height="5" rx="1"/>'
};
const oi=name=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+overviewIcons[name]+'</svg>';
const gradeOf=c=>String(c.className??'').match(/^\s*(?:grade\s*|g\s*)(\d+)\b/i)?.[1]??'other';
function warmCard(c,top){
 const rate=c.participation==null?'—':pct(c.participation);
 const active=c.recordedActiveLearners>0;
 const badge=active?(top&&c.participation!=null?'Most active':c.participation==null?'Activity recorded':c.participation>=.6?'High activity':'Active'):'';
 const tile=(icon,value,label)=>'<div class="sp-warm-metric">'+oi(icon)+'<strong>'+h(value)+'</strong><small>'+label+'</small></div>';
 return '<article class="sp-card sp-class-card sp-warm-card'+(active?' is-active':'')+'"><div class="sp-warm-card-head"><button type="button" class="sp-class-link" data-action="sp-class" data-class-id="'+attr(c.classId)+'"><strong>'+h(c.className??'Class')+'</strong><span aria-hidden="true">›</span></button><span class="sp-warm-enrolled">'+oi('users')+c.enrolled+' students</span>'+(badge?'<span class="sp-warm-badge">'+oi(top?'star':'bars')+badge+'</span>':'')+'</div>'+(c.teacherNames?.length?'<div class="sp-class-teachers">'+h(c.teacherNames.join(' · '))+'</div>':'')+'<div class="sp-warm-card-body"><div class="sp-warm-ring" style="--rate:'+Math.round(100*(c.participation??0))+'%" role="img" aria-label="'+attr('Participation '+rate)+'"><div><strong>'+rate+'</strong><small>Engagement</small></div></div><div class="sp-warm-card-data"><div class="sp-warm-metrics">'+tile('users',val(c.activeLearners)+' / '+c.enrolled,'Practising')+tile('clock',duration(c.estimatedSeconds),'Time · est.')+tile('check',metric(c.completedActivities),'Completed')+'</div><div class="sp-warm-merits"><div>'+oi('star')+'<strong>'+metric(c.awardedMerits)+'</strong><small>Merits awarded</small></div>'+button('sp-merits',c.pendingMerits==null?'Merits unavailable':c.pendingMerits+' pending merit'+(c.pendingMerits===1?'':'s'),'data-class-id="'+attr(c.classId)+'"')+'</div></div></div><small class="sp-warm-coverage">'+val(c.learningAreasUsed)+' learning areas</small></article>';
}
function warmOverview(model,state){
 const totals=model.totals;
 const grades=[...new Set(model.classes.map(gradeOf))].sort((a,b)=>a==='other'?1:b==='other'?-1:Number(a)-Number(b));
 const grade=grades.includes(state.overviewGrade)?state.overviewGrade:'all';
 const classes=model.classes.filter(c=>grade==='all'||gradeOf(c)===grade);
 const active=classes.filter(c=>c.recordedActiveLearners>0).sort((a,b)=>(b.participation??-1)-(a.participation??-1));
 const other=classes.filter(c=>!active.includes(c));
 const summary=[['users','Enrolled students',totals.enrolled],['cap','Classes',totals.classes],['bars','Active learners',metric(totals.activeLearners)],['award',state.scope==='all'?'School-wide pending merits':'My pending merits',metric(totals.pendingMerits)]];
 const section=(title,icon,detail,items)=>items.length?'<section class="sp-warm-section"><div class="sp-warm-section-head">'+oi(icon)+'<h2>'+title+'</h2><span>'+detail+'</span></div><div class="sp-grid sp-warm-grid">'+items.map((c,i)=>warmCard(c,items===active&&i===0)).join('')+'</div></section>':'';
 return '<div class="sp-warm-summary">'+summary.map(([icon,label,value])=>'<div class="sp-warm-summary-item"><span class="sp-warm-icon is-'+icon+'">'+oi(icon)+'</span><div><strong>'+h(String(value))+'</strong><small>'+label+'</small></div></div>').join('')+'</div><div class="sp-warm-filter"><div class="sp-warm-tabs" role="group" aria-label="Filter by grade">'+['all',...grades].map(g=>button('sp-grade',g==='all'?'All Grades':g==='other'?'Other':'G'+g,'data-grade="'+attr(g)+'" aria-pressed="'+(grade===g)+'"')).join('')+'</div><span>'+classes.length+' classes · '+classes.reduce((n,c)=>n+c.enrolled,0)+' students</span></div>'+section('Active Classes','flame','Classes with recorded practising activity',active)+section('Other Classes','clipboard','No recorded practice or evidence unavailable',other)+(!classes.length?'<p>No authorised active classes.</p>':'');
}
function engagementPanel(g){
 const known=g.participation!=null;
 const share=known?Math.round(g.participation*100):null;
 return '<section class="sp-engagement"><p class="sp-kicker">Engagement snapshot</p><div class="sp-engagement-ring" style="--rate:'+(share??0)+'%"><div><strong>'+(share==null?'—':share+'%')+'</strong><small>participation</small></div></div><div class="sp-engagement-numbers"><div><strong>'+val(g.activeLearners)+'</strong><span>Practising</span></div><div><strong>'+val(known?g.enrolled-g.activeLearners:null)+'</strong><span>No recorded practice</span></div></div><p>'+g.enrolled+' enrolled'+(g.unknown?' · '+g.unknown+' unknown':'')+'</p></section>';
}
function analyticsTrend(group,period,state={}){
 const day=state.overviewDay;
 const valid=day&&period&&!group.unknown&&day>=schoolDay(period.start)&&day<=schoolDay(Math.min(period.end-1,period.asOf));
 const learners=valid?group.students.filter(s=>(s.activeDateKeys??[]).includes(day)):[];
 const active=group.recordedActiveLearners??0, unknown=group.unknown??0, absent=Math.max(0,group.enrolled-active-unknown);
 const width=n=>group.enrolled?100*n/group.enrolled:0;
 return '<section class="sp-card sp-overview-activity"><div class="sp-panel-head"><div><h2>Learning activity</h2><p class="sp-muted">Daily unique learners · select a day to explore</p></div><span class="sp-chart-key"><i></i> Students</span></div><div class="sp-overview-activity-grid"><div class="sp-overview-plot">'+daily(group,period,valid?day:null)+'</div><div class="sp-overview-engagement"><h3>Engagement snapshot</h3><strong>'+pct(group.participation)+'</strong><small>'+group.enrolled+' enrolled</small><div class="sp-overview-segments" aria-hidden="true"><i style="width:'+width(active)+'%"></i><i style="width:'+width(absent)+'%"></i><i style="width:'+width(unknown)+'%"></i></div><div class="sp-overview-legend">'+'<button type="button" class="sp-button" data-action="sp-insight-practice"><span>Recorded practice</span><strong>'+active+'</strong></button><button type="button" class="sp-button" data-action="sp-insight-inactive"><span>No recorded practice</span><strong>'+absent+'</strong></button>'+(unknown?'<small>'+unknown+' unknown evidence</small>':'')+'</div></div></div>'+(valid?'<div class="sp-day-detail"><strong>'+h(displayDay(day,true))+' · '+learners.length+' students</strong><div>'+ (learners.map(s=>button('sp-student',s.displayName??'Student','data-student-id="'+attr(s.studentId)+'"')).join('')||'<small>No recorded practice on this day.</small>')+'</div></div>':'')+'</section>';
}
function cohortTrend(model,period){return analyticsTrend({...model.totals,students:model.classes.flatMap(c=>c.students)},period);}
function classRanking(model){
 const classes=[...model.classes].sort((a,b)=>(b.participation??-1)-(a.participation??-1));
 return '<section class="sp-rankings"><div class="sp-panel-head"><div><p class="sp-kicker">Compare your classes</p><h2>Class performance</h2></div><span class="sp-muted">By recorded participation</span></div><div class="sp-ranking-table"><table><thead><tr><th>Class</th><th>Participation</th><th>Practising</th><th>Time · est.</th><th>Completed</th><th>Pending merits</th></tr></thead><tbody>'+classes.map(c=>'<tr><td>'+button('sp-class',c.className??'Class','data-class-id="'+attr(c.classId)+'"')+'</td><td><div class="sp-ranking-meter"><div class="sp-track"><span style="width:'+Math.round((c.participation??0)*100)+'%"></span></div><strong>'+pct(c.participation)+'</strong></div></td><td>'+val(c.activeLearners)+' / '+c.enrolled+'</td><td>'+h(duration(c.estimatedSeconds))+'</td><td>'+metric(c.completedActivities)+'</td><td>'+button('sp-merits',c.pendingMerits==null?'Unavailable':String(c.pendingMerits),'data-class-id="'+attr(c.classId)+'"')+'</td></tr>').join('')+'</tbody></table></div></section>';
}
function classInsights(c){
 const timed=c.students.filter(s=>Number.isFinite(s.estimatedSeconds)&&s.estimatedSeconds>0).sort((a,b)=>b.estimatedSeconds-a.estimatedSeconds);
 const unrecorded=c.students.filter(s=>s.practiceState==='no-records'&&s.activeDays===0);
 const unknown=c.students.filter(s=>!['recorded','no-records'].includes(s.practiceState)||s.activeDays==null);
 const activeModules=c.modules.filter(m=>m.recordedLearners>0).sort((a,b)=>b.recordedLearners-a.recordedLearners);
 const checks=c.students.flatMap(s=>(s.unitChecks??[]).filter(r=>Number.isFinite(r.latestScore)));
 const link=s=>button('sp-student',s.displayName??'Student','data-student-id="'+attr(s.studentId)+'"');
 const leader=timed.slice(0,3).map((s,i)=>'<li><span class="sp-rank">'+(i+1)+'</span>'+link(s)+'<strong>'+h(duration(s.estimatedSeconds))+'</strong><div class="sp-track"><span style="width:'+100*s.estimatedSeconds/timed[0].estimatedSeconds+'%"></span></div></li>').join('');
 const absent=unrecorded.slice(0,4).map(s=>'<li>'+link(s)+'</li>').join('');
 const skills=activeModules.map(m=>'<div class="sp-skill"><div><span>'+h(labels[m.appKey]??m.appKey)+'</span><strong>'+m.recordedLearners+' / '+c.enrolled+'</strong></div><div class="sp-track"><span style="width:'+Math.round(100*m.recordedLearners/Math.max(c.enrolled,1))+'%"></span></div></div>').join('');
 return '<section class="sp-insights sp-insights-v2" aria-label="Class insights"><div class="sp-section-head"><div><h2>Class insights</h2></div><span class="sp-muted">Selected period unless noted</span></div><div class="sp-insight-grid"><article class="sp-card"><h3><i aria-hidden="true">★</i> Learning leaders</h3><p class="sp-muted">Estimated minutes · top 3</p><ol class="sp-insight-list">'+(leader||'<li>No recorded time.</li>')+'</ol><p class="sp-insight-foot">'+(c.timeRecords?h(duration(c.estimatedSeconds/c.timeRecords))+' average per student with time records':'Time evidence unavailable')+'</p>'+button('sp-insight-time','View time ranking')+'</article><article class="sp-card"><h3><i aria-hidden="true">◉</i> No recorded practice <span class="sp-insight-number">'+unrecorded.length+'</span></h3><p class="sp-muted">Not a judgement of ability or effort.</p><ul class="sp-insight-list">'+(absent||'<li>None among students with known evidence.</li>')+'</ul><p class="sp-insight-foot">'+(unknown.length?unknown.length+' students with unavailable practice evidence':'All roster practice states known')+'</p>'+button('sp-insight-inactive','View students without practice')+'</article><article class="sp-card"><h3><i aria-hidden="true">▥</i> Learning coverage</h3><p class="sp-muted">Students with recorded practice by area</p><div class="sp-skills">'+(skills||'<p class="sp-muted">No recorded learning-area activity.</p>')+'</div>'+button('sp-tab','Explore learning areas','data-tab="learning"')+'</article><article class="sp-card"><h3><i aria-hidden="true">✓</i> Vocabulary assessment</h3><p class="sp-muted">Latest recorded Unit Check per student and unit · historical</p><div class="sp-insight-big">'+(checks.length?Math.round(100*checks.reduce((n,r)=>n+r.latestScore,0)/(10*checks.length))+'%':'No assessment results yet')+'</div><p>'+checks.length+' student–unit results from '+c.students.filter(s=>(s.unitChecks??[]).some(r=>Number.isFinite(r.latestScore))).length+' students</p><small>Assessment snapshot, not measured improvement.</small></article></div></section>';
}
const classOverviewModels=new WeakMap();
const studentPageSize=10;
function classOverview(snapshot){
  if(!snapshot||typeof snapshot!=='object')return buildClassOverview(snapshot);
  let model=classOverviewModels.get(snapshot);
  if(!model){model=buildClassOverview(snapshot);classOverviewModels.set(snapshot,model);}
  return model;
}
function studentRows(c,state) {
  const query=String(state.search??'').toLowerCase();
  const rows=c.students.filter(s=>(!state.meritsOnly||s.pendingMerits>0)&&(!state.practiceOnly||(s.practiceState==='recorded'&&s.activeDays>0))&&(!state.inactiveOnly||(s.practiceState==='no-records'&&s.activeDays===0))&&[s.displayName,s.studentNumber].some(v=>String(v??'').toLowerCase().includes(query)));
  const sort=state.sort??'name';
  if(sort==='time') rows.sort((a,b)=>(b.estimatedSeconds??-1)-(a.estimatedSeconds??-1));
  if(sort==='completed') rows.sort((a,b)=>(b.completedActivities??-1)-(a.completedActivities??-1));
  if(sort==='awarded') rows.sort((a,b)=>(b.awardedMerits??-1)-(a.awardedMerits??-1));
  if(sort==='days') rows.sort((a,b)=>(b.activeDays??-1)-(a.activeDays??-1));
  if(sort==='merits') rows.sort((a,b)=>(b.pendingMerits??-1)-(a.pendingMerits??-1));
  if(['recent','inactive','never'].includes(sort)) rows.sort((a,b)=>compareLifetimePractice(a,b,state.period?.asOf??Date.now(),sort));
  const peak=c.students.reduce((max,s)=>Number.isFinite(s.estimatedSeconds)?Math.max(max,s.estimatedSeconds):max,0);
  const shown=Math.min(state.studentRowLimit??studentPageSize,rows.length);
  const short={vocabulary_paraphrase:'Vocabulary',email_writing:'Email',essay_writing:'Essay',review_writing:'Review',reading:'Reading',listening:'Listening',paraphrasing:'Paraphrasing'};
  const html=rows.slice(0,shown).map(s=>{
    const name=s.displayName??'Student';
    const initials=name.trim().split(/\s+/).slice(0,2).map(x=>Array.from(x)[0]??'').join('').toUpperCase();
    const last=lifetimePracticeStatus(s,state.period?.asOf??Date.now());
    const time=Number.isFinite(s.estimatedSeconds)&&s.estimatedSeconds>=0;
    return '<tr><td><div class="sp-list-identity"><span class="sp-list-avatar" aria-hidden="true">'+h(initials)+'</span><div>'+button('sp-student',name,'data-student-id="'+attr(s.studentId)+'"')+'<small>'+h(s.studentNumber??'')+'</small></div></div></td><td><div class="sp-list-practice'+(s.activeDays>0?' is-recorded':'')+'">'+(s.activeDays>0?'<span aria-hidden="true">● </span>':'')+val(s.activeDays)+(s.activeDays==null?'':s.activeDays===1?' day':' days')+'</div><small>'+(s.activeDays===0?'No practice this period':s.activeDays==null?'Unavailable':'Selected period')+'</small></td><td class="sp-last-active"><strong class="sp-last-active--'+last.tone+'">'+h(last.label)+'</strong>'+(last.date?'<small>'+h(last.date)+'</small>':'')+'</td><td><strong>'+h(duration(s.estimatedSeconds))+'</strong>'+(time?'<div class="sp-list-meter" aria-hidden="true"><span style="width:'+(peak>0?100*s.estimatedSeconds/peak:0)+'%"></span></div>':'')+'</td><td>'+metric(s.completedActivities)+'</td><td><span class="sp-list-awarded">'+metric(s.awardedMerits)+'</span></td><td><span class="sp-list-module" title="'+h(labels[s.recentModule]??'No recorded module')+'">'+h(short[s.recentModule]??'—')+'</span></td><td><span class="'+(s.pendingMerits>0?'sp-list-pending':'sp-list-neutral')+'">'+val(s.pendingMerits)+'</span></td></tr>';
  }).join('');
  return {html,shown,total:rows.length};
}
const studentRowCount=({shown,total})=>total?'Showing '+shown+' of '+total+' students':'';
function table(c,state) {
  const sort=state.sort??'name';
  const rows=studentRows(c,state);
  const noPractice=c.students.filter(s=>s.practiceState==='no-records'&&s.activeDays===0).length;
  return '<section class="sp-card sp-student-list"><div class="sp-list-header"><span class="sp-list-header-icon" aria-hidden="true">♟</span><div><h2>Class Students</h2><p>'+h(c.className)+' · Selected reporting period</p></div><strong>'+c.enrolled+'</strong></div><div class="sp-list-body"><div class="sp-list-summary"><div><small>Recorded practice</small><strong>'+c.recordedActiveLearners+' / '+c.enrolled+'</strong><small>'+ (c.participation==null?'Participation unavailable':pct(c.participation)+' participation')+'</small></div><div><small>No practice this period</small><strong>'+noPractice+'</strong><small>'+ (c.unknown?c.unknown+' students with unknown evidence':'Selected period')+'</small></div><div><small>Pending merits</small><strong>'+val(c.pendingMerits)+'</strong><small>Whole class · lifetime</small></div></div><div class="sp-tools sp-student-filters"><label class="sp-filter-search"><span>Search students</span><input type="search" data-sp-search value="'+attr(state.search??'')+'" placeholder="Name or school number"></label><label class="sp-filter-sort"><span>Sort</span><select data-sp-sort>'+[['name','Name'],['days','Active days'],['time','Recorded time'],['completed','Activities completed'],['awarded','Merits awarded'],['recent','Most recently active'],['inactive','Longest inactive'],['never','No lifetime practice first'],['merits','Pending merits']].map(([v,l])=>'<option value="'+v+'" '+(sort===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label>'+button('sp-toggle-merits',state.meritsOnly?'Show all students':'Pending merits only','aria-pressed="'+Boolean(state.meritsOnly)+'"')+(state.inactiveOnly||state.practiceOnly?button('sp-clear-inactive','Show all practice states'):'')+'</div><div class="sp-table-wrap"><table class="sp-table sp-list-table"><thead><tr><th>Student</th><th>Practice this period</th><th>Last active · lifetime</th><th>Time · est.</th><th>Completed</th><th>Awarded merits · lifetime</th><th>Recent module</th><th>Pending merits · lifetime</th></tr></thead><tbody>'+rows.html+'</tbody></table><p class="sp-muted" data-sp-no-students'+(rows.total?' hidden':'')+'>'+(state.meritsOnly&&c.pendingMerits==null?'Pending merit evidence is not available yet.':'No matching students.')+'</p></div><div class="sp-tools"><span class="sp-muted" data-sp-student-count role="status">'+studentRowCount(rows)+'</span><button type="button" class="sp-button" data-action="sp-more-students"'+(rows.shown>=rows.total?' hidden':'')+'>Show next 10 students</button></div></div></section>';
}
const areaDesign={
 vocabulary_paraphrase:['blue','▤','Recorded learning practice'],
 email_writing:['teal','✉','Submitted writing'],
 essay_writing:['purple','✎','Submitted writing'],
 review_writing:['amber','☆','Legacy Studio submissions'],
 reading:['slate','▥','Recorded question practice'],
 listening:['pink','♫','Recorded question practice'],
 paraphrasing:['teal','⇄','Recorded paraphrasing practice']
};
function modules(c) {
 const byKey=new Map(c.modules.map(m=>[m.appKey,m]));
 const tile=(key,featured=false)=>{
  const m=byKey.get(key);if(!m)return '';
  const [colour,glyph,description]=areaDesign[key];
  const known=Number.isInteger(m.learners)&&m.learners>=0&&m.learners<=c.enrolled;
  const percent=known&&c.enrolled>0?100*m.learners/c.enrolled:null;
  const writing=['email_writing','essay_writing','review_writing'].includes(key);
  return '<article class="sp-area-tile sp-area-'+colour+(featured?' sp-area-featured':'')+'"><div class="sp-area-title"><span class="sp-area-icon" aria-hidden="true">'+glyph+'</span><div><h3>'+h(labels[key])+'</h3><small>'+h(description)+'</small></div></div><div class="sp-area-metric"><strong>'+ (known?m.learners+' <span>/ '+c.enrolled+'</span>':'Unavailable')+'</strong><small>'+(percent===null?(known?'No enrolled students':'Evidence unavailable'):Math.round(percent)+'% participation')+'</small></div>'+(percent===null?'':'<div class="sp-area-track" role="img" aria-label="'+h(m.learners+' of '+c.enrolled+' students with recorded practice')+'"><span style="width:'+percent+'%"></span></div>')+(m.pilot?'<small>Academy pilot separate</small>':'')+(writing?button('writing-activity','Writing Activity ›','data-writing-app='+h(key)):'')+'</article>';
 };
 const used=c.learningAreasUsed;
 return '<section class="sp-card sp-areas"><header class="sp-areas-header"><span class="sp-area-header-icon" aria-hidden="true">▦</span><div><h2>Learning Areas</h2><p>Class participation · Selected reporting period</p></div><div class="sp-areas-total"><strong>'+val(used)+(used==null?'':' / '+c.modules.length)+'</strong><small>Areas with recorded practice</small></div></header><div class="sp-areas-body"><div class="sp-areas-section"><h3>Vocabulary development</h3>'+tile('vocabulary_paraphrase',true)+'</div><div class="sp-areas-section"><h3>Writing skills</h3><div class="sp-areas-grid">'+['email_writing','essay_writing','review_writing'].map(k=>tile(k)).join('')+'</div></div><div class="sp-areas-section"><h3>Reading, listening &amp; language skills</h3><div class="sp-areas-grid">'+['reading','listening','paraphrasing'].map(k=>tile(k)).join('')+'</div></div></div></section>';
}
export function updateProgressStudentRows(root,state) {
  const group=classOverview(state.snapshot).classes.find(c=>c.classId===state.classId);
  const body=root.querySelector('.sp-table tbody');
  if (!group || !body) return;
  const rows=studentRows(group,state);
  body.innerHTML=rows.html;
  root.querySelector('[data-sp-no-students]').hidden=rows.total>0;
  root.querySelector('[data-sp-student-count]').textContent=studentRowCount(rows);
  root.querySelector('[data-action="sp-more-students"]').hidden=rows.shown>=rows.total;
}
const progressPathways={meaning:'Meaning',context:'Context',word_families:'Word Families',paraphrasing:'Paraphrasing',precision_use:'Precision & Use',spelling_recall:'Spelling & Recall'};
const progressStages={recognise:'Recognise',match:'Match',apply:'Apply',recall:'Recall',mastery:'Mastery'};
function measured(p){return p?.available!==false&&Number.isInteger(p?.completedWordStages)&&Number.isInteger(p?.totalWordStages)&&p.totalWordStages>0&&p.completedWordStages>=0&&p.completedWordStages<=p.totalWordStages}
function progressBar(done,total,label,description='learning coverage'){
 const percent=total>0?100*done/total:null;
 return '<div class="sp-mastery-bar" role="img" aria-label="'+attr(label+': '+(percent==null?'Unavailable':Number(done.toFixed(1))+' of '+total+' '+description))+'"><span style="width:'+(percent??0)+'%"></span></div>';
}
const individualStatsNote="Participation reflects recorded Hub practice or submissions; some activities are not fully tracked. Last active shows the latest recorded practice across reporting periods, not logins; unavailable evidence is not inactivity. Time is a legacy estimate, not verified active learning time; missing values are shown as —. Time bars compare recorded time within the class, not a target. Completed activities are recorded events, not exam grades. Merits are lifetime Vocabulary totals. School time: Asia/Shanghai.";
function individualInfo(label,body,extra=''){
 return '<details class="sp-inline-info '+extra+'"><summary aria-label="'+attr(label)+'" title="'+attr(label)+'">ⓘ</summary><div class="sp-info-panel">'+body+'</div></details>';
}
export function unitProgress(u,missionHistory=null){
 const paths=Object.entries(progressPathways),known=paths.filter(([key])=>measured(u.pathways?.[key]));
 const done=known.reduce((n,[key])=>n+(u.pathways[key].learningWordStages??u.pathways[key].completedWordStages),0);
 const total=known.reduce((n,[key])=>n+u.pathways[key].totalWordStages,0);
 const masteredWords=known.reduce((n,[key])=>n+(u.pathways[key].masteredWords??0),0);
 const totalWords=known.reduce((n,[key])=>n+(u.pathways[key].serviceableWords??0),0);
 // One bounded coverage indicator, never a sum of fictional stage-equivalents.
 // The raw stage volume and independently verified mastery are both shown.
 const coverage=total&&totalWords?Math.max(done/total,masteredWords/totalWords):total?done/total:null;
 const mastered=paths.filter(([key])=>u.pathways?.[key]?.available!==false&&u.pathways?.[key]?.mastered===true).length;
 const accelerated=paths.reduce((n,[key])=>n+(u.pathways?.[key]?.verifiedAcceleratedSets??0),0);
 const available=paths.filter(([key])=>u.pathways?.[key]?.available===true).length;
 const title='Unit '+u.unitNumber+(u.unitTitle?' · '+u.unitTitle:'');
 const missionCount=missionHistory==null?null:missionHistory.filter(m=>m.unitNumber===u.unitNumber&&m.outcome==='pass').length;
 const measuredPaths=known.map(([key,name])=>{const p=u.pathways[key];return {name,coverage:Math.max((p.learningWordStages??p.completedWordStages)/p.totalWordStages,p.serviceableWords?p.masteredWords/p.serviceableWords:0)};}).sort((a,b)=>b.coverage-a.coverage);
 const highest=measuredPaths[0],lowest=measuredPaths.at(-1);
 const distinct=highest&&lowest&&highest.coverage>lowest.coverage;
 const identities={meaning:'Aa',context:'≋',word_families:'⇄',paraphrasing:'↔',precision_use:'◎',spelling_recall:'✓'};
 const summary=(value,label)=>'<div class="sp-mastery-metric"><strong>'+h(value)+'</strong><small>'+h(label)+'</small></div>';
 return '<article class="sp-unit-progress"><div class="sp-mastery-hero"><div class="sp-unit-head"><div><p class="sp-kicker">Vocabulary unit</p><h3>'+h(title)+'</h3><p>'+mastered+' / '+available+' available pathways mastered</p></div><strong>'+(coverage==null?'—':Math.round(coverage*1000)/10+'%')+'<small>Learning coverage</small></strong></div>'+
   '<div class="sp-coverage-help">'+individualInfo('About learning coverage','<p>Unit progress includes partial practice evidence or verified mastery. Fully mastered words are counted separately. Only the selected unit is shown.</p>','sp-info-coverage')+'</div>'+
   progressBar(coverage==null?0:coverage*100,coverage==null?0:100,title,'learning coverage (stage practice or verified mastery)')+
   '<p class="sp-progress-caption">'+(total?masteredWords+' / '+totalWords+' vocabulary targets mastered · '+Number(done.toFixed(1))+' / '+total+' recorded stage credits'+
   (accelerated?' · '+accelerated+' verified accelerated Sets, with skipped stages excluded':''):'Completion data unavailable')+
   '</p><div class="sp-mastery-metrics">'+summary(mastered+' / '+available,'Pathways mastered')+summary(total?masteredWords+' / '+totalWords:'—','Targets mastered')+summary(total?Number(done.toFixed(1))+' / '+total:'—','Recorded stage credits')+summary(missionCount==null?'—':missionCount,'Missions passed')+'</div></div>'+(distinct?'<div class="sp-mastery-insight"><span><b>Highest coverage:</b> '+h(highest.name)+'</span><span><b>Lowest coverage:</b> '+h(lowest.name)+'</span></div>':'')+'<div class="sp-pathway-grid">'+paths.map(([key,name])=>{
     const p=u.pathways?.[key],ok=measured(p);
     const status=p?.available===false?'Unavailable':p?.mastered===true?(p?.verifiedAcceleratedSets?'Verified mastery · accelerated/mixed':'Mastered'):progressStages[p?.currentStage]??'No evidence';
     const stage=ok?(p.learningWordStages??p.completedWordStages):0;
     const stageRatio=ok?stage/p.totalWordStages:0;
     const masteryRatio=ok&&p.serviceableWords?p.masteredWords/p.serviceableWords:0;
     const percent=ok?Math.max(stageRatio,masteryRatio):null;
     return '<div class="sp-pathway-progress" data-pathway="'+attr(key)+'"><div class="sp-pathway-heading"><strong><span class="sp-pathway-symbol" aria-hidden="true">'+h(identities[key]??'◇')+'</span>'+h(name)+'</strong><span class="sp-pathway-stage">'+h(status)+'</span></div><div class="sp-pathway-coverage"><strong>'+(percent==null?'—':Math.round(percent*1000)/10+'%')+'</strong><small>Coverage</small></div>'+
       progressBar(percent==null?0:percent*100,percent==null?0:100,name,'learning coverage (stage practice or verified mastery)')+
       '<div class="sp-pathway-meta"><span>'+(ok?h(p.masteredWords+' / '+p.serviceableWords+' words mastered · '+Number(stage.toFixed(1))+' / '+p.totalWordStages+' recorded stages'):'No measured completion')+
       '</span></div></div>';
   }).join('')+'</div></article>';
}
function fullVocabulary(s){
 const attempts=(s.unitChecks??[]).flatMap(u=>(u.rows??[]).map(r=>'<tr><td>Unit '+h(u.unitNumber)+'</td><td>'+h(r.attemptNumber)+'</td><td>'+h(r.formId??'—')+'</td><td>'+h(r.score)+' / '+h(r.maxScore)+'</td><td>'+h(new Date(r.completedAt).toLocaleDateString('en-GB',{timeZone:SCHOOL_TIME_ZONE}))+'</td></tr>')).join('');
 return attempts?'<section id="sp-full-record" class="sp-full-record" tabindex="-1"><div class="sp-section-head"><h2>Full Vocabulary record</h2></div><section class="sp-card"><h3>Unit Check attempt history</h3><div class="sp-table-wrap"><table class="sp-table"><thead><tr><th>Unit</th><th>Attempt</th><th>Form</th><th>Score</th><th>Date</th></tr></thead><tbody>'+attempts+'</tbody></table></div></section></section>':'';
}
function individualActivity(s,period,usage){
 const last=lifetimePracticeStatus(s,period?.asOf);
 const byDay=new Map((usage?.daily??[]).map(d=>[d.day,d]));
 const days=[];
 if(period&&usage){
  const start=Date.parse(schoolDay(period.start)+'T00:00:00+08:00');
  for(let t=start;t<=Math.min(period.end-1,period.asOf)&&days.length<33;t+=86400000){
   const key=schoolDay(t);days.push(byDay.get(key)??{day:key,attempts:0,completed:0,seconds:null});
  }
 }
 const peak=Math.max(1,...days.map(d=>d.attempts));
 const chart=days.length&&days.length<=32?'<div class="sp-person-chart" role="group" aria-label="Daily recorded question attempts">'+days.map(d=>'<div class="sp-person-day" aria-label="'+attr(displayDay(d.day,true)+' · '+d.attempts+' attempts · '+d.completed+' completions')+'" title="'+attr(displayDay(d.day,true)+' · '+d.attempts+' attempts · '+d.completed+' completions')+'"><span>'+d.attempts+'</span><div class="sp-person-bar"><i style="height:'+100*d.attempts/peak+'%"></i></div><small>'+h(displayDay(d.day))+'</small></div>').join('')+'</div>':'<p class="sp-muted">'+(usage?'Choose a reporting period of up to 32 calendar days.':'Practice history unavailable.')+'</p>';
 const areas=(usage?.areas??[]).map(a=>'<tr><th scope="row">'+h(labels[a.appKey]??a.appKey)+'</th><td>'+metric(a.attempts)+'</td><td>'+metric(a.completed)+'</td></tr>').join('');
 return '<section class="sp-person-analytics" aria-label="Individual practice analytics"><div class="sp-section-head"><div><p class="sp-kicker">Engagement · selected period</p><h2>Practice activity</h2></div></div><div class="sp-person-grid"><section class="sp-card sp-person-activity"><div class="sp-person-head"><div><h3>Daily question attempts</h3><p class="sp-muted">Recorded answers, including retries · China time</p></div><div class="sp-person-total"><strong>'+metric(usage?.attempts)+'</strong><small>Total attempts</small></div></div>'+chart+'</section><section class="sp-card sp-person-summary"><h3>Learning areas</h3><p class="sp-muted">Selected period · recorded evidence</p>'+(areas?'<div class="sp-table-wrap"><table class="sp-table"><thead><tr><th>Area</th><th>Attempts</th><th>Completed</th></tr></thead><tbody>'+areas+'</tbody></table></div>':'<p class="sp-muted">'+(usage?'No recorded answers or completions.':'Learning area evidence unavailable.')+'</p>')+'<div class="sp-person-last"><span>Last recorded practice · lifetime</span><strong>'+h(last.label)+'</strong>'+(last.date?'<small>'+h(last.date)+'</small>':'')+'</div></section></div></section>';
}
function currentStudentIntelligence(s,state){
 return s&&state.period&&state.studentIntelligence?.studentId===s.studentId&&state.studentIntelligence.periodStart===state.period.start&&state.studentIntelligence.periodEnd===state.period.end&&state.studentIntelligence.scope===state.scope?state.studentIntelligence.data:null;
}
function studentDetail(s,state) {
 const detail=state.studentMastery;
 const matching=detail?.studentId===s.studentId&&detail.classId===s.classId&&detail.scope===state.scope&&detail.asOf===state.period?.asOf;
 const failed=matching&&detail.error;
 if(matching&&detail.data)s={...s,...detail.data};
 const units=s.unitPathways;
 const checks=(s.unitChecks??[]).map(c=>'<div class="sp-check-row"><strong>Unit '+h(c.unitNumber)+'</strong><div>'+progressBar(c.latestScore,10,'Latest Unit Check')+'<small>'+h(c.attemptsUsed)+' / 3 attempts · Best '+h(c.bestScore)+'/10</small></div><b>'+h(c.latestScore)+'/10</b></div>').join('');
 const unitOptions=[...new Map([...(state.snapshot?.vocabUnits??[]),...(units??[])].map(u=>[u.unitNumber,u])).values()].sort((a,b)=>a.unitNumber-b.unitNumber);
 const selectedUnit=unitOptions.some(u=>String(u.unitNumber)===String(state.vocabUnit))?String(state.vocabUnit):String((s.missionHistory??[]).slice().sort((a,b)=>new Date(b.completedAt??0)-new Date(a.completedAt??0)).find(m=>unitOptions.some(o=>o.unitNumber===m.unitNumber))?.unitNumber??(units??[]).find(u=>unitOptions.some(o=>o.unitNumber===u.unitNumber))?.unitNumber??unitOptions[0]?.unitNumber??'');
 const unitSelector='<label class="sp-unit-selector">Unit <select data-sp-vocab-unit aria-label="Vocabulary unit" '+(!unitOptions.length?'disabled':'')+'>'+(!unitOptions.length?'<option value="">No units available</option>':'')+unitOptions.map(u=>'<option value="'+u.unitNumber+'" '+(String(u.unitNumber)===String(selectedUnit)?'selected':'')+'>Unit '+h(u.unitNumber)+(u.unitTitle?' · '+h(u.unitTitle):'')+'</option>').join('')+'</select></label>';
 const filtered=(units??[]).filter(u=>String(u.unitNumber)===selectedUnit).slice(0,1);
 const progress=failed?'<p role="alert">Vocabulary progress is unavailable.</p>'+button('sp-mastery-retry','Try again'):units==null?'<p role="status">Loading Vocabulary progress…</p>':!filtered.length?'<p class="sp-muted">No contextual Vocabulary progress recorded for this selection.</p>':filtered.map(u=>unitProgress(u,s.missionHistory)).join('');
 const tab=state.studentIntelTab??'overview';
 const tabs=[['overview','Overview','◫'],['performance','Performance','▥'],['trouble','Trouble spots','◎'],['mastery','Mastery','◇'],['homework','Homework','✓']];
 const nav='<nav class="sp-individual-tabs" aria-label="Individual student sections">'+tabs.map(([key,label,icon])=>'<button type="button" class="sp-button" data-action="sp-intel-tab" data-intel-tab="'+key+'" aria-pressed="'+(tab===key)+'"><span aria-hidden="true">'+icon+'</span>'+label+'</button>').join('')+'</nav>';
 const periodLabel=state.period?displayDay(schoolDay(state.period.start),true)+' – '+displayDay(schoolDay(Math.min(state.period.end-1,state.period.asOf)),true):'';
 const masteryPanel='<section class="sp-student-mastery"><div class="sp-section-head"><div><p class="sp-kicker">Achievement · lifetime evidence</p><h2>Vocabulary progress</h2></div>'+unitSelector+'</div>'+progress+'</section>';
 const overview='<div class="sp-stats">'+stat('Practice time · estimate',s.estimatedSeconds==null?'—':s.estimatedSeconds>=3600?Math.floor(s.estimatedSeconds/3600)+'h '+Math.floor(s.estimatedSeconds%3600/60)+'m':duration(s.estimatedSeconds),'Selected period')+stat('Active days',metric(s.activeDays),'Selected period')+stat('Completed activities',metric(s.completedActivities),'Selected period')+stat('Merits awarded',metric(s.awardedMerits),'Lifetime')+stat('Pending merits',metric(s.pendingMerits),'Lifetime')+'</div>';
 const report=renderStudentIntelligence(currentStudentIntelligence(s,state),state);
 return '<div class="sp-individual-dashboard"><div class="sp-individual-toolbar"><div class="sp-period-info-row"><span>Reporting period <strong>'+h(periodLabel)+'</strong> · China time</span>'+individualInfo('About these statistics','<p>'+h(individualStatsNote)+'</p>'+renderStudentEvidenceNotes(currentStudentIntelligence(s,state)))+'</div>'+nav+'</div>'+(tab==='mastery'?masteryPanel+(checks?'<section class="sp-card"><h3>Vocabulary unit checks</h3>'+checks+button('sp-full-student',state.fullVocabulary?'Hide full Vocabulary record':'Open full Vocabulary record','data-student-id="'+attr(s.studentId)+'" aria-expanded="'+Boolean(state.fullVocabulary)+'"')+'</section>':'')+(checks&&state.fullVocabulary?fullVocabulary(s):'') :report)+(tab==='overview'?overview:'')+'</div>';
}

function checkerMark(status){
 const marks={'Complete':['✓','complete'],'Incomplete':['◐','partial'],'Previously completed':['↶','previous'],'No recorded activity':['—','none'],'Unavailable':['?','unknown']};
 const [symbol,kind]=marks[status]??marks.Unavailable;
 return '<span class="sp-check-mark sp-check-'+kind+'" title="'+attr(status)+'" aria-label="'+attr(status)+'" role="img">'+symbol+'</span>';
}
function checker(group,state){
 const units=[...(state.snapshot?.vocabUnits??[])].sort((a,b)=>Number(a.unitNumber)-Number(b.unitNumber));
 const unit=state.checkerUnit??String(units[0]?.unitNumber??1);
 const selected=state.checkerPaths??[];
 const specific=state.checkerMode==='specific'||selected.length>0;
 const target=Number(state.checkerTarget??2);
 const keys=selected.length?selected:Object.keys(PATHS);
 const required=selected.length||target;
 const rows=state.checkerRows??[];
 const ready=(!specific||selected.length>0)&&state.checkerKey===JSON.stringify([group.classId,unit,state.period?.start,state.period?.end]);
 const results=ready?group.students.map(s=>{
 const row=rows.find(r=>r.id===s.studentId);
 const cells=keys.map(k=>row?.paths[k]?.status??'Unavailable');
 const count=cells.filter(x=>x==='Complete').length;
 const status=count>=required?'Complete':cells.includes('Unavailable')?'Unavailable':cells.includes('Incomplete')||count?'Incomplete':cells.includes('Previously completed')?'Previously completed':'No recorded activity';
 return {s,cells,count,status};
 }):[];
 const glyphs=['▤','◉','⌘','⇄','◎','✦'];
 return '<section class="sp-card sp-checker sp-checker-v2"><div class="sp-checker-heading"><span class="sp-checker-icon" aria-hidden="true">✓</span><div><h2>Activity Checker</h2><p>Assignment completion · Class analytics</p></div></div><div class="sp-checker-form"><div class="sp-checker-top"><label class="sp-checker-unit"><strong>Vocabulary unit</strong><select data-sp-checker-unit>'+units.map(u=>'<option value="'+u.unitNumber+'" '+(String(u.unitNumber)===unit?'selected':'')+'>Unit '+h(u.unitNumber)+' · '+h(u.unitTitle??'')+'</option>').join('')+'</select></label><div><strong>Completion requirement</strong><div class="sp-checker-segments" role="group" aria-label="Completion requirement">'+button('sp-checker-mode','Any pathways','data-mode="any" aria-pressed="'+!specific+'"')+button('sp-checker-mode','Specific pathways','data-mode="specific" aria-pressed="'+specific+'"')+'</div></div></div>'+(specific?'<div class="sp-checker-tiles">'+Object.entries(PATHS).map(([k,l],i)=>'<label class="sp-path-tile sp-path-'+k+'"><span aria-hidden="true" class="sp-path-glyph">'+glyphs[i]+'</span><input type="checkbox" data-sp-checker-path value="'+k+'" '+(selected.includes(k)?'checked':'')+'><strong>'+h(l)+'</strong></label>').join('')+'</div>':'<div class="sp-checker-count"><strong>Minimum completed pathways</strong><div role="group" aria-label="Minimum completed pathways">'+[1,2,3,4,5,6].map(n=>button('sp-checker-count',String(n),'data-count="'+n+'" aria-pressed="'+(n===target)+'"')).join('')+'</div></div>')+'</div><div class="sp-checker-actions"><div><strong>'+(specific?selected.length+' pathways selected':target+' pathways required')+'</strong><small>Maintain · Current set membership · Reporting dates above (China time)</small></div>'+button('sp-checker-run','Check activity',specific&&!selected.length?'disabled':'')+'</div>'+(state.checkerLoading?'<p role="status">Checking activity…</p>':'')+(state.checkerError?'<p role="alert">'+h(state.checkerError)+'</p>':'')+(ready?'<div class="sp-stats sp-check-summary">'+['Complete','Incomplete','No recorded activity','Previously completed','Unavailable'].map(status=>stat(status,results.filter(r=>r.status===status).length)).join('')+'</div><div class="sp-check-legend">'+['Complete','Incomplete','No recorded activity','Previously completed','Unavailable'].map(status=>'<span>'+checkerMark(status)+' '+h(status)+'</span>').join('')+'</div><div class="sp-table-wrap sp-check-table"><table class="sp-table"><thead><tr><th>Student</th>'+keys.map(k=>'<th>'+h(PATHS[k])+'</th>').join('')+'<th>Completed</th><th>Status</th></tr></thead><tbody>'+results.map(r=>'<tr><td>'+h(r.s.displayName)+'</td>'+r.cells.map(c=>'<td>'+checkerMark(c)+'</td>').join('')+'<td>'+r.count+' / '+required+'</td><td><strong>'+h(r.status)+'</strong></td></tr>').join('')+'</tbody></table></div>':'')+'</section>';
}

// Keep the filter control, table headers and surrounding workspace mounted.
export function updateStudentIntelligenceFilter(root,state,control) {
 const data=currentStudentIntelligence({studentId:state.studentId},state);
 if(!data||data.error)return false;
 const trouble=control.matches('[data-sp-intel-pathway]');
 const section=root.querySelector(trouble?'.sp-trouble-spots':'.sp-pathway-performance');
 if(!section)return false;
 const template=document.createElement('template');
 template.innerHTML=renderStudentIntelligence(data,state);
 const next=template.content.querySelector(trouble?'.sp-trouble-spots':'.sp-pathway-performance');
 if(!next||!section.querySelector('tbody')||!next.querySelector('tbody'))return false;
 section.querySelector('tbody').replaceChildren(...next.querySelector('tbody').childNodes);
 if(trouble) {
   const footer=section.querySelector('.sp-trouble-footer');
   const nextFooter=next.querySelector('.sp-trouble-footer');
   if(footer&&nextFooter)footer.replaceChildren(...nextFooter.childNodes);
   const focus=root.querySelector('.sp-focus-summary'),nextFocus=template.content.querySelector('.sp-focus-summary');
   if(focus&&nextFocus)focus.replaceWith(nextFocus);
 }
 // A changed filter invalidates previously loaded attempt history.
 const history=root.querySelector('.sp-intel-history');
 const nextHistory=template.content.querySelector('.sp-intel-history');
 if(history&&nextHistory)history.replaceWith(nextHistory);
 return true;
}
export function renderStudentProgress(root,state,{resultsOnly=false}={}) {
 const model=classOverview(state.snapshot);
 const group=(state.fromUsage&&state.studentId?model.classes.find(c=>c.students.some(s=>s.studentId===state.studentId)):null)??model.classes.find(c=>c.classId===state.classId);
 const totals=model.totals;
 const selected=group?.students.find(s=>s.studentId===state.studentId)??(state.fromUsage?state.snapshot?.students?.find(s=>s.studentId===state.studentId):null);
 const tabs=['overview','students','learning','checker'];
 let body='';
 if(state.awaitingDates) body='<p role="status">Choose your dates and select Apply dates.</p>';
 else if(state.loading&&!model.available) body='<p role="status">Loading student progress…</p>';
 else if(!model.available) body='<p role="alert">Student progress is unavailable.</p>'+button('sp-refresh','Try again');
 else if(selected) body=studentDetail(selected,state);
 else if(state.fromUsage&&state.studentId) body=state.loading?'<p role="status">Loading individual learning record…</p>':'<p role="alert">This individual learning record is unavailable.</p>';
 else if(group) body=(state.tab==='overview'?kpis(group):'')+'<div class="sp-tabs">'+tabs.map(t=>button('sp-tab',({overview:'Overview',students:'Students',learning:'Learning areas',checker:'Activity Checker'})[t],'data-tab="'+t+'" aria-pressed="'+(state.tab===t)+'"')).join('')+'</div>'+(state.tab==='checker'?checker(group,state):state.tab==='students'?table(group,state):state.tab==='learning'?modules(group):analyticsTrend(group,state.period,state)+(model.preview?'':renderClassIntelligence(group,state.classIntelligence?.classId===group.classId&&state.classIntelligence?.start===state.period?.start&&state.classIntelligence?.end===state.period?.end&&state.classIntelligence?.asOf===state.period?.asOf&&state.classIntelligence?.scope===state.scope?state.classIntelligence.data:null))+classInsights(group));
 else body=warmOverview(model,state);
 const status=state.refreshing?'<div class="sp-load-status" role="status"><i></i> Refreshing… showing the previous snapshot.</div>':state.snapshot?.rosterPendingAnalytics?'<div class="sp-load-status" role="status"><i></i> Classes ready · loading statistics…</div>':state.snapshot?.detailsPending?'<div class="sp-load-status" role="status"><i></i> Usage ready · loading mastery and pending merits…</div>':'';
 const results=status+(state.error?'<p role="alert">'+h(state.error)+'</p>':'')+(model.preview?'<p>Illustrative preview data</p>':'')+body;
 if (resultsOnly) {
   const target=root.querySelector('[data-sp-results]');
   if (target) target.innerHTML=results;
   return;
 }
 const icons={'▦':'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>','▤':'<path d="M4 19V5M4 19h16M9 15v-4m5 4V7m5 8v-6"/>','◉':'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>','▥':'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>','✓':'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="m8 13 3 3 5-6M9 4V2h6v2"/>','←':'<path d="m10 5-7 7 7 7M3 12h18"/>','›':'<path d="m9 6 6 6-6 6"/>'};
 const nav=(action,label,icon,active,extra='')=>'<button type="button" class="sp-nav-link'+(active?' is-current':'')+'" data-action="'+action+'" '+extra+' title="'+attr(label)+'" aria-label="'+attr(label)+'"'+(active?' aria-current="page"':'')+'><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+icons[icon]+'</svg></span><span class="sp-nav-text">'+h(label)+'</span></button>';
 const classNav=model.classes.map(c=>nav('sp-class',c.className??'Class','›',c.classId===state.classId,'data-class-id="'+attr(c.classId)+'"')).join('');
 const scopeControls=state.canViewAll?'<div class="sp-warm-tabs sp-scope-tabs" role="group" aria-label="Class access scope">'+['mine','all'].map(s=>button('sp-scope',s==='mine'?'My Classes':'All Classes','data-scope="'+s+'" aria-pressed="'+((state.scope??'mine')===s)+'"')).join('')+'</div>':'<span class="sp-scope-label">My Classes</span>';
 const dateControls='<div class="sp-tools sp-period-tools"><label>Reporting period <select data-sp-period>'+periods.map(([k,l])=>'<option value="'+k+'" '+(state.kind===k?'selected':'')+'>'+l+'</option>').join('')+'</select></label>'+(state.kind==='custom'?'<label>From <input type="date" data-sp-from value="'+attr(state.from??'')+'"></label><label>To <input type="date" data-sp-to value="'+attr(state.to??'')+'"></label>'+button('sp-apply','Apply dates'):'')+'</div>';
 if(state.fromUsage&&state.studentId&&!selected){
   root.innerHTML='<section class="sp-shell sp-warm-overview"><div class="sp-warm-hero"><div class="sp-warm-heading"><h1>Individual learning record</h1></div><div class="sp-warm-actions">'+button('sp-back-usage','‹ Back to Vocabulary Usage')+'</div></div><div data-sp-results>'+results+'</div></section>';return;
 }
 if(!group&&!selected){
 root.innerHTML='<section class="sp-shell sp-warm-overview"><div class="sp-warm-hero"><div class="sp-warm-heading"><span class="sp-breadcrumb">Teacher analytics / Overview</span><h1>Student Progress<span aria-hidden="true" class="sp-warm-spark">✦</span></h1><p>See how students are practising, completing tasks, and earning merits.</p></div><div class="sp-warm-art" aria-hidden="true"></div><div class="sp-warm-actions">'+button('sp-refresh','↻ Refresh')+button('sp-back','‹ Back to Hub')+'</div></div><div class="sp-unified-nav"><div class="sp-warm-tabs sp-unified-tabs" role="group" aria-label="Reporting sections"><button class="sp-button" data-action="sp-report-section" data-section="classes" aria-pressed="true">Class Overview</button><button class="sp-button" data-action="sp-report-section" data-section="vocabulary" aria-pressed="false">Vocabulary Usage</button></div></div><div class="sp-warm-period">'+scopeControls+dateControls+'</div><div data-sp-results>'+results+'</div><details class="sp-report-info"><summary>ⓘ About these statistics</summary><p>Participation reflects recorded Hub practice or submissions; some activities are not fully tracked. Last active shows the latest recorded practice across reporting periods, not logins; unavailable evidence is not inactivity. Time is a legacy estimate, not verified active learning time; missing values are shown as —. Time bars compare recorded time within the class, not a target. Completed activities are recorded events, not exam grades. Merits are lifetime Vocabulary totals. School time: Asia/Shanghai.</p></details></section>';
 return;
 }
 root.innerHTML='<section class="sp-shell sp-editorial sp-v3'+(state.sidebarCollapsed?' sp-sidebar-collapsed':'')+'"><aside class="sp-sidebar"><div class="sp-brand"><span class="sp-brand-mark" aria-hidden="true">◫</span><div><strong>LEARNING</strong><small>INTELLIGENCE</small></div><button type="button" class="sp-sidebar-toggle" data-action="sp-sidebar-toggle" aria-label="'+(state.sidebarCollapsed?'Expand sidebar':'Collapse sidebar')+'" aria-expanded="'+!state.sidebarCollapsed+'" title="Toggle sidebar">⇔</button></div><p class="sp-nav-caption">WORKSPACE</p><nav aria-label="Student Progress navigation">'+nav('sp-all','Overview','▦',!state.classId)+(group?nav('sp-tab','Class overview','▤',!selected&&state.tab==='overview','data-tab="overview"')+nav('sp-tab','Students','◉',!selected&&state.tab==='students','data-tab="students"')+nav('sp-tab','Learning areas','▥',!selected&&state.tab==='learning','data-tab="learning"')+nav('sp-tab','Activity Checker','✓',!selected&&state.tab==='checker','data-tab="checker"'):'')+'</nav><p class="sp-nav-caption">REPORTING PERIOD</p>'+dateControls+'<details class="sp-class-nav"><summary><span class="sp-current-class">'+h(group?.className??'My classes')+'</span><span class="sp-class-count">'+model.classes.length+'</span></summary><nav>'+classNav+'</nav></details><div class="sp-sidebar-foot">'+nav('sp-home','Back to Hub','←',false)+'</div></aside><main class="sp-workspace"><div class="sp-top"><span class="sp-breadcrumb">Teacher analytics / '+h(selected?'Student':group?'Class':'Overview')+'</span>'+button('sp-refresh','↻ Refresh')+'</div><header><div><p class="sp-kicker">Teacher workspace</p><h1>'+h(selected?.displayName??group?.className??'Student Progress')+'</h1><h2>'+h(selected?'Individual learning record':group?'Class learning analytics':'My classes at a glance')+'</h2>'+(selected?'<p class="sp-muted sp-student-last-practice">Last recorded practice: '+h(lifetimePracticeStatus(selected,state.period?.asOf).label)+'</p>':'')+'</div>'+button(state.fromUsage?'sp-back-usage':'sp-back',state.fromUsage?'‹ Back to Vocabulary Usage':state.studentId?'‹ Back to class':state.classId?'‹ All classes':'‹ Back to Hub')+'</header><div data-sp-results>'+results+'</div>'+(!selected?'<details class="sp-report-info"><summary>ⓘ About these statistics</summary><p>Participation reflects recorded Hub practice or submissions; some activities are not fully tracked. Last active shows the latest recorded practice across reporting periods, not logins; unavailable evidence is not inactivity. Time is a legacy estimate, not verified active learning time; missing values are shown as —. Time bars compare recorded time within the class, not a target. Completed activities are recorded events, not exam grades. Merits are lifetime Vocabulary totals. School time: Asia/Shanghai.</p></details>':'')+'</main></section>';
}

