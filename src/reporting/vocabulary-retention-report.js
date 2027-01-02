import {reconcileChronology,renderRetentionIntelligence} from './retention-intelligence.js';
// Stage 5 reporting view. Mount only after pilot approval; never mix with usage/XP.
const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const count=n=>Number.isSafeInteger(Number(n))&&Number(n)>=0?Number(n):0;
export function recallLabel(correct,total){
 const n=count(total),c=count(correct);
 return n===0?'Insufficient evidence':Math.round(Math.min(c,n)/n*100)+'% ('+Math.min(c,n)+'/'+n+')';
}
const intervals=['Under 1 day','1–2 days','3–6 days','7–13 days','14–27 days','28–55 days','56+ days'];
export function renderVocabularyRetentionReport(root,data){
 if(!data||!Array.isArray(data.students)){root.innerHTML='<p role="alert">Vocabulary retention report unavailable.</p>';return;}
 const followUp=retentionPriorityEvidence(data);
 const rows=(values,render,empty)=>values.length?values.map(render).join(''):'<tr><td colspan="4">'+escape(empty)+'</td></tr>';
 root.innerHTML='<section class="sp-shell"><h2>Vocabulary retention</h2><p>Independent first-response typed recall. Observed intervals only; exposure outside the Hub is unknown. These results do not establish causal impact or overall mastery.</p>'+
 '<div class="sp-warm-tabs"><strong>Eligible '+count(data.eligible)+' / '+count(data.cohort)+'</strong> · <strong>Participating '+count(data.participating)+' / '+count(data.eligible)+'</strong> · <strong>Recall '+escape(recallLabel(data.correct,data.attempts))+'</strong></div>'+
 (integer(data.failures)&&integer(data.missed)&&integer(data.open)?'<p>Allocated '+count(data.allocated)+' · Completed '+count(data.attempts)+' · Successful '+count(data.correct)+' · Failed '+count(data.failures)+' · Open '+count(data.open)+' · Missed '+count(data.missed)+' (missing evidence)</p>':'')+
 '<h3>Individual students</h3><table><thead><tr><th>Student</th><th>Pilot</th><th>Allocated opportunities</th><th>Recall accuracy</th></tr></thead><tbody>'+
 rows(data.students,s=>'<tr><td>'+escape(s.display_name)+'</td><td>'+(s.eligible?'Eligible':'Not eligible')+'</td><td>'+count(s.allocated)+'</td><td>'+escape(recallLabel(s.correct,s.attempts))+'</td></tr>','No students in scope')+'</tbody></table>'+
 '<h3>Recall by observed exposure interval</h3><table><thead><tr><th>Interval</th><th>Recall accuracy</th></tr></thead><tbody>'+
 intervals.map((label,bucket)=>{const row=data.intervals?.find(r=>r.bucket===bucket);return '<tr><td>'+escape(label)+'</td><td>'+escape(recallLabel(row?.correct,row?.attempts))+'</td></tr>';}).join('')+'</tbody></table>'+
 '<h3>Vocabulary requiring reinforcement</h3><table><thead><tr><th>Word</th><th>Sense</th><th>Failed / attempted</th><th>Students</th></tr></thead><tbody>'+
 rows(data.reinforcement??[],r=>'<tr><td>'+escape(r.term)+'</td><td>'+escape(r.sense_id)+'</td><td>'+count(r.failures)+' / '+count(r.attempts)+'</td><td>'+count(r.students)+'</td></tr>','No failed recall recorded')+'</tbody></table>'+
 (followUp.classTargets.length?'<h3>Teacher-reviewed follow-up evidence</h3><p>Latest failed independent typed recall on unchanged current vocabulary, separate from practice mastery. Review exact targets individually or with the class. No homework is created.</p><ul>'+followUp.classTargets.map(r=>'<li>'+escape(r.term)+' · '+r.studentIds.length+' student(s) · '+escape(r.interval)+'</li>').join('')+'</ul>':'')+
 '<h3>Class trend</h3><table><thead><tr><th>Week beginning (China)</th><th>Recall accuracy</th></tr></thead><tbody>'+
 rows(data.trends??[],r=>'<tr><td>'+escape(r.week_start)+'</td><td>'+escape(recallLabel(r.correct,r.attempts))+'</td></tr>','Insufficient evidence')+'</tbody></table></section>';
}
export async function loadVocabularyRetentionReport(client,{classId,start,end,assignedOnly=true}){
 const {data,error}=await client.rpc('vocabulary_retention_class_report',{p_class:classId,p_start:start,p_end:end,p_assigned_only:assignedOnly});
 if(error)throw Error('Vocabulary retention report unavailable');
 return data;
}

// The hosted Sandbox report exposes only the signed-in administrator's
// synthetic aggregates; the genuine class renderer above remains unmounted.
export async function loadSandboxRetentionReport(client){
 const {data,error}=await client.rpc('retention_sandbox_dashboard');
 if(error||!validSandboxRetentionDashboard(data))throw Error('Sandbox retention report unavailable');
 return data;
}
const integer=n=>Number.isSafeInteger(n)&&n>=0;
export function validSandboxRetentionReport(data){
 if(data?.scope!=='administrator-synthetic'||!/^\d{4}-\d{2}-\d{2}$/.test(data.startDay??'')||!/^\d{4}-\d{2}-\d{2}$/.test(data.endDay??''))return false;
 const keys=['allocated','attempts','correct','failures','open','missed','knownIntervals','unknownIntervals'];
 if(!keys.every(k=>integer(data[k]))||data.allocated!==data.attempts+data.open+data.missed||data.attempts!==data.correct+data.failures||data.attempts!==data.knownIntervals+data.unknownIntervals)return false;
 if(!Array.isArray(data.intervals)||data.intervals.length!==7||!data.intervals.every((r,i)=>r.bucket===i&&['attempts','correct','failures'].every(k=>integer(r[k]))&&r.attempts===r.correct+r.failures&&
  (r.attempts===0?r.min_seconds===null&&r.max_seconds===null:Number.isFinite(r.min_seconds)&&Number.isFinite(r.max_seconds)&&r.min_seconds>=0&&r.min_seconds<=r.max_seconds)))return false;
 if(data.intervals.reduce((s,r)=>s+r.attempts,0)!==data.knownIntervals)return false;
 if(data.intervals.reduce((s,r)=>s+r.correct,0)>data.correct||data.intervals.reduce((s,r)=>s+r.failures,0)>data.failures)return false;
 return Array.isArray(data.reinforcement)&&data.reinforcement.every(r=>typeof r.term==='string'&&typeof r.occurrence_id==='string'&&typeof r.content_id==='string'&&integer(r.content_version)&&['attempts','failures','delayed_failures'].every(k=>integer(r[k]))&&r.delayed_failures<=r.failures&&r.failures<=r.attempts&&r.failures>0)
  &&data.reinforcement.reduce((s,r)=>s+r.failures,0)===data.failures;
}
const duration=s=>s===null?'—':s<60?Math.floor(s)+' sec':s<3600?Math.floor(s/60)+' min':s<86400?Math.floor(s/3600)+' h '+Math.floor(s%3600/60)+' min':Math.floor(s/86400)+' d '+Math.floor(s%86400/3600)+' h';
const metric=(value,label,tone)=>'<div class="retention-metric" data-tone="'+tone+'"><strong>'+escape(value)+'</strong><span>'+escape(label)+'</span></div>';
export function renderSandboxRetentionReport(root,data,{onBack,embedded=false}={}){
 if(data?.schema==='retention-dashboard-v2'&&validSandboxRetentionDashboard(data)){
  const rows=reconcileChronology(data);
  if(rows)return renderRetentionIntelligence(root,data,rows,{onBack,renderPreview:(node,preview)=>renderSandboxRetentionReport(node,preview,{embedded:true}),renderIntervals:d=>intervalChart(d,{compact:true})});
  return renderSandboxRetentionDashboard(root,data,{onBack});
 }
 const header=embedded?'':'<button type="button" class="sandbox-tool" data-retention-back>← Back to Student Sandbox</button><header class="sandbox-hero"><div><h1>Vocabulary retention</h1><p>Administrator test mode · synthetic records only</p></div><span class="sandbox-mode">Test mode</span></header>';
 if(!validSandboxRetentionReport(data)){
  root.innerHTML='<section class="sandbox-hub retention-report">'+header+'<p role="alert">Sandbox retention report unavailable. No conclusions can be drawn.</p></section>';
 }else{
  const coverage=data.allocated?Math.round(data.attempts/data.allocated*100)+'%':'—';
  root.innerHTML='<section class="sandbox-hub retention-report">'+header+
   '<p class="retention-period">'+escape(data.startDay)+' to '+escape(data.endDay)+' · China time · Issued review opportunities only</p>'+
   '<div class="retention-metrics">'+metric(data.allocated,'Review opportunities','blue')+metric(data.attempts,'Completed recalls','blue')+
   metric(data.correct,'Successful recalls','green')+metric(data.failures,'Failed recalls','amber')+metric(coverage,'Completion coverage','neutral')+'</div>'+
   '<p class="retention-missing"><strong>'+data.open+'</strong> open today · <strong>'+data.missed+'</strong> missed · Missing evidence, not failed recall.</p>'+
   '<section class="retention-surface"><h2>Observed recall intervals</h2><p>'+data.knownIntervals+' of '+data.attempts+' completed recalls have a comparable preceding synthetic exposure. '+data.unknownIntervals+' unknown intervals are excluded from the interval breakdown.</p>'+
   '<div class="retention-table-wrap" tabindex="0" role="region" aria-label="Observed recall intervals"><table><thead><tr><th scope="col">Elapsed interval</th><th scope="col">Completed</th><th scope="col">Successful</th><th scope="col">Failed</th><th scope="col">Observed range</th></tr></thead><tbody>'+
   data.intervals.map((r,i)=>'<tr><th scope="row">'+intervals[i]+'</th><td>'+r.attempts+'</td><td>'+r.correct+'</td><td>'+r.failures+'</td><td>'+escape(r.attempts?duration(r.min_seconds)+(r.min_seconds===r.max_seconds?'':' – '+duration(r.max_seconds)):'Insufficient evidence')+'</td></tr>').join('')+'</tbody></table></div></section>'+
   '<section class="retention-surface"><h2>Vocabulary requiring reinforcement</h2>'+
   (data.reinforcement.length?'<ul class="retention-words">'+data.reinforcement.map(r=>'<li><strong>'+escape(r.term)+'</strong><span>'+r.failures+' / '+r.attempts+' failed · '+r.delayed_failures+' with observed interval</span></li>').join('')+'</ul>':'<p>No failed recall recorded.</p>')+
   '<details><summary>How this can inform learning priorities</summary><p>Independent first-response typed recall is separate from pathway mastery, recognition, supported practice and retries. A failed recall with a known interval can support a teacher-reviewed individual priority, class weakness or targeted follow-up when its exact current vocabulary identity is verified. Synthetic targets cannot be assigned to genuine students. No automatic homework.</p></details></section>'+
   '<p class="sandbox-note">This sandbox uses fixed fictional daily questions, not the genuine personalised schedule. Only a previous completed review of unchanged content provides an observed interval; external exposure is unknown. The pilot remains disabled.</p></section>';
 }
 const back=root.querySelector('[data-retention-back]');if(back)back.onclick=onBack;
}

// Evidence-only bridge for the isolated class report. No mastery/group change,
// no automatic assignment, no synthetic IDs in a genuine composer. A later
// separately authorised caller must validate the exact occurrence against its
// existing Phase 3C target/recipient contract before opening a draft.
export function retentionPriorityEvidence(report){
 const rows=Array.isArray(report?.followUp)?report.followUp:[];
 const individuals=new Map(),targets=new Map();
 for(const r of rows){
  if(!r||!['student_id','occurrence_id','vocabulary_id','sense_id','term','content_id','reviewed_at'].every(k=>typeof r[k]==='string'&&r[k])||
     !Number.isInteger(r.bucket)||r.bucket<0||r.bucket>6||!Number.isFinite(r.gap_seconds)||r.gap_seconds<0||r.content_version!==1)continue;
  const key=JSON.stringify([r.occurrence_id,r.vocabulary_id,r.sense_id,r.content_id,r.content_version]);
  const record={studentId:r.student_id,occurrenceId:r.occurrence_id,vocabularyId:r.vocabulary_id,senseId:r.sense_id,term:r.term,contentId:r.content_id,contentVersion:r.content_version,reviewedAt:r.reviewed_at,interval:intervals[r.bucket],gapSeconds:r.gap_seconds};
  if(!individuals.has(r.student_id))individuals.set(r.student_id,new Map());
  const personal=individuals.get(r.student_id);
  if(personal.has(key))continue;
  personal.set(key,record);
  if(!targets.has(key))targets.set(key,{...record,studentIds:[]});
  targets.get(key).studentIds.push(r.student_id);
 }
 return {individuals:[...individuals].map(([studentId,entries])=>({studentId,targets:[...entries.values()]})),classTargets:[...targets.values()].map(({studentId,...target})=>target)};
}

// Fictional class records never carry real student or occurrence identifiers.
// The previous per-administrator interactive preview remains a separate report.
const total=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
const validCounts=r=>r&&['allocated','attempts','correct','failures','known','long_correct'].every(k=>integer(r[k]))&&r.allocated>=r.attempts&&r.attempts===r.correct+r.failures&&r.known<=r.attempts&&r.long_correct<=r.correct&&r.long_correct<=r.known;
const sameCounts=(rows,group)=>['allocated','attempts','correct','failures','known','long_correct'].every(k=>total(rows,k)===group[k]);
export function validSandboxRetentionDashboard(d){
 if(d?.scope!=='administrator-synthetic'||d.schema!=='retention-dashboard-v2'||!validSandboxRetentionReport(d.preview))return false;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(d.startDay??'')||!/^\d{4}-\d{2}-\d{2}$/.test(d.endDay??''))return false;
 if(!['allocated','attempts','correct','failures','open','missed','knownIntervals','unknownIntervals'].every(k=>integer(d[k]))||d.allocated!==d.attempts+d.open+d.missed||d.attempts!==d.correct+d.failures||d.attempts!==d.knownIntervals+d.unknownIntervals)return false;
 if(!Array.isArray(d.intervals)||d.intervals.length!==7||!d.intervals.every((r,i)=>r.bucket===i&&['attempts','correct','failures'].every(k=>integer(r[k]))&&r.attempts===r.correct+r.failures&&(r.attempts===0?r.min_seconds===null&&r.max_seconds===null:Number.isFinite(r.min_seconds)&&Number.isFinite(r.max_seconds)&&r.min_seconds>=0&&r.max_seconds>=r.min_seconds)))return false;
 if(total(d.intervals,'attempts')!==d.knownIntervals||total(d.intervals,'correct')>d.correct||total(d.intervals,'failures')>d.failures)return false;
 if(!Array.isArray(d.students)||!d.students.length||!Array.isArray(d.targets)||!d.targets.length||!Array.isArray(d.pairs)||!d.pairs.length)return false;
 const validId=id=>integer(id)&&id>=1&&id<=20;
 if(!d.students.every(r=>r&&validId(r.learner)&&validCounts(r)&&integer(r.recurring)&&integer(r.recovered))||
 !d.targets.every(r=>r&&validId(r.target)&&typeof r.term==='string'&&integer(r.unit)&&validCounts(r)&&['recurring','recovered','affected','students'].every(k=>integer(r[k]))&&r.recurring<=r.affected&&r.affected<=r.students)||
 !d.pairs.every(r=>r&&validId(r.learner)&&validId(r.target)&&validCounts(r)&&integer(r.known_failures)&&r.known_failures<=r.failures&&r.known_failures<=r.known&&typeof r.latest_correct==='boolean'&&r.recurring===(r.known_failures>=2&&!r.latest_correct)&&r.recovered===(r.known_failures>=2&&r.latest_correct)))return false;
 if(new Set(d.students.map(r=>r.learner)).size!==d.students.length||new Set(d.targets.map(r=>r.target)).size!==d.targets.length||new Set(d.pairs.map(r=>r.learner+':'+r.target)).size!==d.pairs.length)return false;
 const group={...d,known:d.knownIntervals,long_correct:total(d.intervals.slice(5),'correct')};
 if(!d.pairs.every(r=>d.students.some(s=>s.learner===r.learner)&&d.targets.some(t=>t.target===r.target))||![d.students,d.targets,d.pairs].every(rows=>sameCounts(rows,group)))return false;
 return d.students.every(s=>{const p=d.pairs.filter(r=>r.learner===s.learner);return sameCounts(p,s)&&p.filter(r=>r.recurring).length===s.recurring&&p.filter(r=>r.recovered).length===s.recovered;})&&d.targets.every(t=>{const p=d.pairs.filter(r=>r.target===t.target);return sameCounts(p,t)&&p.filter(r=>r.recurring).length===t.recurring&&p.filter(r=>r.recovered).length===t.recovered&&p.filter(r=>r.failures>0).length===t.affected&&p.filter(r=>r.attempts>0).length===t.students;});
}
const percent=(a,b)=>b?Math.round(a/b*100)+'%':'—';
const fraction=(a,b)=>a+' / '+b;
const studentName=id=>'Student '+String(id).padStart(2,'0');
const card=(name,value,detail,tone)=>'<div class="retention-metric" data-tone="'+tone+'"><span>'+escape(name)+'</span><strong>'+escape(value)+'</strong><small>'+escape(detail)+'</small></div>';
const chip=(label,tone)=>'<span class="retention-chip" data-tone="'+tone+'">'+escape(label)+'</span>';
const accuracy=r=>percent(r.correct,r.attempts)+' · '+fraction(r.correct,r.attempts);
function evidenceRecommendation(r){
 if(r.recurring)return chip('Reinforce','amber');
 if(r.recovered)return chip('Recent recovery · monitor','green');
 if(r.known<3)return chip('Insufficient comparable evidence','neutral');
 if(r.long_correct)return chip('Longer-interval success','green');
 return chip('Monitor','neutral');
}
const summaryFor=(r)=>'<div class="retention-metrics retention-detail-metrics">'+card('Recall accuracy',percent(r.correct,r.attempts),fraction(r.correct,r.attempts)+' correct','green')+card('Review completion',percent(r.attempts,r.allocated),fraction(r.attempts,r.allocated)+' completed','blue')+card('Evidence coverage',percent(r.known,r.attempts),fraction(r.known,r.attempts)+' comparable','neutral')+'</div>';
function targetTable(rows,{details=false}={}){
 return '<div class="retention-table-wrap" tabindex="0" role="region" aria-label="Vocabulary evidence"><table><thead><tr><th scope="col">Vocabulary</th><th scope="col">Recall accuracy</th><th scope="col">Recurring difficulty</th><th scope="col">Evidence</th><th scope="col">Recommendation</th></tr></thead><tbody>'+rows.map(r=>'<tr><th scope="row"><button type="button" class="retention-link" data-target="'+r.target+'">'+escape(r.term)+'</button><small>Unit '+r.unit+'</small></th><td>'+escape(accuracy(r))+'</td><td>'+r.recurring+' of '+r.students+' students'+'<small>'+r.affected+' had any unsuccessful recall</small>'+'</td><td>'+r.known+' comparable<small>'+r.attempts+' completed</small></td><td>'+ (r.recurring?chip(r.recurring>=2?'Shared reinforcement':'Individual review','amber'):r.recovered?chip('Monitor recovery','green'):r.known<3?chip('Insufficient evidence','neutral'):chip('Monitor','neutral'))+'</td></tr>').join('')+'</tbody></table></div>';
}
function intervalChart(d,{compact=false}={}){
 return '<section class="retention-surface"><div class="retention-section-head"><div><h2>Recall across observed intervals</h2><p>Correct first responses, grouped by time since the preceding observed exposure.</p></div></div><div class="retention-bars" role="list">'+d.intervals.map((r,i)=>{
 const sufficient=r.attempts>=5, width=r.attempts?Math.round(r.correct/r.attempts*100):0;
 return '<div class="retention-bar-row" role="listitem" '+(compact?'title="'+escape(r.correct+'/'+r.attempts+' completed'+(sufficient?'':' · limited evidence'))+'"':'')+'><span>'+escape(intervals[i])+'</span><div class="retention-track" aria-hidden="true"><i style="width:'+width+'%" data-low="'+(!sufficient)+'"></i></div><strong>'+escape(percent(r.correct,r.attempts))+(compact&&!sufficient?' · limited':'')+'</strong><small>'+r.correct+'/'+r.attempts+(sufficient?'':' · limited')+'</small></div>';
 }).join('')+'</div><p class="retention-caption">Intervals compare observed groups of reviews, not an individual forgetting curve. '+d.unknownIntervals+' completed reviews have unknown intervals and are excluded here. Fewer than five observations are marked limited.</p><details><summary>Detailed interval evidence</summary><div class="retention-table-wrap" tabindex="0" role="region" aria-label="Detailed interval evidence"><table><thead><tr><th>Interval</th><th>Correct / completed</th><th>Failed</th><th>Observed range</th></tr></thead><tbody>'+d.intervals.map((r,i)=>'<tr><th scope="row">'+escape(intervals[i])+'</th><td>'+fraction(r.correct,r.attempts)+'</td><td>'+r.failures+'</td><td>'+escape(r.attempts?duration(r.min_seconds)+' – '+duration(r.max_seconds):'Insufficient evidence')+'</td></tr>').join('')+'</tbody></table></div></details></section>';
}
function renderSandboxRetentionDashboard(root,d,{onBack}={}){
 let view='class',student=d.students.find(s=>s.recurring)?.learner??d.students[0]?.learner,target=d.targets[0]?.target;
 const targets=d.targets.filter(r=>r.recurring>0),recurring=d.students.filter(s=>s.recurring>0),recovering=d.students.filter(s=>s.recovered>0),limited=d.students.filter(s=>s.known<3);
 const header='<button type="button" class="sandbox-tool" data-retention-back>← Back to Student Sandbox</button><header class="retention-header"><div><h1>Vocabulary retention</h1><p>Fictional class · '+d.students.length+' students · '+escape(d.startDay)+' – '+escape(d.endDay)+'</p></div><span class="retention-chip" data-tone="neutral">Sandbox only</span></header>';
 const navigation=()=>'<nav class="retention-nav" aria-label="Retention report views">'+[['class','Class overview'],['student','Student evidence'],['target','Vocabulary evidence']].map(([id,name])=>'<button type="button" data-view="'+id+'" aria-pressed="'+(view===id)+'">'+name+'</button>').join('')+'</nav>';
 function content(){
 if(view==='class')return '<div class="retention-metrics">'+card('Independent recall accuracy',percent(d.correct,d.attempts),fraction(d.correct,d.attempts)+' successful first recalls','green')+card('Review completion',percent(d.attempts,d.allocated),fraction(d.attempts,d.allocated)+' completed','blue')+card('Targets to investigate',targets.length,fraction(targets.length,d.targets.length)+' vocabulary targets','amber')+card('Evidence coverage',percent(d.knownIntervals,d.attempts),fraction(d.knownIntervals,d.attempts)+' comparable recalls','neutral')+'</div><p class="retention-missing"><strong>'+d.open+' open · '+d.missed+' missed</strong> — missing evidence, not failed recall. '+d.failures+' unsuccessful completed recalls.</p>'+intervalChart(d)+'<section class="retention-surface"><div class="retention-section-head"><div><h2>Vocabulary requiring reinforcement</h2><p>Repeated unsuccessful recall at known intervals, with the most recent recall still unsuccessful.</p></div><button type="button" class="retention-link" data-view="target">All vocabulary →</button></div>'+(targets.length?targetTable(targets.slice(0,6)):'<p>No repeated difficulty supported by comparable evidence.</p>')+(targets.length>6?'<p><button type="button" class="retention-link" data-view="target">View all '+targets.length+' targets</button></p>':'')+'</section><section class="retention-surface"><h2>Student support</h2><div class="retention-insights"><button type="button" data-student="'+(recurring[0]?.learner??student)+'"><strong>'+recurring.length+'</strong>Recurring recall difficulty</button><button type="button" data-student="'+(recovering[0]?.learner??student)+'"><strong>'+recovering.length+'</strong>Recent successful recall after repeated difficulty</button><button type="button" data-student="'+(limited[0]?.learner??student)+'"><strong>'+limited.length+'</strong>Insufficient comparable evidence</button></div><p class="retention-caption">These groups can overlap. Inspect individual evidence before deciding on support.</p></section>';
 if(view==='student'){
 const s=d.students.find(r=>r.learner===student),rows=d.pairs.filter(r=>r.learner===student).sort((a,b)=>Number(b.recurring)-Number(a.recurring)||b.failures-a.failures);
 return '<section class="retention-surface"><div class="retention-section-head"><div><h2>Student evidence</h2><p>Fictional student profiles, not operational student accounts.</p></div><label>Student <select data-student-select>'+d.students.map(r=>'<option value="'+r.learner+'" '+(r.learner===student?'selected':'')+'>'+studentName(r.learner)+(r.known<3?' · limited evidence':r.recurring?' · recurring difficulty':'')+'</option>').join('')+'</select></label></div>'+summaryFor(s)+'<p>'+chip(s.known<3?'Insufficient comparable evidence':s.recurring?s.recurring+' targets to investigate':'No recurring difficulty supported',s.recurring?'amber':'neutral')+' '+(s.recovered?chip(s.recovered+' recent recoveries to monitor','green'):'')+'</p><div class="retention-table-wrap" tabindex="0" role="region" aria-label="Student vocabulary evidence"><table><thead><tr><th>Vocabulary</th><th>Recall accuracy</th><th>Comparable reviews</th><th>Evidence-supported next step</th></tr></thead><tbody>'+rows.map(r=>{const t=d.targets.find(t=>t.target===r.target);return '<tr><th scope="row"><button type="button" class="retention-link" data-target="'+r.target+'">'+escape(t.term)+'</button><small>Unit '+t.unit+'</small></th><td>'+escape(accuracy(r))+'</td><td>'+r.known+'<small>'+r.long_correct+' successful at 28+ days</small></td><td>'+evidenceRecommendation(r)+'</td></tr>';}).join('')+'</tbody></table></div></section>';
 }
 const t=d.targets.find(r=>r.target===target),rows=d.pairs.filter(r=>r.target===target).sort((a,b)=>Number(b.recurring)-Number(a.recurring)||b.failures-a.failures);
 return '<section class="retention-surface retention-vocabulary-list"><div class="retention-section-head"><div><h2>Vocabulary evidence</h2><p>Prioritised by repeated comparable recall difficulty.</p></div></div>'+targetTable(d.targets,{details:true})+'</section><section class="retention-surface" id="retention-target-detail"><div class="retention-section-head"><div><h2>'+escape(t.term)+' · Unit '+t.unit+'</h2><p>'+t.long_correct+' successful reviews at observed intervals of 28+ days.</p></div><label>Vocabulary <select data-target-select>'+d.targets.map(r=>'<option value="'+r.target+'" '+(r.target===target?'selected':'')+'>'+escape(r.term)+'</option>').join('')+'</select></label></div>'+summaryFor(t)+'<div class="retention-table-wrap" tabindex="0" role="region" aria-label="Vocabulary student evidence"><table><thead><tr><th>Student</th><th>Recall accuracy</th><th>Comparable reviews</th><th>Evidence-supported next step</th></tr></thead><tbody>'+rows.map(r=>'<tr><th scope="row"><button class="retention-link" type="button" data-student="'+r.learner+'">'+studentName(r.learner)+'</button></th><td>'+escape(accuracy(r))+'</td><td>'+r.known+'</td><td>'+evidenceRecommendation(r)+'</td></tr>').join('')+'</tbody></table></div></section>';
 }
 function draw(scroll=false){
 root.innerHTML='<section class="sandbox-hub retention-report retention-dashboard">'+header+navigation()+content()+'<details class="retention-surface retention-preview"><summary>My interactive Daily Review preview (separate evidence)</summary><p>'+d.preview.allocated+' review opportunities · '+fraction(d.preview.correct,d.preview.attempts)+' correct · '+d.preview.failures+' failed · '+d.preview.unknownIntervals+' unknown intervals. '+d.preview.open+' open · '+d.preview.missed+' missed.</p><p>These are your own fictional preview records, not part of the fictional class above.</p><div data-retention-preview-report></div></details><details class="retention-surface"><summary>How to interpret this evidence</summary><p>Accuracy includes every completed independent first recall. Coverage is the fraction with a comparable previous completed recall of unchanged content. Repeated difficulty requires at least two unsuccessful known-interval recalls on the same target and an unsuccessful latest recall. Recent recovery means a successful latest recall after repeated difficulty; it does not establish durable improvement. Missing and unknown evidence are not proof of weakness. No automatic homework, no genuine student activation.</p></details></section>';
 root.querySelector('[data-retention-back]').onclick=onBack;
 const previewRoot=root.querySelector('[data-retention-preview-report]');if(previewRoot)renderSandboxRetentionReport(previewRoot,d.preview,{embedded:true});
 for(const button of root.querySelectorAll('[data-view]'))button.onclick=()=>{view=button.dataset.view;draw();root.querySelector('[data-view="'+view+'"]')?.focus();};
 for(const button of root.querySelectorAll('[data-student]'))button.onclick=()=>{student=Number(button.dataset.student);view='student';draw();root.querySelector('[data-student-select]')?.focus();};
 for(const button of root.querySelectorAll('[data-target]'))button.onclick=()=>{target=Number(button.dataset.target);view='target';draw(true);};
 const studentSelect=root.querySelector('[data-student-select]');if(studentSelect)studentSelect.onchange=()=>{student=Number(studentSelect.value);draw();root.querySelector('[data-student-select]')?.focus();};
 const targetSelect=root.querySelector('[data-target-select]');if(targetSelect)targetSelect.onchange=()=>{target=Number(targetSelect.value);draw(true);};
 if(scroll){const section=root.querySelector('#retention-target-detail');section?.scrollIntoView({block:'start'});root.querySelector('[data-target-select]')?.focus({preventScroll:true});}
 }
 draw();
}

export const renderRetentionIntervals=d=>intervalChart(d,{compact:true});
