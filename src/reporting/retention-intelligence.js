// Administrator-only fictional retention intelligence. Never accepts real IDs.
const DAY=86400;
const bands=[DAY,3*DAY,7*DAY,14*DAY,28*DAY,56*DAY,Infinity];
const key=(s,t)=>s+':'+t;
const rate=(c,n)=>n?100*c/n:null;
const score=rows=>({correct:rows.filter(r=>r.correct===true).length,n:rows.length});
const bucket=gap=>gap===null?null:bands.findIndex(b=>gap<b);
export function reconcileChronology(d){
 if(d?.scope!=='administrator-synthetic'||d.schema!=='retention-dashboard-v2'||!Array.isArray(d.chronology)||!d.chronology.length)return null;
 const groups=new Map(), all=[];
 for(const row of d.chronology){
  if(!Array.isArray(row)||row.length!==5)return null;
  const [learner,target,offset,correct,gap]=row;
  if(!Number.isInteger(learner)||learner<1||learner>20||!Number.isInteger(target)||target<1||target>20||!Number.isInteger(offset)||offset< -89*DAY||offset>0||!(correct===null||typeof correct==='boolean')||!(gap===null||Number.isInteger(gap)&&gap>0))return null;
  const k=key(learner,target), r={learner,target,offset,day:Math.floor(offset/DAY),correct,gap,bucket:bucket(gap)};
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(r); all.push(r);
 }
 if(groups.size!==d.pairs.length||all.length!==d.allocated)return null;
 if(all.filter(r=>r.correct===null&&r.offset===0).length!==d.open||all.filter(r=>r.correct===null&&r.offset<0).length!==d.missed)return null;
 for(const p of d.pairs){
  const rows=groups.get(key(p.learner,p.target));if(!rows)return null;
  rows.sort((a,b)=>a.offset-b.offset);
  let previous=null,last=null,known=0,long=0,knownFailures=0,correct=0,attempts=0;
  for(let i=0;i<rows.length;i++){
   const r=rows[i];if(i&&r.offset===rows[i-1].offset)return null;
   if(r.correct===null){if(r.gap!==null)return null;continue;}
   if(r.gap!==(previous===null?null:r.offset-previous))return null;
   previous=r.offset;last=r.correct;attempts++;if(r.correct)correct++;
   if(r.gap!==null){known++;if(!r.correct)knownFailures++;if(r.correct&&r.gap>=28*DAY)long++;}
  }
  if(rows.length!==p.allocated||attempts!==p.attempts||correct!==p.correct||attempts-correct!==p.failures||known!==p.known||long!==p.long_correct||knownFailures!==p.known_failures||last!==p.latest_correct)return null;
 }
 for(const i of d.intervals){
  const rows=all.filter(r=>r.bucket===i.bucket&&r.correct!==null), s=score(rows);
  if(s.n!==i.attempts||s.correct!==i.correct||(rows.length?Math.min(...rows.map(r=>r.gap)):null)!==i.min_seconds||(rows.length?Math.max(...rows.map(r=>r.gap)):null)!==i.max_seconds)return null;
 }
 return all;
}
// Equal duration windows, same fictional learner, target and interval band.
 // Use the most recent min(counts) distinct first recalls per stratum in each
 // window. No retry, missing outcome, unknown interval or unmatched stratum.
export function matchedPeriods(rows,windows,min=20){
 const strata=new Map();
 for(const r of rows){
  if(r.correct===null||r.bucket===null)continue;
  const i=windows.findIndex(w=>r.day>=w.start&&r.day<=w.end);if(i<0)continue;
  const k=key(r.learner,r.target)+':'+r.bucket;
  if(!strata.has(k))strata.set(k,windows.map(()=>[]));
  strata.get(k)[i].push(r);
 }
 const samples=windows.map(()=>[]);let matchedStrata=0;
 for(const sets of strata.values()){
  const n=Math.min(...sets.map(s=>s.length));if(!n)continue;
  matchedStrata++;
  sets.forEach((s,i)=>samples[i].push(...s.sort((a,b)=>a.offset-b.offset).slice(-n)));
 }
 const points=samples.map(score),n=points[0]?.n||0;
 const sufficient=n>=min;
 return {points,n,matchedStrata,sufficient,change:sufficient?rate(points.at(-1).correct,n)-rate(points[0].correct,n):null};
}
function periods(days,count){
 const length=days/count;
 return Array.from({length:count},(_,i)=>({start:1-days+i*length,end:1-days+(i+1)*length-1}));
}
export const statuses=['Secure retention','Improving','Persistent difficulty','Insufficient evidence','Monitor'];
function pairEvidence(rows,half){
 const completed=rows.filter(r=>r.correct!==null).sort((a,b)=>a.offset-b.offset);
 const known=completed.filter(r=>r.gap!==null), latest=completed.at(-1), lastTwo=completed.slice(-2);
 const comparison=matchedPeriods(completed,half,2);
 const recent=score(completed.filter(r=>r.day>=half[1].start));
 const recurring=known.filter(r=>!r.correct).length>=2&&latest?.correct===false;
 const sustained=lastTwo.length===2&&lastTwo.every(r=>r.correct&&r.gap!==null)&&latest.day>=half[1].start;
 const secure=sustained&&lastTwo.every(r=>r.gap>=7*DAY);
 const improving=sustained&&comparison.sufficient&&comparison.change>=10;
 const status=recurring?statuses[2]:secure?statuses[0]:improving?statuses[1]:known.length<3?statuses[3]:statuses[4];
 return {completed,known:known.length,latest,comparison,recent,recurring,sustained,secure,improving,status};
}
export function retentionIntelligence(d,rows,days=90){
 if(![30,60,90].includes(days))days=90;
 const selected=rows.filter(r=>r.day>=1-days), half=periods(days,2), chartWindows=periods(days,3);
 const completed=selected.filter(r=>r.correct!==null), pairs=new Map();
 for(const r of selected){const k=key(r.learner,r.target);if(!pairs.has(k))pairs.set(k,[]);pairs.get(k).push(r);}
 const evidence=new Map([...pairs].map(([k,v])=>[k,pairEvidence(v,half)]));
 const summarise=(subset)=>{
  const done=subset.filter(r=>r.correct!==null), comparison=matchedPeriods(done,half), chart=matchedPeriods(done,chartWindows);
  const points=chartWindows.map((window,i)=>({...window,...(chart.sufficient?chart.points[i]:score(done.filter(r=>r.day>=window.start&&r.day<=window.end)))}));
  return {accuracy:score(done),allocated:subset.length,comparison,points,chartMatched:chart.sufficient,chartN:chart.n,recent:score(done.filter(r=>r.day>=half[1].start))};
 };
 const students=d.students.map(s=>{
  const id=s.learner,p=d.targets.map(t=>({target:t.target,...(evidence.get(key(id,t.target))??{known:0,comparison:{sufficient:false,change:null},recent:{n:0,correct:0},status:statuses[3]})}));
  const summary=summarise(selected.filter(r=>r.learner===id));
  const recurring=p.filter(r=>r.recurring).length,secure=p.filter(r=>r.secure).length,improving=p.filter(r=>r.improving).length;
  const delta=summary.comparison.change;
  return {...summary,id,pairs:p,recurring,secure,improving,declining:delta!==null&&delta<=-10,sustained:delta!==null&&delta>=10&&improving>=2,limited:delta===null,stable:delta!==null&&Math.abs(delta)<10};
 });
 const targets=d.targets.map(t=>{
  const p=students.map(s=>({learner:s.id,...s.pairs.find(r=>r.target===t.target)})), summary=summarise(selected.filter(r=>r.target===t.target));
  const affected=p.filter(r=>r.recurring).length,secure=p.filter(r=>r.secure).length,improving=p.filter(r=>r.improving).length,covered=p.filter(r=>r.known>=3).length;
  const status=affected>=2?statuses[2]:secure>=5&&covered/students.length>=.75&&secure/covered>=.8?statuses[0]:summary.comparison.change>=10&&summary.comparison.sufficient&&improving>=2?statuses[1]:covered<5||!summary.comparison.sufficient?statuses[3]:statuses[4];
  return {...t,...summary,pairs:p,affected,secure,improving,covered,status};
 });
 return {...summarise(selected),days,half,students,targets,recurring:students.filter(s=>s.recurring>0),declining:students.filter(s=>s.declining),improving:students.filter(s=>s.sustained),limited:students.filter(s=>s.limited),stable:students.filter(s=>s.stable),secure:targets.filter(t=>t.status===statuses[0]),priority:targets.filter(t=>t.affected>0).sort((a,b)=>b.affected-a.affected||a.target-b.target)};
}

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v)=>v===null?'—':Math.round(v)+'%';
const acc=s=>fmt(rate(s.correct,s.n));
const frac=s=>s.correct+' / '+s.n;
const pp=v=>v===null?'—':(v>0?'+':'')+v.toFixed(1)+' pp';
const name=id=>'Student '+String(id).padStart(2,'0');
const tone=status=>status===statuses[0]||status===statuses[1]?'green':status===statuses[2]?'amber':'neutral';
const badge=status=>'<span class="retention-chip" data-tone="'+tone(status)+'">'+esc(status)+'</span>';
const changeTone=c=>c.change===null?'neutral':c.change>=10?'green':c.change<=-10?'amber':'blue';
const metric=(label,value,detail,tone='neutral')=>'<div class="retention-metric" data-tone="'+tone+'"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong><small>'+esc(detail)+'</small></div>';
const studentLink=id=>'<button type="button" class="retention-link" data-student="'+id+'">'+name(id)+'</button>';
const targetLink=t=>'<button type="button" class="retention-link" data-target="'+t.target+'">'+esc(t.term)+'</button><small>Unit '+t.unit+'</small>';
const heading=(title,caption='')=>'<h2>'+esc(title)+'</h2>'+(caption?'<p>'+esc(caption)+'</p>':'');
const box=(content,cls='')=>'<section class="retention-surface '+cls+'">'+content+'</section>';
const detail=(title,content)=>'<details class="retention-surface"><summary>'+esc(title)+'</summary>'+content+'</details>';
const dateAt=(d,day)=>{const date=new Date(d.endDay+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+day);return date.toISOString().slice(5,10).replace('-','/');};
const evidenceWindow=(d,w)=>dateAt(d,w.start)+'–'+dateAt(d,w.end);
function comparison(summary,d,half){
 const c=summary.comparison;
 if(!c.sufficient)return '<div class="ri-compare ri-limited"><strong>Not enough comparable evidence</strong><small>'+c.n+' matched recalls per period · minimum 20</small></div>';
 return '<div class="ri-compare"><div><small>Earlier · '+evidenceWindow(d,half[0])+'</small><strong>'+acc(c.points[0])+'</strong><small>'+frac(c.points[0])+'</small></div><div class="ri-change" data-direction="'+(c.change>=10?'up':c.change<=-10?'down':'stable')+'">'+pp(c.change)+'</div><div><small>Recent · '+evidenceWindow(d,half[1])+'</small><strong>'+acc(c.points[1])+'</strong><small>'+frac(c.points[1])+'</small></div></div><p class="ri-caption">'+c.n+' matched recalls per period · '+c.matchedStrata+' learner/word/interval combinations</p>';
}
function chronologyChart(s,d,half){
 const points=s.points, bounds={left:42,right:570,top:13,bottom:130};
 const xs=points.map((_,i)=>bounds.left+18+i*(bounds.right-bounds.left-36)/(points.length-1));
 const y=value=>bounds.bottom-(bounds.bottom-bounds.top)*value/100;
 const values=points.map(p=>rate(p.correct,p.n));
 const segments=values.map((v,i)=>i>0&&v!==null&&values[i-1]!==null?'<line x1="'+xs[i-1]+'" y1="'+y(values[i-1])+'" x2="'+xs[i]+'" y2="'+y(v)+'" stroke="#087f83" stroke-width="3" stroke-linecap="round"/>':'').join('');
 const labels=points.map((p,i)=>'<div><strong>'+acc(p)+'</strong><small>'+evidenceWindow(d,p)+'</small><small>'+frac(p)+' recalls</small></div>').join('');
 const title=s.chartMatched?'Matched chronological recall':'Chronological recall (descriptive)';
 const context=s.chartMatched?'Same learner, word and interval band across all three periods.':'Question mix or intervals differ; this line alone does not establish progress.';
 const chart=values.some(v=>v!==null)?'<svg class="ri-chart" viewBox="0 0 600 145" role="img" aria-label="'+esc(title+'; '+points.map(p=>evidenceWindow(d,p)+': '+acc(p)+' ('+frac(p)+')').join('; '))+'">'+[0,50,100].map(v=>'<line x1="42" x2="570" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#dce6e8"/><text x="34" y="'+(y(v)+4)+'" text-anchor="end" fill="#45616e" font-size="11">'+v+'%</text>').join('')+segments+values.map((v,i)=>v===null?'':'<circle cx="'+xs[i]+'" cy="'+y(v)+'" r="5" fill="#087f83" stroke="white" stroke-width="2" tabindex="0" role="img" aria-label="'+esc(evidenceWindow(d,points[i])+': '+acc(points[i])+' · '+frac(points[i]))+'"><title>'+esc(evidenceWindow(d,points[i])+': '+acc(points[i])+' · '+frac(points[i]))+'</title></circle>').join('')+'</svg><div class="ri-chart-labels">'+labels+'</div>':'<p class="ri-empty">No completed recall evidence in this range.</p>';
 return box(heading('Retention over time',title)+chart+'<p class="ri-caption">'+esc(context)+'</p>'+comparison(s,d,half),'ri-progress');
}
function table(headers,rows,label){
 if(!rows.length)return '<p class="ri-empty">No matching evidence in this range.</p>';
 return '<div class="retention-table-wrap" tabindex="0" role="region" aria-label="'+esc(label)+'"><table><thead><tr>'+headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr><th scope="row">'+row[0]+'</th>'+row.slice(1).map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
const recentCell=r=>'<strong>'+acc(r.recent)+'</strong><small>'+frac(r.recent)+'</small>';
const changeCell=r=>r.comparison.sufficient?'<strong>'+pp(r.comparison.change)+'</strong><small>'+r.comparison.n+' matched</small>':'<span class="ri-muted">—</span>';
const targetRows=rows=>table(['Vocabulary','Recent recall','Change','Recurring difficulty','Learning status'],rows.map(t=>[targetLink(t),recentCell(t),changeCell(t),t.affected+' / '+t.pairs.length+' students<small>'+t.secure+' secure · '+t.covered+' evidenced</small>',badge(t.status)]),'Vocabulary learning priorities');
const pairRows=(pairs,targets)=>!pairs.some(p=>p.completed?.length)?'<p class="ri-empty">Insufficient evidence: no completed independent recall in this period.</p>':table(['Vocabulary','Recent recall','Change','Learning status'],pairs.map(p=>[targetLink(targets.find(t=>t.target===p.target)),recentCell(p),changeCell(p),badge(p.status)]),'Student vocabulary evidence');
const groups=[['recurring','Persistent difficulty','amber'],['declining','Declining performance','amber'],['improving','Sustained improvement','green'],['limited','Insufficient comparison','neutral'],['stable','Comparable stable','neutral']];
function studentGroups(a){
 return '<div class="ri-groups">'+groups.map(([id,label,tone])=>'<div class="ri-group" data-tone="'+tone+'"><div><button type="button" class="retention-link" data-group="'+id+'">'+esc(label)+'</button><strong>'+a[id].length+'</strong></div><small>'+a[id].slice(0,4).map(s=>studentLink(s.id)).join(' · ')+(a[id].length>4?' · <button type="button" class="retention-link" data-group="'+id+'">View all</button>':a[id].length?'':'None')+'</small></div>').join('')+'</div>';
}
function actionPanel(a){
 const shared=a.priority.filter(t=>t.affected>=2);
 const atRisk=[...new Set([...a.recurring,...a.declining].map(s=>s.id))];
 return box(heading('What to teach next')+'<ol class="ri-actions"><li><strong>Whole-class reinforcement</strong><span>'+(shared.length?shared.slice(0,3).map(t=>'<button type="button" class="retention-link" data-target="'+t.target+'">'+esc(t.term)+'</button> ('+t.affected+')').join(' · '):'No shared recurring difficulty supported.')+'</span></li><li><strong>Targeted support</strong><span>'+(atRisk.length?atRisk.length+' students with recurring difficulty or declining comparison · '+atRisk.slice(0,3).map(studentLink).join(', '):'None indicated in this window.')+'</span></li><li><strong>Independent follow-up</strong><span>'+(a.limited.length?a.limited.length+' students need comparable recall evidence.':'Check delayed recall after practice.')+' No linked intervention outcome in this fictional report.</span></li></ol><p class="ri-caption">Review priorities only · no assignment or notification.</p>','ri-teaching');
}
function metricsClass(a){
 const c=a.comparison, support=new Set([...a.recurring,...a.declining].map(s=>s.id)).size;
 return '<div class="retention-metrics">'+metric('Independent recall accuracy',acc(a.accuracy),frac(a.accuracy)+' first recalls','green')+metric('Comparable change',pp(c.change),c.sufficient?acc(c.points[0])+' → '+acc(c.points[1])+' · '+c.n+' matched':'Insufficient matched evidence',changeTone(c))+metric('Secure targets (evidenced learners)',a.secure.length,a.secure.length+' / '+a.targets.length+' targets','blue')+metric('Students requiring support',support,support+' / '+a.students.length+' · overlapping indicators','amber')+'</div>';
}
function statusSummary(a){
 return '<div class="ri-statuses">'+statuses.map(status=>'<button type="button" class="ri-status" data-status="'+esc(status)+'" data-tone="'+tone(status)+'"><strong>'+a.targets.filter(t=>t.status===status).length+'</strong><span>'+esc(status)+'</span></button>').join('')+'</div>';
}
function detailsFor(p){
 return '<div class="ri-evidence"><p>Completed: '+p.accuracy.n+' of '+p.allocated+' opportunities. Missing reviews are not failed recalls.</p><p>Comparison: '+p.comparison.n+' matched per period. Only unchanged fictional learner/target and elapsed interval band are matched.</p></div>';
}
export function renderRetentionIntelligence(root,d,rows,{onBack,renderPreview,renderIntervals}){
 let view='class',days=90,student=d.students[0].learner,target=d.targets[0].target,group='all',status='all';
 function draw(focus){
 const a=retentionIntelligence(d,rows,days), s=a.students.find(x=>x.id===student),t=a.targets.find(x=>x.target===target);
 const nav='<nav class="retention-nav" aria-label="Retention report views">'+[['class','Class overview'],['student','Student evidence'],['target','Vocabulary evidence'],['preview','Daily Review preview']].map(([id,label])=>'<button type="button" data-view="'+id+'" aria-pressed="'+(view===id)+'">'+label+'</button>').join('')+'</nav>';
 const range='<label class="ri-range">Report period <select data-range aria-label="Report period">'+[90,60,30].map(n=>'<option value="'+n+'" '+(n===days?'selected':'')+'>Last '+n+' days</option>').join('')+'</select></label>';
 let content='';
 if(view==='class'){
  const prioritized=[...a.priority,...a.targets.filter(t=>!t.affected)].slice(0,5);
  content=metricsClass(a)+'<div class="ri-top">'+chronologyChart(a,d,a.half)+actionPanel(a)+'</div><div class="ri-bottom">'+box(heading('Vocabulary development')+statusSummary(a)+targetRows(prioritized)+'<button type="button" class="retention-link" data-view="target">All vocabulary →</button>','ri-vocabulary')+box(heading('Student learning priorities','Indicators can overlap; insufficient evidence is not difficulty.')+studentGroups(a),'ri-students')+'</div>';
 }else if(view==='student'){
  const list=group==='all'?[]:a[group];
  const priority=s.pairs.filter(p=>p.recurring).slice(0,5);
  content=box('<div class="retention-section-head"><div>'+heading('Student evidence',name(student)+' · fictional student')+'</div><label>Student <select data-student-select>'+a.students.map(x=>'<option value="'+x.id+'" '+(x.id===student?'selected':'')+'>'+name(x.id)+'</option>').join('')+'</select></label></div><div class="ri-group-select"><label>Learning indicator <select data-group-select><option value="all">All students</option>'+groups.map(([id,label])=>'<option value="'+id+'" '+(id===group?'selected':'')+'>'+label+'</option>').join('')+'</select></label><div>'+list.map(x=>studentLink(x.id)).join(' · ')+'</div></div>')+
  '<div class="retention-metrics">'+metric('Independent recall accuracy',acc(s.accuracy),frac(s.accuracy)+' first recalls','green')+metric('Comparable change',pp(s.comparison.change),s.comparison.sufficient?s.comparison.n+' matched per period':'Insufficient comparison',changeTone(s.comparison))+metric('Secure vocabulary',s.secure,s.secure+' / '+s.pairs.length+' targets','green')+metric('Persistent difficulty',s.recurring,s.recurring+' targets','amber')+'</div><div class="ri-top">'+chronologyChart(s,d,a.half)+box(heading('Next learning priorities')+(priority.length?'<ul class="ri-actions">'+priority.map(p=>'<li>'+targetLink(a.targets.find(t=>t.target===p.target))+'<span>Reinforce · '+acc(p.recent)+' recent recall</span></li>').join('')+'</ul>':'<p>No repeated difficulty supported in this window.</p>')+'<p>Reassess independently after practice. No linked intervention or comparable intervention follow-up is available.</p>','ri-teaching')+'</div>'+box(heading('Vocabulary learning status')+pairRows([...s.pairs].sort((x,y)=>Number(!!y.recurring)-Number(!!x.recurring)||Number(!!y.improving)-Number(!!x.improving)),a.targets))+detail('Detailed student recall evidence',detailsFor(s)+(s.accuracy.n?table(['Vocabulary','All completed','Known intervals','Latest result'],s.pairs.map(p=>[targetLink(a.targets.find(t=>t.target===p.target)),p.completed?frac(score(p.completed)):'—',String(p.known),p.latest?p.latest.correct?'Correct':'Unsuccessful':'No evidence']),'Student detailed recall'):'<p class="ri-empty">No completed recall evidence to inspect.</p>'));
 }else if(view==='target'){
  const list=status==='all'?a.targets:a.targets.filter(x=>x.status===status);
  content=box('<div class="retention-section-head">'+heading('Vocabulary evidence')+'<label>Learning status <select data-status-select><option value="all">All vocabulary</option>'+statuses.map(x=>'<option '+(x===status?'selected':'')+'>'+x+'</option>').join('')+'</select></label></div>'+statusSummary(a)+targetRows(list),'ri-vocabulary-list')+box('<div class="retention-section-head"><div>'+heading(t.term+' · Unit '+t.unit,'Fictional vocabulary target')+'</div><label>Vocabulary <select data-target-select>'+a.targets.map(x=>'<option value="'+x.target+'" '+(x.target===target?'selected':'')+'>'+esc(x.term)+'</option>').join('')+'</select></label></div><div class="retention-metrics retention-detail-metrics">'+metric('Recent recall',acc(t.recent),frac(t.recent)+' first recalls','green')+metric('Comparable change',pp(t.comparison.change),t.comparison.sufficient?t.comparison.n+' matched':'Insufficient comparison',changeTone(t.comparison))+metric('Affected students',t.affected,t.affected+' / '+t.pairs.length+' students','amber')+'</div>'+badge(t.status),'ri-target-detail')+chronologyChart(t,d,a.half)+box(heading('Student evidence')+(t.accuracy.n?table(['Student','Recent recall','Change','Learning status'],[...t.pairs].sort((x,y)=>Number(!!y.recurring)-Number(!!x.recurring)).map(p=>[studentLink(p.learner),recentCell(p),changeCell(p),badge(p.status)]),'Vocabulary student evidence'):'<p class="ri-empty">Insufficient evidence: no completed independent recall in this period.</p>'))+detail('Detailed vocabulary evidence',detailsFor(t));
 }else content=box(heading('My interactive Daily Review preview','Separate from the fictional class evidence.')+'<p>'+d.preview.allocated+' review opportunities · '+d.preview.failures+' failed · '+d.preview.unknownIntervals+' unknown intervals. '+d.preview.open+' open · '+d.preview.missed+' missed.</p><div data-retention-preview-report></div>','retention-preview');
 if(view!=='preview'){
 const filtered=rows.filter(r=>r.day>=1-days&&(view==='student'?r.learner===student:view==='target'?r.target===target:true)&&r.correct!==null);
 const intervalData={unknownIntervals:filtered.filter(r=>r.bucket===null).length,intervals:bands.map((_,i)=>{const records=filtered.filter(r=>r.bucket===i),sc=score(records);return {bucket:i,attempts:sc.n,correct:sc.correct,failures:sc.n-sc.correct,min_seconds:records.length?Math.min(...records.map(r=>r.gap)):null,max_seconds:records.length?Math.max(...records.map(r=>r.gap)):null};})};
 const scope=view==='student'?s:view==='target'?t:a;
 content+='<p class="ri-participation">Participation: <strong>'+scope.accuracy.n+' / '+scope.allocated+'</strong> opportunities completed · completion is not learning.</p>'+detail('Recall by elapsed interval · secondary evidence',filtered.some(r=>r.bucket!==null)?renderIntervals(intervalData):'<p>No comparable elapsed-interval evidence in this range.</p>')+detail('How to interpret the learning evidence','<p>Equal-length periods use the same fictional learner, word and elapsed interval band; each stratum contributes the same number of its most recent distinct first recalls to each period. Minimum 20 matched recalls per class/student/target comparison, 2 per individual word. A 10 percentage-point change is a review signal, not a statistical or causal conclusion. Secure = two latest independent successful recalls, each after at least 7 days, latest in the recent half. Class target secure = at least 80% of sufficiently evidenced learners (at least 3 known recalls), at least 75% of the class evidenced, and at least five secure. Any shared recurring difficulty takes priority. Persistent difficulty = at least two unsuccessful known-interval recalls and latest unsuccessful; class priority = two or more affected students. Sustained improvement requires both matched change and repeated recent success; a single recovery is not enough. Monitor means the evidence supports neither a secure nor a persistent/improving label. No genuine activation or automatic homework.</p>');
 }
 root.innerHTML='<section class="sandbox-hub retention-report retention-dashboard retention-intelligence"><button type="button" class="sandbox-tool" data-retention-back>← Back to Student Sandbox</button><header class="retention-header"><div><h1>Vocabulary retention</h1><p>Fictional class · '+d.students.length+' students · '+esc(evidenceWindow(d,{start:1-days,end:0}))+' · China time</p></div><span class="retention-chip">Sandbox only</span></header><div class="ri-nav">'+nav+(view==='preview'?'':range)+'</div>'+content+'</section>';
 root.querySelector('[data-retention-back]').onclick=onBack;
 if(view==='preview')renderPreview(root.querySelector('[data-retention-preview-report]'),d.preview);
 for(const b of root.querySelectorAll('[data-view]'))b.onclick=()=>{view=b.dataset.view;group='all';status='all';draw('[data-view="'+view+'"]');};
 for(const b of root.querySelectorAll('[data-student]'))b.onclick=()=>{student=Number(b.dataset.student);view='student';draw('[data-student-select]');};
 for(const b of root.querySelectorAll('[data-target]'))b.onclick=()=>{target=Number(b.dataset.target);view='target';draw('[data-target-select]');};
 for(const b of root.querySelectorAll('[data-group]'))b.onclick=()=>{group=b.dataset.group;view='student';student=a[group][0]?.id??student;draw('[data-group-select]');};
 for(const b of root.querySelectorAll('[data-status]'))b.onclick=()=>{status=b.dataset.status;view='target';target=a.targets.find(x=>x.status===status)?.target??target;draw('[data-status-select]');};
 for(const [selector,change] of [['[data-range]',v=>days=Number(v)],['[data-student-select]',v=>student=Number(v)],['[data-target-select]',v=>target=Number(v)],['[data-group-select]',v=>{group=v;student=(v==='all'?a.students:a[v])[0]?.id??student;}],['[data-status-select]',v=>{status=v;target=a.targets.find(x=>v==='all'||x.status===v)?.target??target;}]]){const el=root.querySelector(selector);if(el)el.onchange=()=>{change(el.value);draw(selector);};}
 if(focus)root.querySelector(focus)?.focus();
 }
 draw();
}
