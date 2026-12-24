// Teacher-only diagnostic rendering. Inputs are a single authorised student-scoped RPC response.
// Practice indicators are not Cambridge grade boundaries.
export const MIN_PATHWAY_EVIDENCE=10;
const PATHWAYS={
  meaning:'Meaning',context:'Context',word_families:'Word Families',
  paraphrasing:'Paraphrasing',precision_use:'Precision & Use',
  spelling_recall:'Spelling & Recall'
};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number.isFinite(Number(v))?Number(v):0;
const format=(a,b)=>num(b)?Math.round(100*num(a)/num(b))+'%':'—';
const isNum=v=>typeof v==='number'&&Number.isFinite(v);
const displayDay = (day, full=false) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day??'')); return m ? `${m[3]}/${m[2]}${full?'/'+m[1]:''}` : '—'; };
const date=v=>v?new Date(v).toLocaleString('en-GB',{timeZone:'Asia/Shanghai',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'—';
export function pathwayStatus(row) {
  if (!row || num(row.attempts)===0) return 'Not attempted';
  if (!num(row.known)) return 'Evidence unavailable';
  if (num(row.known)<MIN_PATHWAY_EVIDENCE) return 'Insufficient evidence';
  if (num(row.known)<num(row.attempts)*0.8) return 'Evidence unavailable';
  const rate=num(row.correct)/num(row.known);
  return rate>=.8?'Strong':rate>=.6?'Developing':'Needs attention';
}
// Priority diagnoses use only identifiable, scored first responses from standard
// practice without presented support; separate sessions are required for recurrence.
export function learningPriorities(data,state={}) {
 if(data?.evidenceContract!=='phase3a-v1')return [];
 const unit=state.intelUnit??'all',path=state.intelPathway??'all';
 const scoped=r=>(unit==='all'||String(r.unit_number)===String(unit))&&(path==='all'||r.pathway_id===path);
 const paths=(data.pathways??[]).filter(r=>scoped(r)&&Number.isInteger(r.unit_number)&&r.unit_number>=1&&r.unit_number<=20&&PATHWAYS[r.pathway_id]&&num(r.diagnostic_known)>=MIN_PATHWAY_EVIDENCE&&num(r.diagnostic_total)>0&&num(r.diagnostic_known)>=.8*num(r.diagnostic_total));
 const byPath=new Map(paths.map(r=>[r.unit_number+':'+r.pathway_id,r]));
 const targets=(data.troubleSpots??[]).filter(r=>scoped(r)&&byPath.has(r.unit_number+':'+r.pathway_id)&&r.occurrence_id&&r.vocabulary_id&&num(r.known)>=3&&num(r.error_sessions)>=2&&num(r.incorrect)>=2)
  .map(r=>({...r,key:'target:'+r.unit_number+':'+r.pathway_id+':'+r.occurrence_id,kind:'target'}));
 const covered=new Set(targets.map(r=>r.unit_number+':'+r.pathway_id));
 const general=paths.filter(r=>!covered.has(r.unit_number+':'+r.pathway_id)&&num(r.diagnostic_correct)/num(r.diagnostic_known)<.6)
  .map(r=>({...r,known:r.diagnostic_known,correct:r.diagnostic_correct,incorrect:r.diagnostic_known-r.diagnostic_correct,key:'path:'+r.unit_number+':'+r.pathway_id,kind:'pathway'}));
 return [...targets,...general].sort((a,b)=>Number(b.kind==='target')-Number(a.kind==='target')||num(b.incorrect)-num(a.incorrect)||num(a.correct)/num(a.known)-num(b.correct)/num(b.known)||a.key.localeCompare(b.key)).slice(0,3);
}
const nextAction={meaning:'Revisit the meaning with a fresh example.',context:'Practise choosing the word in a new context.',word_families:'Practise deriving the correct word form.',paraphrasing:'Model a new equivalent phrase, then check a fresh paraphrase.',precision_use:'Contrast similar words in new sentences.',spelling_recall:'Check first-response typed recall without clues.'};
function scopeLabel(state){return (state.intelUnit&&state.intelUnit!=='all'?'Unit '+state.intelUnit:'All units')+' · '+(PATHWAYS[state.intelPathway]??'All pathways');}
function renderPriorities(data,state){
 const priorities=learningPriorities(data,state),valid=data.evidenceContract==='phase3a-v1';
 return '<section class="sp-card sp-focus-summary"><h3>Learning priorities</h3><p class="sp-muted">'+esc(scopeLabel(state))+' · selected reporting period</p>'+
 (priorities.length?'<ol class="sp-priority-list">'+priorities.map(r=>'<li><strong>Unit '+esc(r.unit_number)+' · '+esc(PATHWAYS[r.pathway_id])+(r.term?' · '+esc(r.term):'')+'</strong><p>'+num(r.correct)+' / '+num(r.known)+' correct · first responses, no presented support'+(r.kind==='target'?' · errors across '+num(r.error_sessions)+' separate practice sessions':'')+'. '+esc(nextAction[r.pathway_id])+'</p><details><summary>Review practice recommendation</summary><p class="sp-muted">Recommend practice with '+(r.kind==='target'?'this vocabulary target as context':'this unit and pathway as context')+' for this student. Exact question assignment is not guaranteed. This is a recommendation, not a homework assignment or an independent assessment.</p><button type="button" class="sp-button" data-action="sp-intel-recommend" data-priority-key="'+esc(r.key)+'">Confirm recommendation</button> <button type="button" class="sp-button" data-action="sp-intel-homework" data-priority-key="'+esc(r.key)+'">Prepare homework</button><span role="status" data-priority-status></span></details></li>').join('')+'</ol>':
 '<p class="sp-muted">'+(valid?'No supported priority meets the evidence rule. Collect more first-response practice on a fresh question where needed.':'First-response diagnostic evidence is unavailable. Collect evidence before diagnosing a weakness.')+'</p>')+
 '<details><summary>Evidence rules</summary><p>At least 10 scored eligible first responses and 80% known-score coverage for a unit/pathway; recurring target errors need at least three scored first responses and errors in two different practice sessions. Repeated first-response records for the same target, question family and session count once. No presented support is a practice condition, not independent attainment. Delayed recall and retention are not established. No improvement is inferred from retries.</p></details></section>';
}
function card(label,value,small){return '<div class="sp-intel-stat"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong><span>'+esc(small)+'</span></div>';}
// Detailed evidence belongs in the workspace's existing statistical help disclosure.
export function renderStudentEvidenceNotes(data) {
 if(!data||data.error)return '';
 const summary=data.summary??{};
 return '<p class="sp-evidence-notes">'+num(summary.known)+' of '+num(summary.attempts)+' attempts have usable correctness evidence. '+num(summary.assisted)+' recorded assisted adaptive attempts; standard presented support is not verified assistance. First-attempt accuracy: '+format(summary.first_correct,summary.first_known)+' ('+num(summary.first_known)+' identifiable first attempts). Practice accuracy is not an examination prediction.</p>';
}
export function renderStudentIntelligence(data,state={}) {
 if(!data)return '<section class="sp-card sp-intel" aria-label="Question performance"><h2>Learning intelligence</h2><p role="status">Loading evidence-based diagnostics…</p></section>';
 if(data.error)return '<section class="sp-card sp-intel"><h2>Learning intelligence</h2><p role="alert">Diagnostic evidence unavailable. The existing progress record is unchanged.</p></section>';
 const summary=data.summary??{},pathways=data.pathways??[],daily=data.daily??[],trouble=data.troubleSpots??[];
 const attempts=num(summary.attempts),known=num(summary.known),correct=num(summary.correct),wrong=num(summary.incorrect);
 const homework=data.homework??[];
 const mapped=pathways.reduce((sum,p)=>sum+num(p.attempts),0);
 const unit=state.intelUnit??'all',path=state.intelPathway??'all';
 const selectableUnits=[...new Set([...pathways,...trouble].map(x=>x.unit_number).filter(x=>Number.isInteger(x)))].sort((a,b)=>a-b);
 const unitSelect='<label>Unit <select data-sp-intel-unit aria-label="Unit"><option value="all">All units</option>'+selectableUnits.map(n=>'<option value="'+n+'"'+(String(unit)===String(n)?' selected':'')+'>Unit '+n+'</option>').join('')+'</select></label>';
 const rows=Object.entries(PATHWAYS).map(([id,label])=>{
  const found=pathways.filter(p=>p.pathway_id===id&&(unit==='all'||String(p.unit_number)===String(unit)));
  const r=found.length?found.reduce((o,p)=>{for(const k of ['attempts','correct','incorrect','known','no_support_correct','no_support_known','diagnostic_correct','diagnostic_known','diagnostic_total','missions_passed'])o[k]=(o[k]??0)+num(p[k]);return o;},{}):null;
  const status=r&&num(r.attempts)?data.evidenceContract==='phase3a-v1'?num(r.diagnostic_known)>=MIN_PATHWAY_EVIDENCE?pathwayStatus({attempts:r.diagnostic_total,known:r.diagnostic_known,correct:r.diagnostic_correct}):'Insufficient evidence':'Evidence unavailable':'Not attempted';
  return '<tr><th scope="row">'+esc(label)+'</th><td>'+num(r?.attempts)+'</td><td>'+'<div class="sp-accuracy-meter"><strong>'+format(r?.correct,r?.known)+'</strong><small>'+num(r?.correct)+' / '+num(r?.known)+' known</small><span><i data-status="'+esc(status)+'" style="width:'+ (num(r?.known)?Math.min(100,100*num(r.correct)/num(r.known)):0)+'%"></i></span></div></td><td>'+(data.evidenceContract==='phase3a-v1'?format(r?.no_support_correct,r?.no_support_known)+'<small>'+num(r?.no_support_correct)+' / '+num(r?.no_support_known)+'</small>':'Unavailable')+'</td><td>'+num(r?.missions_passed)+'</td><td><span class="sp-intel-status" data-status="'+esc(status)+'">'+esc(status)+'</span>'+(data.evidenceContract==='phase3a-v1'&&num(r?.attempts)?'<small>'+num(r.diagnostic_correct)+' / '+num(r.diagnostic_known)+' correct · '+num(r.diagnostic_known)+' / '+num(r.diagnostic_total)+' scored first-response opportunities</small>':'')+'</td></tr>';
 }).join('');
 const filtered=(data.evidenceContract==='phase3a-v1'?trouble:[]).filter(x=>(unit==='all'||String(x.unit_number)===String(unit))&&(path==='all'||x.pathway_id===path));
 const shown=state.intelShowAll?filtered:filtered.slice(0,5);
 const focus=renderPriorities(data,state);
 const trends=state.intelTrend??'attempts';
 const dailyRows=daily.map(d=>{
  const v=trends==='accuracy'?(num(d.known)?100*num(d.correct)/num(d.known):null):trends==='time'?(isNum(d.estimated_seconds)?d.estimated_seconds/60:null):num(d.attempts);
  return {day:d.day,value:v,attempts:num(d.attempts),known:num(d.known)};
 });
 const peak=Math.max(1,...dailyRows.map(d=>d.value??0));
 const step=peak<=4?1:Math.pow(10,Math.floor(Math.log10(peak/4)))*Math.ceil(peak/4/Math.pow(10,Math.floor(Math.log10(peak/4))));
 const max=trends==='accuracy'?100:step*4;
 const metricLabel=v=>v==null?'—':Math.round(v)+(trends==='accuracy'?'%':trends==='time'?'m':'');
 const chart=dailyRows.length?'<div class="sp-trend-frame"><div class="sp-trend-axis" aria-hidden="true">'+[1,.75,.5,.25,0].map(n=>'<span>'+metricLabel(max*n)+'</span>').join('')+'</div><div class="sp-intel-chart" role="group" aria-label="'+esc(dailyRows.map(d=>displayDay(d.day,true)+': '+(d.value==null?'evidence unavailable':metricLabel(d.value))).join('; '))+'">'+dailyRows.slice(-32).map(d=>'<div class="sp-intel-chartday" tabindex="0" title="'+esc(displayDay(d.day,true)+' · '+(d.value==null?'evidence unavailable':metricLabel(d.value)))+'"><div class="sp-trend-column"><i style="height:'+Math.max(0,Math.min(100,100*(d.value??0)/max))+'%;'+(d.value==null?'background:transparent;border:1px dashed #9baeb1;':'')+'"><span>'+esc(metricLabel(d.value))+'</span></i></div><small>'+esc(displayDay(d.day))+'</small></div>').join('')+'</div></div>':'<p class="sp-muted">No dated question attempts in this period.</p>';
 const spotRows=shown.map(x=>{
  const status='Recurring errors · recheck';
  return '<tr><th scope="row">'+esc(x.term)+'</th><td>Unit '+esc(x.unit_number)+'</td><td>'+esc(PATHWAYS[x.pathway_id]??x.pathway_id)+'</td><td><div class="sp-accuracy-meter"><strong>'+format(x.incorrect,x.known)+'</strong><small>'+num(x.incorrect)+' / '+num(x.known)+' errors</small><span><i data-status="Needs attention" style="width:'+Math.min(100,Math.max(0,num(x.known)?100*num(x.incorrect)/num(x.known):0))+'%"></i></span></div></td><td><span class="sp-intel-status" data-status="'+esc(status)+'">'+esc(status)+'</span></td><td>'+esc(date(x.last_evidence??x.last_incorrect))+'</td></tr>';
 }).join('');
 const current=data.currentComparable??{},previous=data.previousComparable??{};
 const comparable=num(previous.attempts)>=20&&num(current.attempts)>=20;
 const attemptDelta=comparable?Math.round(100*(num(current.attempts)-num(previous.attempts))/num(previous.attempts)):null;
 const accuracyComparable=comparable&&num(previous.known)>=20&&num(current.known)>=20
   &&num(previous.known)>=.8*num(previous.attempts)
   &&num(current.known)>=.8*num(current.attempts);
 const accuracyDelta=accuracyComparable?Math.round(100*(num(current.correct)/num(current.known)-num(previous.correct)/num(previous.known))):null;
 const comparison=comparable?'<p class="sp-intel-comparison">Compared with the previous equal-length period · standard practice: '
   +esc(Math.abs(attemptDelta))+'% '+(attemptDelta>=0?'more':'fewer')+' attempts · '
   +num(previous.active_days)+' → '+num(current.active_days)+' practice days'
   +(accuracyComparable?' · descriptive accuracy difference '+(accuracyDelta>=0?'+':'')+accuracyDelta+' percentage points ('+num(previous.correct)+' / '+num(previous.known)+' → '+num(current.correct)+' / '+num(current.known)+' known scores; content and condition comparability unverified; not evidence of growth)':' · accuracy comparison unavailable')
   +'</p>':'';
 const history=data.history??[],historyLoaded=Boolean(state.intelHistoryLoaded);
 const activeHomework=homework.filter(a=>a.status!=='cancelled');
 const completedHomework=activeHomework.filter(a=>['completed','completed_late'].includes(a.status));
 const onTime=activeHomework.filter(a=>a.status==='completed');
 const overdue=activeHomework.filter(a=>a.status==='overdue');
 const outstanding=activeHomework.filter(a=>!['completed','completed_late'].includes(a.status));
 const homeworkRows=homework.slice(0,state.intelHomeworkAll?250:8).map(a=>'<tr><th scope="row"><button class="sp-button" data-action="homework-centre" data-homework-id="'+esc(a.id)+'">'+esc(a.title)+'</button></th><td>Unit '+esc(a.unit_number)+' · '+esc(PATHWAYS[a.pathway_id]??a.pathway_id)+(num(a.target_count)>0?' · '+num(a.target_count)+' targets':'')+'</td><td>'+num(a.progress)+' / '+num(a.mission_target)+(num(a.target_count)>0?' rounds':'')+'</td><td>'+'<span class="sp-homework-status" data-status="'+esc(a.status)+'">'+esc(a.status.replaceAll('_',' '))+'</span>'+(a.intervention_reviewed_at?'<br><small>Practice reviewed</small>':'')+'</td><td>'+esc(date(a.assigned_at))+'</td><td>'+esc(date(a.due_at))+'</td><td>'+esc(date(a.completed_at))+'</td></tr>').join('');

 const tab=state.studentIntelTab??'all';
 const show=(...tabs)=>tab==='all'||tabs.includes(tab);
 return '<section class="sp-intel" aria-label="Learning intelligence">'
  +(show('overview')?focus:'')
  +(show('overview','performance')?'<div class="sp-section-head"><div><p class="sp-kicker">Vocabulary practice · all units and pathways · selected period</p><h2>Question performance</h2></div></div>'
  +'<div class="sp-intel-stats">'+card('Recorded attempts',attempts,'Includes retries')+card('Overall accuracy',format(correct,known),correct+' correct · '+wrong+' incorrect')+card('First-attempt accuracy',format(summary.first_correct,summary.first_known),num(summary.first_correct)+' / '+num(summary.first_known)+' scored first responses')+card('No presented support',data.evidenceContract==='phase3a-v1'?format(summary.no_support_correct,summary.no_support_known):'—',data.evidenceContract==='phase3a-v1'?num(summary.no_support_correct)+' / '+num(summary.no_support_known)+' scored standard attempts':'Presented support evidence unavailable')+'</div>'
  +'<section class="sp-card"><div class="sp-person-head"><h3>Daily performance</h3><div class="sp-intel-toggle"><button class="sp-button" data-action="sp-intel-trend" data-trend="attempts" aria-pressed="'+(trends==='attempts')+'">Attempts</button><button class="sp-button" data-action="sp-intel-trend" data-trend="accuracy" aria-pressed="'+(trends==='accuracy')+'">Accuracy</button><button class="sp-button" data-action="sp-intel-trend" data-trend="time" aria-pressed="'+(trends==='time')+'">Time · est.</button></div></div>'+chart+comparison+'</section>':'')
  +(show('performance')?'<section class="sp-card sp-pathway-performance"><div class="sp-person-head"><h3>Vocabulary pathway performance</h3>'+unitSelect+'</div><p class="sp-muted">Statuses require at least '+MIN_PATHWAY_EVIDENCE+' scored first responses without presented support and 80% known-score coverage. Accuracy includes retries; counts use known scores. Pathway filter applies to trouble spots and history, not these six rows. Not formal IGCSE grades.'+(attempts>mapped?' Across all units, '+(attempts-mapped)+' attempts lack a mapped pathway.':'')+'</p><div class="sp-table-wrap"><table class="sp-table sp-fixed-pathway-table"><colgroup><col style="width:23%"><col style="width:12%"><col style="width:16%"><col style="width:15%"><col style="width:14%"><col style="width:20%"></colgroup><thead><tr><th>Pathway</th><th>Attempts</th><th>Accuracy</th><th>No presented support</th><th>Missions passed</th><th>Status</th></tr></thead><tbody>'+rows+'</tbody></table></div></section>':'')
  +(show('trouble')?'<section class="sp-card sp-trouble-spots"><div class="sp-person-head"><div><h3>Vocabulary trouble spots</h3><p class="sp-muted">First responses without presented support · at least three scored attempts and errors in two distinct practice sessions. Up to 50 targets.</p></div><div class="sp-intel-toggle"><label>Pathway <select data-sp-intel-pathway aria-label="Pathway"><option value="all">All pathways</option>'+Object.entries(PATHWAYS).map(([id,name])=>'<option value="'+id+'"'+(path===id?' selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label></div></div>'
  +'<div class="sp-table-wrap"><table class="sp-table sp-fixed-trouble-table"><colgroup><col style="width:19%"><col style="width:10%"><col style="width:19%"><col style="width:15%"><col style="width:21%"><col style="width:16%"></colgroup><thead><tr><th>Target</th><th>Unit</th><th>Pathway</th><th>Errors</th><th>Status</th><th>Most recent evidence</th></tr></thead><tbody>'+(spotRows||'<tr class="sp-trouble-empty"><td colspan="6">No recurring first-response errors with sufficient evidence.</td></tr>')+'</tbody></table></div><div class="sp-trouble-footer">'
  +(filtered.length>5?'<button class="sp-button" data-action="sp-intel-more">'+(state.intelShowAll?'Show top five':'Show all '+filtered.length+' trouble spots')+'</button>':'')+'</div></section>'+(tab==='trouble'?focus:''):'')
  +(show('homework')?'<section class="sp-card sp-intel-homework"><div class="sp-person-head"><div><h3>Individual homework history</h3><p class="sp-muted">Lifetime visible assignments · established Homework Centre rules.</p></div></div>'
  +'<div class="sp-intel-homework-stats"><span><strong>'+activeHomework.length+'</strong> assigned</span><span><strong>'+completedHomework.length+'</strong> completed</span><span><strong>'+outstanding.length+'</strong> outstanding</span><span><strong>'+overdue.length+'</strong> overdue</span><span><strong>'+format(onTime.length,completedHomework.length)+'</strong> on-time among completed</span></div>'
  +(homeworkRows?'<div class="sp-table-wrap"><table class="sp-table"><thead><tr><th>Assignment</th><th>Target</th><th>Progress</th><th>Status</th><th>Assigned</th><th>Deadline</th><th>Completed</th></tr></thead><tbody>'+homeworkRows+'</tbody></table></div>':'<p class="sp-muted">No visible homework records.</p>')
  +(homework.length>8?'<button class="sp-button" data-action="sp-intel-homework-more">'+(state.intelHomeworkAll?'Show recent homework':'Show all '+homework.length+' assignments')+'</button>':'')
  +'</section>':'')
  +(show('performance')?'<details class="sp-card sp-intel-history" '+(state.intelHistoryOpen?'open':'')+'><summary>Detailed attempt history <small>On-demand · '+esc(scopeLabel(state))+' · '+(historyLoaded?num(data.historyTotal)+' recorded attempts':'load to see count')+'</small></summary>'
  +(historyLoaded?'<div class="sp-table-wrap"><table class="sp-table"><thead><tr><th>Time (China)</th><th>Word</th><th>Unit / Pathway</th><th>Practice</th><th>Outcome</th><th>Result</th><th>Evidence condition</th></tr></thead><tbody>'+history.map(x=>'<tr><td>'+esc(date(x.recorded_at))+'</td><td>'+esc(x.vocabulary_target??'Unavailable')+'</td><td>Unit '+esc(x.unit_number??'—')+' · '+esc(PATHWAYS[x.pathway_id]??x.pathway_id??'—')+'</td><td>'+esc(x.source==='adaptive'?'Adaptive':'Standard')+'<small>'+esc(x.question_family??'')+'</small></td><td>'+esc(x.mission_outcome??'—')+'</td><td>'+esc(x.correct===true?'Correct':x.correct===false?'Incorrect':'Unknown')+'</td><td>'+esc(x.source==='standard'?(x.presented_support==='none'?'No presented support':x.presented_support==='light'?'Light presented support':'Unavailable'):(x.assisted===true?'Recorded assistance':x.assisted===false?'No recorded assistance':'Unavailable'))+'</td></tr>').join('')+'</tbody></table></div><div class="sp-intel-toggle"><button class="sp-button" data-action="sp-intel-page" data-direction="-1" '+(!state.intelOffset?'disabled':'')+'>Previous</button><span>'+(num(state.intelOffset)+1)+'–'+Math.min(num(state.intelOffset)+20,num(data.historyTotal))+' of '+num(data.historyTotal)+'</span><button class="sp-button" data-action="sp-intel-page" data-direction="1" '+(num(state.intelOffset)+20>=num(data.historyTotal)?'disabled':'')+'>Next</button></div>':'<button class="sp-button" data-action="sp-intel-history">Load question history</button>')+'</details>':'')
  +'</section>';
}
