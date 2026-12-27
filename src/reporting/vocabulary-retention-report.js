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
 const {data,error}=await client.rpc('retention_sandbox_report');
 if(error||data?.scope!=='administrator-synthetic')throw Error('Sandbox retention report unavailable');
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
export function renderSandboxRetentionReport(root,data,{onBack}={}){
 const header='<button type="button" class="sandbox-tool" data-retention-back>← Back to Student Sandbox</button><header class="sandbox-hero"><div><h1>Vocabulary retention</h1><p>Administrator test mode · synthetic records only</p></div><span class="sandbox-mode">Test mode</span></header>';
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
