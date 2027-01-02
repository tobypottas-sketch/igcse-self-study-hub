// Shared rendering and analytical model. Genuine evidence enters via the separate strict adapter.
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
  const id=s.learner,p=d.targets.map(t=>({target:t.target,...(evidence.get(key(id,t.target))??{known:0,completed:[],comparison:{sufficient:false,change:null,n:0},recent:{n:0,correct:0},status:statuses[3]})}));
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
const fmt=v=>v===null?'—':Math.round(v)+'%';
const acc=s=>fmt(rate(s.correct,s.n));
const frac=s=>s.correct+' / '+s.n;
const pp=v=>v===null?'—':(v>0?'+':'')+v.toFixed(1)+' pp';
const name=id=>'Student '+String(id).padStart(2,'0');
const statusTone={ 'Secure retention':'green',Improving:'blue','Persistent difficulty':'amber','Insufficient evidence':'neutral',Monitor:'violet'};
const changeTone=c=>c.change===null?'neutral':c.change>=10?'green':c.change<=-10?'amber':'blue';
const badge=status=>'<span class="retention-chip" data-tone="'+statusTone[status]+'">'+esc(status)+'</span>';
const help=(label,copy)=>'<details class="ri-help"><summary aria-label="'+esc(label)+' information">i</summary><div>'+esc(copy)+'</div></details>';
const metric=(label,value,detail,tone,info)=>'<div class="retention-metric" data-tone="'+tone+'"><div class="ri-metric-label"><span>'+esc(label)+'</span>'+help(label,info)+'</div><strong>'+esc(value)+'</strong>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</div>';
const heading=title=>'<h2>'+esc(title)+'</h2>';
const box=(content,cls='')=>'<section class="retention-surface '+cls+'">'+content+'</section>';
const detail=(title,content)=>'<details class="retention-surface ri-disclosure"><summary>'+esc(title)+'</summary>'+content+'</details>';
const dateAt=(d,day)=>{const date=new Date(d.endDay+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+day);return date.toISOString().slice(5,10).replace('-','/');};
const evidenceWindow=(d,w)=>dateAt(d,w.start)+'–'+dateAt(d,w.end);
const link=(label,attr,value,cls='retention-link')=>'<button type="button" class="'+cls+'" '+attr+'="'+esc(value)+'">'+esc(label)+'</button>';
const wordLink=t=>link(t.term,'data-target',t.target);
const studentLink=id=>link(name(id),'data-student',id);
const allBtn=(label,kind)=>link(label+' →','data-browse',kind,'ri-outline');
const sectionHead=(title,action='')=>'<div class="ri-section-head">'+heading(title)+action+'</div>';
const generalInfo='Completed independent first recalls only. Missed reviews are not failed recalls.';
const comparisonInfo='Equal-length periods, same learner, exact versioned word and elapsed interval band, balanced first recalls. At least 20 matched recalls per period (2 for an individual learner/word). Change is a review signal, not causal impact.';
const secureInfo='Secure requires the two latest independent successful recalls, each following at least seven days. For class targets, at least 80% of sufficiently evidenced learners, at least 75% coverage and five secure learners; shared recurring difficulty takes priority.';
const recurringInfo='At least two unsuccessful known-interval recalls and the latest unsuccessful. Insufficient evidence is not a weakness.';
function comparison(s,d,half){
 const c=s.comparison;
 if(!c.sufficient)return '<div class="ri-compare ri-limited"><strong>Not enough comparable evidence</strong>'+help('Matched comparison',c.n+' matched recalls per period; minimum 20. '+comparisonInfo)+'</div>';
 return '<div class="ri-compare"><div><small>Earlier · '+evidenceWindow(d,half[0])+'</small><strong>'+acc(c.points[0])+'</strong></div><div class="ri-change" data-direction="'+(c.change>=10?'up':c.change<=-10?'down':'stable')+'">Matched comparison</div><div><small>Recent · '+evidenceWindow(d,half[1])+'</small><strong>'+acc(c.points[1])+'</strong></div>'+help('Matched comparison',frac(c.points[0])+' earlier; '+frac(c.points[1])+' recent. '+c.n+' matched recalls per period, '+c.matchedStrata+' learner/word/interval combinations. '+comparisonInfo)+'</div>';
}
function chronologyChart(s,d,half){
 const points=s.points,bounds={left:42,right:570,top:13,bottom:104};
 const xs=points.map((_,i)=>bounds.left+18+i*(bounds.right-bounds.left-36)/(points.length-1));
 const y=value=>bounds.bottom-(bounds.bottom-bounds.top)*value/100;
 const values=points.map(p=>rate(p.correct,p.n));
 const segments=values.map((v,i)=>i>0&&v!==null&&values[i-1]!==null?'<line x1="'+xs[i-1]+'" y1="'+y(values[i-1])+'" x2="'+xs[i]+'" y2="'+y(v)+'" stroke="#087f83" stroke-width="3" stroke-linecap="round"/>':'').join('');
 const title=s.chartMatched?'Comparable recall across three periods':'Observed recall · not directly comparable';
 const context=s.chartMatched?'Same learner, word and interval band across all three periods.':'Question mix or intervals differ; this line alone does not establish progress.';
 const labels=points.map(p=>'<div><strong>'+acc(p)+'</strong><small>'+evidenceWindow(d,p)+'</small></div>').join('');
 const chart=values.some(v=>v!==null)?'<svg class="ri-chart" viewBox="0 0 600 116" role="img" aria-label="'+esc(title+'; '+points.map(p=>evidenceWindow(d,p)+': '+acc(p)+' ('+frac(p)+')').join('; '))+'">'+[0,50,100].map(v=>'<line x1="42" x2="570" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#dce6e8"/><text x="34" y="'+(y(v)+4)+'" text-anchor="end" fill="#45616e" font-size="11">'+v+'%</text>').join('')+segments+values.map((v,i)=>v===null?'':'<circle cx="'+xs[i]+'" cy="'+y(v)+'" r="5" fill="#087f83" stroke="white" stroke-width="2" tabindex="0" role="img" aria-label="'+esc(evidenceWindow(d,points[i])+': '+acc(points[i])+' · '+frac(points[i]))+'"><title>'+esc(evidenceWindow(d,points[i])+': '+acc(points[i])+' · '+frac(points[i]))+'</title></circle>').join('')+'</svg><div class="ri-chart-labels">'+labels+'</div>':'<p class="ri-empty">No completed recall evidence in this range.</p>';
 return box(sectionHead('Retention over time',help('Chronological recall',context+' Exact counts: '+points.map(p=>evidenceWindow(d,p)+': '+frac(p)).join('; ')))+'<p class="ri-chart-kind">'+title+'</p>'+chart+(!s.chartMatched?'<p class="ri-note">Periods are not directly comparable.</p>':'')+comparison(s,d,half),'ri-progress');
}
const groups=[['recurring','Persistent difficulty','amber'],['declining','Declining performance','amber'],['improving','Sustained improvement','green'],['stable','Stable performance','blue'],['limited','Insufficient evidence','neutral']];
function statusSummary(records,browse){
 const counts=statuses.map(status=>records.filter(r=>r.status===status).length);
 return '<div class="ri-stack" role="img" aria-label="'+esc(statuses.map((s,i)=>s+': '+counts[i]).join('; '))+'">'+statuses.map((s,i)=>counts[i]?'<span data-tone="'+statusTone[s]+'" style="flex:'+counts[i]+'" title="'+esc(s+': '+counts[i])+'"></span>':'').join('')+'</div><div class="ri-statuses">'+statuses.map((status,i)=>'<button type="button" class="ri-status" data-status="'+esc(status)+'" data-kind="'+browse+'" data-tone="'+statusTone[status]+'"><strong>'+counts[i]+'</strong><span>'+esc(status)+'</span></button>').join('')+'</div>';
}
function studentGroups(a){
 return '<div class="ri-groups">'+groups.map(([id,label,tone])=>'<button type="button" class="ri-group" data-tone="'+tone+'" data-group="'+id+'"><span>'+esc(label)+'</span><strong>'+a[id].length+'</strong><span aria-hidden="true">›</span></button>').join('')+'</div>';
}
function actionPanel(a){
 const shared=a.priority.filter(t=>t.affected>=2);
 const atRisk=[...new Set([...a.recurring,...a.declining].map(s=>s.id))];
 return box(heading('What to teach next')+'<div class="ri-action-list"><div data-tone="amber"><strong>Vocabulary to revisit</strong><span>'+(shared.length?shared.slice(0,3).map(wordLink).join(' · '):'No shared recurring difficulty.')+'</span></div><div data-tone="blue"><strong>Students to support</strong><span>'+(atRisk.length?link(atRisk.length+' students','data-group','support')+' need targeted review.':'None identified in this period.')+'</span></div><div data-tone="neutral"><strong>Independent reassessment</strong><span>'+(a.limited.length?link(a.limited.length+' students','data-group','limited')+' need comparable evidence.':'Check delayed independent recall after practice.')+'</span></div></div>','ri-teaching');
}
function metricsClass(a){
 const c=a.comparison,support=new Set([...a.recurring,...a.declining].map(s=>s.id)).size;
 return '<div class="retention-metrics">'+metric('Independent recall accuracy',acc(a.accuracy),'','green',generalInfo+' '+frac(a.accuracy)+' first recalls.')+metric('Comparable progress',pp(c.change),c.sufficient?'':'Insufficient evidence',changeTone(c),comparisonInfo)+metric('Secure vocabulary',a.secure.length,'of '+a.targets.length+' targets','green',secureInfo)+metric('Students to support',support,'of '+a.students.length,'amber','Unique students with recurring difficulty or declining comparable performance.')+'</div>';
}
const empty='Insufficient evidence: no completed independent recall in this period.';
function priorityWords(list){
 return list.length?'<div class="ri-priority-words">'+list.map(t=>'<div class="ri-word-bar"><div>'+wordLink(t)+'<small>Unit '+t.unit+'</small></div><span class="ri-difficulty-track" aria-hidden="true"><i style="width:'+100*t.affected/t.pairs.length+'%"></i></span><strong aria-label="'+t.affected+' students with recurring difficulty">'+t.affected+'</strong></div>').join('')+'</div>':'<p class="ri-empty">No recurring difficulty identified.</p>';
}
const pairOrder=(x,y)=>Number(!!y.recurring)-Number(!!x.recurring)||Number(!!y.improving)-Number(!!x.improving);
const pairPriority=p=>p.recurring;
function pairPreview(p,label,extra='',showStatus=true){
 return '<div class="ri-record">'+label+'<span class="ri-recent" title="'+frac(p.recent)+' completed">'+acc(p.recent)+'<small>recent recall</small></span>'+(showStatus?badge(p.status):'')+extra+'</div>';
}
function detailsFor(p){
 return '<div class="ri-evidence"><p>'+p.accuracy.n+' of '+p.allocated+' opportunities completed. Missing reviews are not failed recalls.</p><p>'+p.comparison.n+' matched recalls per period. '+esc(comparisonInfo)+'</p></div>';
}
function evidenceRecords(rows,kind,a,scope,nameFor=name){
 const studentLink=id=>link(nameFor(id),'data-student',id);
 const isWord=kind==='words'||kind==='studentWords';
 if(!rows.length)return '<p class="ri-empty">No matching evidence.</p>';
 return '<div class="ri-record-list" role="region" aria-label="'+(isWord?'Vocabulary records':'Student records')+'">'+rows.map(r=>{
 if(kind==='words')return pairPreview(r,'<div>'+wordLink(r)+'<small>Unit '+r.unit+'</small></div>','<span title="'+r.comparison.n+' matched per period">'+pp(r.comparison.change)+'<small>'+r.affected+' / '+r.pairs.length+' recurring · '+r.secure+' secure · '+r.covered+' evidenced</small></span>');
 if(kind==='studentWords')return pairPreview(r,'<div>'+wordLink(a.targets.find(t=>t.target===r.target))+'</div>','<span title="'+r.comparison.n+' matched per period">'+pp(r.comparison.change)+'<small>'+r.known+' known intervals</small></span>');
 if(kind==='wordStudents')return pairPreview(r,'<div>'+studentLink(r.learner)+'</div>','<span title="'+r.comparison.n+' matched per period">'+pp(r.comparison.change)+'<small>'+r.known+' known intervals</small></span>');
 return '<div class="ri-record">'+studentLink(r.id)+'<span class="ri-recent">'+acc(r.accuracy)+'<small>recall</small></span><span>'+pp(r.comparison.change)+'<small>matched change</small></span><span>'+r.recurring+' recurring<small>'+r.secure+' secure</small></span></div>';
 }).join('')+'</div>';
}
function exactPairList(pairs,label,next){
 return '<div class="ri-record-list" role="region" aria-label="'+esc(label)+'">'+pairs.map(p=>'<div class="ri-record">'+next(p)+'<span>'+frac(score(p.completed))+'<small>all completed</small></span><span>'+p.known+'<small>known intervals</small></span><span>'+(p.latest?p.latest.correct?'Correct':'Unsuccessful':'No evidence')+'<small>latest</small></span></div>').join('')+'</div>';
}
export function renderRetentionIntelligence(root,d,rows,{onBack,renderPreview,renderIntervals,embedded=false}){
 const name=id=>d.genuine?(d.students.find(s=>s.learner===id)?.name??'Learner'):('Student '+String(id).padStart(2,'0'));
 const studentLink=id=>link(name(id),'data-student',id);
 let view='class',days=90,student=d.students[0]?.learner,target=d.targets[0]?.target,browse='words',filter='all',search='',returnView='class';
 const listView=()=>view==='browse';
 function draw(focus){
 const a=retentionIntelligence(d,rows,days),s=a.students.find(x=>x.id===student),t=a.targets.find(x=>x.target===target);
 const nav='<nav class="retention-nav" aria-label="Retention report views">'+[['class','Class overview'],['student','Student evidence'],['target','Vocabulary evidence'],['preview','Daily Review preview']].filter(([id])=>!d.genuine||id!=='preview').filter(([id])=>id!=='student'||d.students.length).filter(([id])=>id!=='target'||d.targets.length).map(([id,label])=>'<button type="button" data-view="'+id+'" aria-pressed="'+(view===id||listView()&&(id==='student'&&['students','studentWords'].includes(browse)||id==='target'&&['words','wordStudents'].includes(browse)))+'">'+label+'</button>').join('')+'</nav>';
 const select=(attr,label,items,current)=>'<label class="ri-control">'+esc(label)+' <select '+attr+' aria-label="'+esc(label)+'">'+items.map(([id,label])=>'<option value="'+esc(id)+'" '+(String(id)===String(current)?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label>';
 const range=select('data-range','Report period',[90,60,30].map(n=>[n,'Last '+n+' days']),days);
 const studentSelect=select('data-student-select','Student',a.students.map(x=>[x.id,name(x.id)]),student);
 const targetSelect=select('data-target-select','Vocabulary',a.targets.map(x=>[x.target,x.term]),target);
 let content='';
 if(view==='class'){
  content=metricsClass(a)+'<div class="ri-top">'+chronologyChart(a,d,a.half)+actionPanel(a)+'</div><div class="ri-bottom">'+box(sectionHead('Vocabulary development',allBtn('View all vocabulary','words'))+statusSummary(a.targets,'words')+'<div class="ri-subhead">Recurring difficulty <span>Students</span></div>'+priorityWords(a.priority.slice(0,5)),'ri-vocabulary')+box(sectionHead('Student learning priorities',help('Student groups','Groups may overlap; insufficient evidence is not a weakness.'))+studentGroups(a)+'<p class="ri-note">Groups may overlap.</p>','ri-students')+'</div>';
 }else if(view==='student'){
  const priority=s.pairs.filter(p=>pairPriority(p)||d.genuine&&p.latest?.correct===false).slice(0,5);
  content='<div class="ri-profile-head"><h2>'+esc(name(student))+'</h2><div>'+studentSelect+allBtn('Find students','students')+'</div></div><div class="retention-metrics">'+metric('Independent recall accuracy',acc(s.accuracy),'','green',generalInfo+' '+frac(s.accuracy)+' first recalls.')+metric('Comparable progress',pp(s.comparison.change),s.comparison.sufficient?'':'Insufficient evidence',changeTone(s.comparison),comparisonInfo)+metric('Secure vocabulary',s.secure,'of '+s.pairs.length+' targets','green',secureInfo)+metric('Persistent difficulty',s.recurring,'targets','amber',recurringInfo)+'</div><div class="ri-top">'+chronologyChart(s,d,a.half)+box(heading('Practice priorities')+(priority.length?'<div class="ri-preview-list">'+priority.map(p=>pairPreview(p,'<div>'+wordLink(a.targets.find(t=>t.target===p.target))+'<small>Unit '+a.targets.find(t=>t.target===p.target).unit+'</small></div>','',false)).join('')+'</div>': '<p class="ri-empty">'+(s.accuracy.n?'No repeated difficulty identified.':empty)+'</p>')+'<p class="ri-note">Reassess independently after practice. No linked intervention evidence.'+(s.comparison.sufficient?'':' Comparable evidence is limited.')+'</p>','ri-teaching')+'</div>'+box(sectionHead('Vocabulary development',allBtn('View all vocabulary','studentWords'))+statusSummary(s.pairs,'studentWords'),'ri-vocabulary')+detail('Detailed student recall evidence',detailsFor(s)+(s.accuracy.n?exactPairList(s.pairs,'Student detailed recall',p=>wordLink(a.targets.find(t=>t.target===p.target))):'<p>No completed recall evidence to inspect.</p>'));
 }else if(view==='target'){
  const priority=[...t.pairs].filter(pairPriority).slice(0,5);
  const consideration=t.status===statuses[2]?'Revisit the word with learners showing recurring difficulty.':t.status===statuses[0]?'Maintain spaced independent recall.':t.status===statuses[1]?'Continue independent follow-up to check sustained progress.':t.status===statuses[3]?'Gather further independent recall evidence.':'Monitor recall before deciding on reinforcement.';
  content='<div class="ri-profile-head"><div><h2>'+esc(t.term)+' · Unit '+t.unit+'</h2>'+badge(t.status)+'</div><div>'+targetSelect+allBtn('Find vocabulary','words')+'</div></div><div class="retention-metrics retention-detail-metrics">'+metric('Recent independent recall',acc(t.recent),'','green',generalInfo+' Recent half: '+frac(t.recent)+'.')+metric('Comparable progress',pp(t.comparison.change),t.comparison.sufficient?'':'Insufficient evidence',changeTone(t.comparison),comparisonInfo)+metric('Affected students',t.affected,'of '+t.pairs.length,'amber',recurringInfo)+'</div><div class="ri-top">'+chronologyChart(t,d,a.half)+box(heading('Teaching consideration')+'<p class="ri-consideration">'+esc(consideration)+'</p>'+ '<div class="ri-note">Recent accuracy and spaced recall measure different evidence. '+t.secure+' learners secure · '+t.covered+' sufficiently evidenced. '+help('Learning status',secureInfo+' '+recurringInfo)+'</div>'+heading('Priority students')+(priority.length?'<div class="ri-preview-list">'+priority.map(p=>pairPreview(p,studentLink(p.learner),'',false)).join('')+'</div>':'<p class="ri-empty">'+(t.accuracy.n?'No recurring difficulty identified.':empty)+'</p>'),'ri-teaching')+'</div>'+box(sectionHead('Student learning status',allBtn('View all students','wordStudents'))+statusSummary(t.pairs,'wordStudents'),'ri-vocabulary')+detail('Detailed vocabulary evidence',detailsFor(t)+(t.accuracy.n?exactPairList(t.pairs,'Vocabulary detailed recall',p=>studentLink(p.learner)):'<p>No completed recall evidence to inspect.</p>'));
 }else if(view==='browse'){
  const isStudent=browse==='students',isWords=browse==='words',isStudentWords=browse==='studentWords';
  let list=isStudent?a.students:isWords?a.targets:isStudentWords?s.pairs:t.pairs;
  const support=new Set([...a.recurring,...a.declining].map(x=>x.id));
  if(filter!=='all')list=isStudent?(filter==='support'?list.filter(x=>support.has(x.id)):a[filter]??[]):list.filter(x=>x.status===filter);
  const title=isStudent?'Student evidence':isWords?'Vocabulary evidence':isStudentWords?name(student)+' · Vocabulary evidence':t.term+' · Student evidence';
  const term=x=>isStudent?name(x.id):isWords?x.term:isStudentWords?a.targets.find(y=>y.target===x.target).term:name(x.learner);
  const q=search.trim().toLowerCase();if(q)list=list.filter(x=>term(x).toLowerCase().includes(q));
  if(!isStudent&&!isWords)list=[...list].sort(pairOrder);
  const choices=isStudent?[['all','All students'],['support','Students to support'],...groups.map(([id,label])=>[id,label])]:[['all','All learning statuses'],...statuses.map(st=>[st,st])];
  content=box('<div class="ri-profile-head"><h2>'+esc(title)+'</h2>'+link('← Back to summary','data-return','1','ri-outline')+'</div><div class="ri-filter-bar"><label class="ri-control">Search <input type="search" data-search aria-label="Search evidence" placeholder="'+(isStudent||browse==='wordStudents'?'Find student':'Find vocabulary')+'" value="'+esc(search)+'"></label>'+select('data-filter','Filter',choices,filter)+'<span class="ri-note" role="status">'+list.length+' records</span></div>'+evidenceRecords(list,browse,a,undefined,name),'ri-browser');
 }else content=box(heading('My interactive Daily Review preview')+'<p>'+d.preview.allocated+' review opportunities · '+d.preview.failures+' failed · '+d.preview.unknownIntervals+' unknown intervals. '+d.preview.open+' open · '+d.preview.missed+' missed.</p><div data-retention-preview-report></div>','retention-preview');
 if(view!=='preview'&&view!=='browse'){
 const filtered=rows.filter(r=>r.day>=1-days&&(view==='student'?r.learner===student:view==='target'?r.target===target:true)&&r.correct!==null);
 const intervalData={unknownIntervals:filtered.filter(r=>r.bucket===null).length,intervals:bands.map((_,i)=>{const records=filtered.filter(r=>r.bucket===i),sc=score(records);return {bucket:i,attempts:sc.n,correct:sc.correct,failures:sc.n-sc.correct,min_seconds:records.length?Math.min(...records.map(r=>r.gap)):null,max_seconds:records.length?Math.max(...records.map(r=>r.gap)):null};})};
 const scope=view==='student'?s:view==='target'?t:a;
 const relevant=rows.filter(r=>r.day>=1-days&&(view==='student'?r.learner===student:view==='target'?r.target===target:true));
 if(d.genuine&&view==='class'){
 const reinforce=a.targets.filter(t=>t.pairs.some(p=>p.latest?.correct===false));
 content+=box(heading('Vocabulary for reinforcement')+(reinforce.length?'<div class="ri-preview-list">'+reinforce.slice(0,10).map(t=>'<div class="ri-record">'+wordLink(t)+'<span>'+t.pairs.filter(p=>p.latest?.correct===false).length+' learner(s)<small>latest recall unsuccessful</small></span></div>').join('')+'</div>':'<p>No unsuccessful latest recall observed.</p>'),'ri-vocabulary');
 }
 if(d.genuine)content+='<p class="retention-missing">'+relevant.filter(r=>r.state==='open').length+' open · '+relevant.filter(r=>r.state==='missed').length+' missed · '+relevant.filter(r=>r.state==='invalidated').length+' invalidated — not failed recall. '+filtered.filter(r=>r.bucket===null).length+' unknown intervals.</p>';
 content+='<div class="ri-footer"><span>Participation: <strong>'+scope.accuracy.n+' / '+scope.allocated+'</strong> completed '+help('Participation','Completion is not evidence of learning.')+'</span>'+detail('Recall by elapsed interval · secondary evidence',filtered.some(r=>r.bucket!==null)?renderIntervals(intervalData):'<p>No comparable elapsed-interval evidence in this range.</p>')+'</div>';
 }
 const header='<header class="retention-header"><div>'+(embedded?'':'<button type="button" class="ri-back" data-retention-back>← Back to '+(d.genuine?'Hub':'Student Sandbox')+'</button><h1>Vocabulary retention</h1>')+'<p>'+esc(d.genuine?d.className:'Fictional class')+' · '+d.students.length+' students · '+esc(evidenceWindow(d,{start:1-days,end:0}))+'</p></div><span class="retention-chip">'+(d.genuine?'Genuine pilot':'Sandbox only')+'</span></header>';
 const coverage=d.genuine&&view==='class'?'<p class="retention-missing"><strong>'+d.students.filter(s=>s.eligible).length+' currently eligible · '+a.students.filter(s=>s.accuracy.n>0).length+' participating · '+a.accuracy.n+' / '+a.allocated+' allocated reviews completed</strong> · '+a.accuracy.correct+' / '+a.accuracy.n+' correct first recalls. '+(a.accuracy.n?'Observed evidence, not proof of learning gains.':'Insufficient evidence: no completed independent recalls.')+'</p>':'';
 root.innerHTML='<section class="sandbox-hub retention-report retention-dashboard retention-intelligence ri-simplified">'+header+'<div class="ri-nav">'+nav+(view==='preview'?'':range)+'</div>'+coverage+content+'</section>';
 const openList=(kind,value='all')=>{if(view!=='browse')returnView=view;browse=kind;filter=value;search='';view='browse';draw('[data-filter]');};
 const back=root.querySelector('[data-retention-back]');if(back)back.onclick=onBack;
 if(view==='preview')renderPreview(root.querySelector('[data-retention-preview-report]'),d.preview);
 for(const b of root.querySelectorAll('[data-view]'))b.onclick=()=>{view=b.dataset.view;draw('[data-view="'+view+'"]');};
 for(const b of root.querySelectorAll('[data-student]'))b.onclick=()=>{student=Number(b.dataset.student);view='student';draw('[data-student-select]');};
 for(const b of root.querySelectorAll('[data-target]'))b.onclick=()=>{target=Number(b.dataset.target);view='target';draw('[data-target-select]');};
 for(const b of root.querySelectorAll('[data-browse]'))b.onclick=()=>openList(b.dataset.browse);
 for(const b of root.querySelectorAll('[data-group]'))b.onclick=()=>openList('students',b.dataset.group);
 for(const b of root.querySelectorAll('[data-status]'))b.onclick=()=>openList(b.dataset.kind,b.dataset.status);
 for(const b of root.querySelectorAll('[data-return]'))b.onclick=()=>{view=returnView;draw('[data-view="'+view+'"]');};
 for(const [selector,change] of [['[data-range]',v=>days=Number(v)],['[data-student-select]',v=>student=Number(v)],['[data-target-select]',v=>target=Number(v)],['[data-filter]',v=>filter=v]]){const el=root.querySelector(selector);if(el)el.onchange=()=>{change(el.value);draw(selector);};}
 const searchInput=root.querySelector('[data-search]');if(searchInput)searchInput.oninput=()=>{const caret=searchInput.selectionStart;search=searchInput.value;draw('[data-search]');root.querySelector('[data-search]')?.setSelectionRange?.(caret,caret);};
 if(focus)root.querySelector(focus)?.focus?.();
 }
 draw();
}
