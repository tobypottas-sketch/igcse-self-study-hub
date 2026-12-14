import {loadAssessmentStyles} from './transport.js?v=assessment-centre-v1';
// Candidate teacher workspace. Caller supplies authenticated transport and
// the assigned class list. Only server RPCs can change lifecycle state.
export function mountAssessmentTeacher(root,{invoke,classes,onBack=()=>{},initialClassId=null,onClassChange=()=>{},sandbox=false}){
 loadAssessmentStyles(root.ownerDocument);
 const doc=root.ownerDocument,el=(tag,text,attrs={})=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);return n;};
 const shell=el('section',null,{class:'assessment-centre assessment-teacher','aria-label':'Assessment Centre'}),header=el('header'),body=el('div'),status=el('p','',{role:'status'});
 const btn=(text,callback)=>{const n=el('button',text,{type:'button',class:'vocab-button vocab-button--primary'});n.onclick=()=>callback();return n;};
 header.append(el('h1','Assessment Centre'),btn('Back',onBack));if(sandbox)header.append(el('p','Synthetic classes and results only — not school evidence.'));shell.append(header,status,body);root.replaceChildren(shell);
 let classId=classes.some(c=>c.id===initialClassId)?initialClassId:classes[0]?.id,disposed=false,timer=null,active=null,viewEpoch=0;
 async function call(payload){status.textContent='Working…';try{const value=await invoke(payload);status.textContent='';return value;}catch{status.textContent='Assessment unavailable. Check permissions, connection and content selection.';return undefined;}}
 function input(label,type,value,attrs={}){const l=el('label',label),n=el('input',null,{type,...attrs});n.value=value;l.append(n);return [l,n];}
 async function list(){
  clearInterval(timer);active=null;const epoch=++viewEpoch;
  body.replaceChildren();const label=el('label','Class'),select=el('select',null,{'aria-label':'Class'});
  for(const c of classes){const o=el('option',c.className??c.name,{value:c.id});select.append(o);}select.value=classId??'';
  select.onchange=()=>{classId=select.value;onClassChange(classId);void list();};label.append(select);body.append(label);
  if(!classId){body.append(el('p','No assigned classes.'));return;}
  const create=btn('Create assessment',form);body.append(create,btn('Educational impact',impact));
  const rows=await call({action:'list',classId});if(disposed||epoch!==viewEpoch||!rows)return;
  body.append(el('h2','Assessment history'));if(!rows.length)body.append(el('p','No assessments yet. Create your first assessment to begin.'));
  for(const row of rows){const article=el('article',null,{class:'assessment-question assessment-history-card'});article.append(el('strong',row.title),el('span',row.state+(row.archivedAt?' · archived':'')),btn('Open',()=>report(row.id)));body.append(article);}
 }
 async function impact(start=null,end=null){
  clearInterval(timer);active=null;const epoch=++viewEpoch;
  const data=await call({action:'impact',classId,start,end});if(!data||disposed||epoch!==viewEpoch)return;
  body.replaceChildren(btn('All assessments',list),el('h2','Educational impact — released supervised evidence'));if(sandbox)body.append(el('p','SYNTHETIC EVIDENCE · Not a school impact claim.',{class:'assessment-synthetic-warning'}));
  const fmt=n=>n==null?'Not available':Number(n).toFixed(1)+'%';
  const label=id=>data.labels.find(x=>x.id===id)?.title??id;
  const filter=el('form');const [fl,from]=input('Assessment period start','date',start?.slice(0,10)??'');const [ul,until]=input('Assessment period end (exclusive)','date',end?.slice(0,10)??'');filter.append(fl,ul,el('button','Apply dates',{type:'submit'}));filter.onsubmit=e=>{e.preventDefault();void impact(from.value?new Date(from.value+'T00:00:00+08:00').toISOString():null,until.value?new Date(until.value+'T00:00:00+08:00').toISOString():null);};body.append(filter);
  const csv=[...(sandbox?[['SYNTHETIC EVIDENCE — not school data']]:[]),['Form','Phase','Eligible','Completed','Incomplete','Not started','Mean %','Spelling %','Meaning %','Context %']];
  for(const f of data.forms){
   const card=el('article',null,{class:'assessment-question assessment-impact-card'});card.append(el('h3',label(f.id)),el('p',f.phase+' · '+f.completed+'/'+f.eligible+' complete · '+fmt(f.average)+' mean'));
   for(const [type,b] of Object.entries(f.breakdown))card.append(el('p',type+': '+fmt(b.accuracy)+' ('+b.correct+'/'+b.total+')'));
   body.append(card);csv.push([label(f.id),f.phase,f.eligible,f.completed,f.incomplete,f.notStarted,f.average,f.breakdown.spelling.accuracy,f.breakdown.meaning.accuracy,f.breakdown.context.accuracy]);
  }
  body.append(el('h3','Matched baseline comparisons'));
  for(const c of data.comparisons)body.append(el('p',label(c.baselineId)+' → '+label(c.followupId)+': '+(c.changePercentagePoints==null?'Not available':c.changePercentagePoints.toFixed(1)+' percentage points')+'; paired n='+c.paired+'; missing '+c.missing));
  for(const c of data.comparisons){
   if(c.confidence95)body.append(el('p','Descriptive 95% interval: '+c.confidence95.lower.toFixed(1)+' to '+c.confidence95.upper.toFixed(1)+' percentage points.'));
   for(const b of c.attainmentBands??[])body.append(el('p','Baseline '+b.name+' group: n='+b.n+'; '+fmt(b.baseline)+' → '+fmt(b.final)));
   if(c.attainmentGap)body.append(el('p','Higher–lower attainment gap change: '+c.attainmentGap.change.toFixed(1)+' percentage points'));
   if(c.baselineAdjustedUsage)body.append(el('p','Baseline-adjusted descriptive association: '+c.baselineAdjustedUsage.percentagePointsPerObservedDay.toFixed(2)+' percentage points per observed day (n='+c.baselineAdjustedUsage.n+'). Not causal.'));
   for(const g of c.usageGroups??[])body.append(el('p',g.name+': n='+g.n+'; baseline '+fmt(g.baseline)+' → '+fmt(g.final)));
  }
  body.append(el('h3','Delayed assessment by observed Hub exposure gap'));
  for(const g of data.retentionByObservedGap??[])body.append(el('p',g.key+': '+fmt(g.accuracy)+' ('+g.correct+'/'+g.total+')'));
  body.append(el('h3','Private individual progress',{class:'assessment-private-report'}));
  const names=el('select',null,{class:'assessment-private-report'});names.append(el('option','All students',{value:''}));for(const row of data.studentSeries??[])names.append(el('option',row.name??'Student',{value:row.id}));
  const individuals=el('div',null,{class:'assessment-private-report'});function renderIndividuals(){individuals.replaceChildren();for(const row of (data.studentSeries??[]).filter(r=>!names.value||r.id===names.value)){const item=el('article',null,{class:'assessment-question'});item.append(el('strong',row.name??'Student'));for(const result of row.results)item.append(el('p',label(result.formId)+': '+(result.score==null?result.status.replaceAll('_',' '):result.score+' / '+result.total)));individuals.append(item);}}names.onchange=renderIndividuals;renderIndividuals();body.append(names,individuals);
  body.append(el('h3','Delayed assessment by vocabulary unit'));
  for(const g of data.retentionByUnit??[])body.append(el('p','Unit '+g.key+': '+fmt(g.accuracy)+' ('+g.correct+'/'+g.total+')'));
  if(!data.comparisons.length)body.append(el('p','No comparable released baseline and follow-up yet.'));
  for(const l of data.limitations)body.append(el('p',l));
  body.append(btn('Print report',()=>doc.defaultView.print()),btn('Export aggregate CSV',()=>{
   const encode=v=>{let s=String(v??'');if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
   const lines=csv.map(r=>r.map(encode).join(','));
   lines.push('', ['Baseline','Follow-up','Phase','Paired','Missing','Change percentage points','Sensitivity lower','Sensitivity upper'].map(encode).join(','));
   for(const c of data.comparisons)lines.push([label(c.baselineId),label(c.followupId),c.phase,c.paired,c.missing,c.changePercentagePoints,c.missingSensitivity?.lower,c.missingSensitivity?.upper].map(encode).join(','));
   lines.push('', ['Retention unit','Correct','Total','Accuracy %'].map(encode).join(','));
   for(const g of data.retentionByUnit??[])lines.push([g.key,g.correct,g.total,g.accuracy].map(encode).join(','));
   lines.push('', ['Observed exposure gap','Correct','Total','Accuracy %'].map(encode).join(','));
   for(const g of data.retentionByObservedGap??[])lines.push([g.key,g.correct,g.total,g.accuracy].map(encode).join(','));
   lines.push('',...data.limitations.map(l=>encode(l)));
   const url=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
   const a=el('a',null,{href:url,download:'supervised-assessment-impact.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }));
 }
 function form(){
  ++viewEpoch;
  body.replaceChildren(el('h2','New assessment'));
  const f=el('form',null,{class:'assessment-questions assessment-builder'});
  const [tl,title]=input('Title','text','Vocabulary check',{required:'',maxlength:'200'});
  const [dl,duration]=input('Duration (minutes)','number','7',{min:'1',max:'60',required:''});
  const [schedLabel,schedule]=input('Scheduled availability (optional, local time)','datetime-local','');
  const [rl,recent]=input('Recently taught unit numbers','text','4',{required:''});
  const [pl,previous]=input('Previously taught unit numbers','text','3');
  const [ol,older]=input('Older unit numbers','text','1,2');
  const [sl,spelling]=input('Spelling questions','number','10',{min:'0',max:'100'});
  const [ml,meaning]=input('Meaning questions','number','5',{min:'0',max:'100'});
  const [cl,context]=input('Context questions','number','5',{min:'0',max:'100'});
  const [wl,wr]=input('Recent weight','number','50',{min:'0'});const [wpl,wp]=input('Previous weight','number','30',{min:'0'});const [wol,wo]=input('Older weight','number','20',{min:'0'});
  const submit=el('button','Generate draft',{type:'submit',class:'vocab-button vocab-button--primary'});
  const pathwayLabel=el('label','Vocabulary pathway (target pool)'),pathway=el('select',null,{'aria-label':'Vocabulary pathway (target pool)'});for(const [value,label] of [['all','All pathways'],['meaning','Meaning'],['context','Context'],['word_families','Word Families'],['paraphrasing','Paraphrasing'],['precision_use','Precision & Use'],['spelling_recall','Spelling & Recall']])pathway.append(el('option',label,{value}));pathwayLabel.append(pathway);
  const targets=el('fieldset',null,{class:'assessment-targets'});targets.append(el('legend','Optional fixed targets'));
  let choices=[];
  const load=btn('Load words from selected units',async()=>{
   const units=[recent,previous,older].flatMap(field=>field.value.split(',').map(v=>v.trim()).filter(Boolean).map(Number));
   const rows=await call({action:'targets',classId,units:[...new Set(units)],pathway:pathway.value});
   if(!rows)return;targets.replaceChildren(el('legend','Select exact targets (or leave all unchecked for cumulative sampling)'));choices=[];
   for(const word of rows){const label=el('label','Unit '+word.unit+' · '+word.term),box=el('input',null,{type:'checkbox'});box.value=word.id;label.prepend(box);targets.append(label);choices.push(box);}
  });
  f.append(tl,dl,schedLabel,rl,pl,ol,pathwayLabel,sl,ml,cl,wl,wpl,wol,load,targets,submit);
  f.onsubmit=async e=>{e.preventDefault();const selection={};
   for(const [field,age]of [[recent,'recent'],[previous,'previous'],[older,'older']])for(const value of field.value.split(',').map(v=>v.trim()).filter(Boolean)){if(selection[value]){status.textContent='Each unit must belong to one age group only.';return;}selection[value]=age;}
   const selected=choices.filter(b=>b.checked).map(b=>b.value);
   if(selected.length&&selected.length!==Number(spelling.value)+Number(meaning.value)+Number(context.value)){status.textContent='Select exactly as many target words as questions.';return;}
   submit.disabled=true;
   const result=await call({action:'create',classId,title:title.value,durationSeconds:Number(duration.value)*60,scheduledAt:schedule.value?new Date(schedule.value).toISOString():null,selection,pathway:pathway.value,benchmark:selected.length?selected:null,counts:{spelling:Number(spelling.value),meaning:Number(meaning.value),context:Number(context.value)},weights:{recent:Number(wr.value),previous:Number(wp.value),older:Number(wo.value)}});
   if(typeof result==='string')await report(result);else submit.disabled=false;
  };
  body.append(el('p','Drafts use live catalogue vocabulary. Moderate every item before making the assessment ready.'),f,btn('Cancel',list));
 }
 async function report(id){
  clearInterval(timer);active=id;++viewEpoch;
  const r=await call({action:'teacher-report',sessionId:id});
  if(disposed||active!==id||!r)return;
  body.replaceChildren(btn('All assessments',list),el('h2',r.title),el('p','Status: '+r.state));
  const transition={draft:['ready','Confirm moderated form'],ready:['live','Start assessment'],live:['closed','Close assessment'],closed:['released','Release results'],released:['archive','Archive assessment']}[r.state];
  if(transition&&!r.archivedAt)body.append(btn(transition[1],async()=>{const updated=await call({action:'manage',sessionId:id,transition:transition[0]});if(updated)await report(id);}));
  body.append(btn('Reuse as new draft',async()=>{const copied=await call({action:'copy',sessionId:id});if(typeof copied==='string')await report(copied);}));
  if(r.state==='draft'){
   const edit=el('form',null,{class:'assessment-builder'});const [tl,t]=input('Edit title','text',r.title,{required:'',maxlength:'200'});const [dl,d]=input('Duration (minutes)','number',r.durationSeconds/60,{min:'1',max:'60',required:''});const [sc,sch]=input('Scheduled availability','datetime-local',r.scheduledAt?new Date(new Date(r.scheduledAt).getTime()-new Date(r.scheduledAt).getTimezoneOffset()*60000).toISOString().slice(0,16):'');
   edit.append(tl,dl,sc,el('button','Save draft changes',{type:'submit'}));
   edit.onsubmit=async e=>{e.preventDefault();if(await call({action:'edit',sessionId:id,title:t.value,durationSeconds:Number(d.value)*60,scheduledAt:sch.value?new Date(sch.value).toISOString():null}))await report(id);};body.append(edit);
   if(!r.makeupOf){const phase=el('select');for(const p of ['baseline','followup','immediate','delayed'])phase.append(el('option',p,{value:p}));phase.value=r.phase??'baseline';body.append(phase,btn('Set evidence phase',async()=>{if(await call({action:'phase',sessionId:id,phase:phase.value}))status.textContent='Evidence phase saved.';}));}
  }
  body.append(el('h3','Private teacher question list'));
  for(const i of r.items){const item=el('article',null,{class:'assessment-question'});item.append(el('strong',i.ordinal+'. '+(i.teacherWord??i.prompt)),el('span','Accepted: '+i.accepted.join(' / ')));if(i.teacherExample)item.append(el('span',i.teacherExample));
   if(r.state==='draft'){
    const [pl,prompt]=input('Public prompt','text',i.prompt,{maxlength:'1000'});if(i.type==='spelling')prompt.disabled=true;
    const [al,accepted]=input('Permitted answers (separate using |)','text',i.accepted.join(' | '),{required:''});
    const [xl,example]=input('Private dictation example','text',i.teacherExample??'',{maxlength:'1000'});
    item.append(pl,al);if(i.type==='spelling')item.append(xl);
    item.append(btn('Save item',async()=>{if(await call({action:'edit-item',sessionId:id,itemId:i.id,prompt:prompt.value,accepted:accepted.value.split('|').map(a=>a.trim()).filter(Boolean),example:i.type==='spelling'?example.value:null}))await report(id);}));
   }
   body.append(item);}
  body.append(el('h3','Participation'));
  if(r.deadlineAt&&r.state==='live')body.append(el('p','Deadline: '+new Date(r.deadlineAt).toLocaleString('en-GB')+' · '+Math.max(0,Math.ceil((new Date(r.deadlineAt)-Date.now())/1000))+' seconds remaining at last refresh'));
  if(['closed','released'].includes(r.state))body.append(btn('Export class results CSV',()=>{
   const encode=v=>{let s=String(v??'');if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
   const rows=[...(sandbox?[['SYNTHETIC EVIDENCE — not school data']]:[]),['Student','Status','Score','Total','Advisory integrity events'],...r.roster.map(x=>[x.displayName,x.status,x.score,x.total,x.integrityEvents])];
   const url=URL.createObjectURL(new Blob([rows.map(x=>x.map(encode).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=el('a',null,{href:url,download:'supervised-assessment-class-results.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }));
  const counts={submitted:0,participating:0,incomplete:0,not_started:0,waiting:0};
  for(const row of r.roster)counts[row.status]=(counts[row.status]??0)+1;
  body.append(el('p',r.roster.length+' eligible · '+counts.submitted+' submitted · '+counts.participating+' participating · '+counts.incomplete+' incomplete · '+counts.not_started+' not started · '+counts.waiting+' waiting'));
  for(const row of r.roster){
   const item=el('article',null,{class:'assessment-question'});item.append(el('strong',row.displayName??'Student'),el('span',row.status.replaceAll('_',' ')),el('span',row.lastSavedAt?'Last saved: '+new Date(row.lastSavedAt).toLocaleTimeString('en-GB'):'No response saved'));
   if(row.lastSeenAt)item.append(el('span','Last connection: '+new Date(row.lastSeenAt).toLocaleTimeString('en-GB')));
   if(row.integrityEvents)item.append(el('span',row.integrityEvents+' advisory events — not proof of cheating'));
   if(row.score!=null)item.append(el('span',row.score+' / '+row.total));
   if(['closed','released'].includes(r.state)&&!r.makeupOf&&row.status!=='submitted')item.append(btn('Authorise make-up',async()=>{const copy=await call({action:'copy',sessionId:id,studentId:row.studentId});if(typeof copy==='string')await report(copy);}));
   body.append(item);
  }
  if(r.state==='live')timer=setInterval(()=>{if(active===id)void report(id);},15000);
 }
 void list();
 return ()=>{disposed=true;clearInterval(timer);root.replaceChildren();};
}
