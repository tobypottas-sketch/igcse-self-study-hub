import {mountSandboxWritingTeacher} from './writing-sandbox.js';
import {UNIT_REGISTRY} from '../../content/vocabulary/unit-registry.js';
import {loadAssessmentStyles} from './transport.js?v=assessment-centre-v1';
import {IMPACT_ADVANCED_ANALYSIS_ENABLED,IMPACT_METRICS,headlineComparison,impactPeriod,comparisonStatus,initialImpactLimitations,canReportGrowth,matchedCoverage,EXCLUSION_LABELS,comparisonExportRows} from './impact-evidence.js';
// Candidate teacher workspace. Caller supplies authenticated transport and
// the assigned class list. Only server RPCs can change lifecycle state.
export function mountAssessmentTeacher(root,{invoke,classes,onBack=()=>{},initialClassId=null,onClassChange=()=>{},sandbox=false}){
 loadAssessmentStyles(root.ownerDocument);
 const doc=root.ownerDocument,el=(tag,text,attrs={})=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);return n;};
 const shell=el('section',null,{class:'assessment-centre assessment-teacher'+(sandbox?' assessment-teacher-sandbox':''),'aria-label':'Assessment Centre'}),header=el('header'),body=el('div'),status=el('p','',{role:'status'});
 const templatePrefix='[Template] ';
 const presets=[['Quick spelling test',10,0,0,7],['Vocabulary meaning check',0,10,0,7],['Vocabulary in context',0,0,10,10],['Mixed vocabulary assessment',10,5,5,15],['Cumulative vocabulary review',10,5,5,15],['Custom assessment',5,5,5,10]];
 const presetDescriptions=['A short, focused spelling assessment.','Check understanding of word meanings.','Assess vocabulary use in context.','A balanced mix of spelling, meaning and context.','A broader review across taught vocabulary.','Create a tailored assessment for your class.'];
 const pathwayTones=['spelling','meaning','context','mixed','previous','mixed'];
 const iconPaths=[['M3 19L10 5l7 14M6 14h8','M18 12c5-2 5 7 0 7m4-7v7'],['M12 5v15M12 5C8 2 4 4 3 5v14c3-2 6-2 9 1 3-3 6-3 9-1V5c-2-2-6-3-9 0'],['M4 4h16v12H9l-5 4z','M8 10h.1M12 10h.1M16 10h.1'],['M3 8l9-5 9 5-9 5z','M3 12l9 5 9-5M3 16l9 5 9-5'],['M4 20V13h4v7zM10 20V9h4v11zM16 20V4h4v16z'],['M4 6h16M4 12h16M4 18h16','M8 3v6M15 9v6M10 15v6']];
 function presetIcon(index){const tile=el('span',null,{class:'assessment-icon-tile','data-tone':pathwayTones[index],'aria-hidden':'true'}),ns='http://www.w3.org/2000/svg',svg=doc.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('focusable','false');for(const d of iconPaths[index]){const p=doc.createElementNS(ns,'path');p.setAttribute('d',d);svg.append(p);}tile.append(svg);return tile;}
 const btn=(text,callback,primary=false)=>{const n=el('button',text,{type:'button',class:primary?'assessment-primary':'assessment-secondary'});n.onclick=()=>callback();return n;};
 header.append(el('h1',sandbox?'Teacher workspace':'Assessment Centre'));if(!sandbox)header.append(btn('Back',onBack));shell.append(header,status,body);root.replaceChildren(shell);
 function dismissMenus(event){for(const menu of shell.querySelectorAll('details.assessment-actions[open],details.assessment-unit-picker[open]'))if(!menu.contains(event.target))menu.open=false;}
 function escapeMenus(event){if(event.key==='Escape')for(const menu of shell.querySelectorAll('details.assessment-actions[open],details.assessment-unit-picker[open]')){menu.open=false;menu.querySelector('summary')?.focus();}}
 doc.addEventListener('click',dismissMenus);doc.addEventListener('keydown',escapeMenus);
 let classId=classes.some(c=>c.id===initialClassId)?initialClassId:classes[0]?.id,disposed=false,timer=null,active=null,viewEpoch=0;
 async function call(payload){status.textContent='Working…';try{const value=await invoke(payload);status.textContent='';return value;}catch{status.textContent='Assessment unavailable. Check permissions, connection and content selection, then retry.';return undefined;}}
 function input(label,type,value,attrs={}){const l=el('label',label),n=el('input',null,{type,...attrs});n.value=value;l.append(n);return [l,n];}
 async function list(initialFilter=''){
  if(initialFilter==='templates')return templates();
  clearInterval(timer);active=null;const epoch=++viewEpoch;
  body.replaceChildren();const toolbar=el('div',null,{class:'assessment-toolbar assessment-dashboard-toolbar'}),label=el('label','Class',{class:'assessment-class-control'}),select=el('select',null,{'aria-label':'Class'});
  for(const c of classes){const o=el('option',c.className??c.name,{value:c.id});select.append(o);}select.value=classId??'';
  select.onchange=()=>{classId=select.value;onClassChange(classId);void list();};label.append(select);toolbar.append(label);body.append(toolbar);
  if(!classId){body.append(el('p','No assigned classes.'));return;}
  const create=btn('New test',()=>form(),true);const tools=el('div',null,{class:'assessment-dashboard-actions'});tools.append(create);toolbar.append(tools);
  const loaded=await call({action:'list',classId});if(disposed||epoch!==viewEpoch||!loaded)return;
  const rows=loaded.filter(row=>!row.title.startsWith(templatePrefix));
  const tabs=el('nav',null,{class:'assessment-library-tabs','aria-label':'Assessment library'});
  const history=el('section',null,{class:'assessment-history-panel'});
  const controls=el('div',null,{class:'assessment-toolbar assessment-history-filters'});
  const search=el('input',null,{type:'search','aria-label':'Search assessments',placeholder:'Search tests'});
  let view=initialFilter||'mine';const filters=[['mine','My tests'],['live','Live'],['results','Results'],['templates','Templates']];
  for(const [key,name] of filters){const tab=btn(name,()=>{if(key==='templates')return templates();view=key;drawRows();});tab.dataset.view=key;tabs.append(tab);}
  const archive=btn('Archive',()=>{view=view==='archived'?'mine':'archived';drawRows();});
  const impactBtn=btn('Educational impact',()=>impact());
  controls.append(search,archive,impactBtn);
  const results=el('div',null,{class:'assessment-history-list'});history.append(controls,results);body.append(tabs,history);
  function drawRows(){results.replaceChildren();for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.dataset.view===view));archive.setAttribute('aria-pressed',String(view==='archived'));impactBtn.hidden=view!=='results';const visible=rows.filter(r=>(view==='archived'?r.archivedAt:!r.archivedAt&&(view==='mine'?true:view==='live'?r.state==='live':['closed','released'].includes(r.state)))&&r.title.toLowerCase().includes(search.value.toLowerCase()));
   if(!visible.length){const empty=el('div',null,{class:'assessment-empty'});const emptyCopy=view==='results'?['No released results yet','Closed and released assessments will appear here.']:view==='live'?['No live assessments','Start a confirmed assessment when your class is ready.']:view==='archived'?['No archived assessments','Archived and cancelled assessments will appear here.']:['Your assessment history starts here','Create a supervised vocabulary check to begin.'];empty.append(presetIcon(3),el('h3',search.value?'No matching assessments':emptyCopy[0]),el('p',search.value?'Try a different search.':emptyCopy[1]));if(!rows.length&&view==='mine')empty.append(btn('Start your first assessment',form,true));results.append(empty);}
   for(const row of visible){const article=el('article',null,{class:'assessment-history-card assessment-list-row','data-tone':row.questionTypes?.length===1?row.questionTypes[0]:'mixed'}),detail=el('div',null,{class:'assessment-row-detail'});detail.append(el('strong',row.title),el('small',(classes.find(c=>c.id===classId)?.className??classes.find(c=>c.id===classId)?.name??'')+' · '+(row.scheduledAt?new Date(row.scheduledAt).toLocaleString('en-GB'):'Teacher controlled')));if(row.questionCount!=null)detail.append(el('small',[row.questionTypes?.join(' / '),row.questionCount+' questions',row.durationSeconds/60+' min',row.eligible?row.submitted+'/'+row.eligible+' submitted':null].filter(Boolean).join(' · ')));const actions=el('div',null,{class:'assessment-row-actions'}),menu=el('details',null,{class:'assessment-actions'});menu.append(el('summary','⋯',{'aria-label':'More actions for '+row.title}));const options=el('div',null,{class:'assessment-menu-options'});
    const add=(label,callback)=>options.append(btn(label,()=>{menu.open=false;return callback();}));
    const openLabel=row.archivedAt&&row.state==='ready'?'View assessment':row.archivedAt||['closed','released'].includes(row.state)?'View results':row.state==='draft'?'Edit assessment':row.state==='live'?'Monitor participation':'View assessment';
    if(row.state==='live')add('View assessment details',()=>report(row.id));else{add('Preview assessment',()=>report(row.id,true));add('Duplicate assessment',()=>reuse(row.id,row.title));}
    if(!row.archivedAt&&['draft','closed','released'].includes(row.state))add('Save as template',()=>saveTemplate(row.id,row.title));
    if(!row.archivedAt){if(row.state==='draft')add('Delete draft',()=>deleteDraft(row.id));if(row.state==='ready'){add('Manage scheduling',()=>scheduleRecord(row));add('Start assessment',()=>transitionRecord(row.id,'live','Start assessment'));add('Cancel assessment',()=>cancelReady(row.id));}
    if(row.state==='live')add('Close assessment',()=>transitionRecord(row.id,'closed','Close assessment'));
    if(row.state==='closed')add('Release results',()=>transitionRecord(row.id,'released','Release results'));
    if(row.state==='released')add('Archive assessment',()=>transitionRecord(row.id,'archive','Archive assessment'));}
    if(['closed','released'].includes(row.state))add('Export results',()=>exportResults(row.id));
    menu.append(options);const open=btn(openLabel,()=>report(row.id));open.classList.add('assessment-open-action');actions.append(open,menu);article.append(presetIcon(row.questionTypes?.length===1?Math.max(0,['spelling','meaning','context'].indexOf(row.questionTypes[0])):3),detail,el('span',row.archivedAt?(row.state==='ready'?'Cancelled':'Archived'):row.state,{class:'assessment-state','data-state':row.archivedAt?'archived':row.state}),actions);results.append(article);}
  }search.oninput=drawRows;drawRows();
 }
 async function templates(){
  clearInterval(timer);active=null;const epoch=++viewEpoch;
  const intro=el('div',null,{class:'assessment-section-heading'}),heading=el('div');heading.append(el('h2','Assessment templates'),el('p','Reuse a test or start from a preset.'));const classFilter=el('select',null,{'aria-label':'Class'});for(const c of classes)classFilter.append(el('option',c.className??c.name,{value:c.id}));classFilter.value=classId??'';classFilter.onchange=()=>{classId=classFilter.value;onClassChange(classId);void templates();};intro.append(heading,classFilter,btn('New test',()=>form(),true));const tabs=el('nav',null,{class:'assessment-library-tabs','aria-label':'Assessment library'});for(const [key,name] of [['mine','My tests'],['live','Live'],['results','Results'],['templates','Templates']]){const tab=btn(name,()=>list(key));tab.setAttribute('aria-pressed',String(key==='templates'));tabs.append(tab);}body.replaceChildren(tabs,intro);
  const cards=el('div',null,{class:'assessment-template-grid'});body.append(cards);
  for(const [index,preset] of presets.entries()){const [name,sp,me,co,mins]=preset,card=el('article',null,{class:'assessment-template-card','data-tone':pathwayTones[index]}),action=btn('Use template →',()=>form(preset),true);action.setAttribute('aria-label','Use '+name);const top=el('div',null,{class:'assessment-template-top'}),copy=el('div');copy.append(el('h3',name),el('p',presetDescriptions[index]));top.append(presetIcon(index),copy);card.append(top,el('p',sp+' spelling · '+me+' meaning · '+co+' context · '+mins+' minutes',{class:'assessment-template-meta'}),action);cards.append(card);}
  const rows=await call({action:'list',classId});if(disposed||epoch!==viewEpoch||!rows)return;
  body.append(el('h3','Saved templates and reusable assessments'));
  if(!rows.length)body.append(el('p','No saved assessments in this class yet.'));
  for(const row of rows){const card=el('article',null,{class:'assessment-history-card'});card.append(el('strong',row.title.startsWith(templatePrefix)?row.title.slice(templatePrefix.length):row.title),el('span',row.title.startsWith(templatePrefix)?'Saved template':row.state),btn('Reuse '+(row.title.startsWith(templatePrefix)?row.title.slice(templatePrefix.length):row.title),()=>reuse(row.id,row.title)));if(row.title.startsWith(templatePrefix))card.append(btn('Edit template',()=>report(row.id)));body.append(card);}
 }
 // Same aggregate presentation for impact and the authorised moderated cycle.
 function impactComparison(label,c,{illustrative=false,csv=null,onOutcome=null,exportLabel=label}={}){
  const options={illustrative},allowed=canReportGrowth(c,options);
  const card=el('article',null,{class:'assessment-impact-card assessment-question impact-matched-card'});
  card.append(el('h3',label),el('p',comparisonStatus(c,options)));
  if(csv)csv.push(...comparisonExportRows(exportLabel,c,options));
  if(!allowed){card.append(el('p','Growth unavailable — comparable independent evidence is required.',{class:'assessment-evidence-note'}));if(!illustrative&&c?.moderatedComparable!==true)return card;}
  const fmt=n=>n==null?'Unavailable':Number(n).toFixed(1),delta=c.changePercentagePoints;
  if(allowed){
   const visual=el('div',null,{class:'impact-pair-visual'});
   for(const [name,value] of [['Matched baseline',c.baselineAverage],['Matched comparison',c.followupAverage]]){
    const row=el('div',null,{class:'impact-pair-row'});row.append(el('span',name),el('strong',fmt(value)+'%'),el('meter',null,{min:'0',max:'100',value:String(value),'aria-label':name}));visual.append(row);
   }
   visual.append(el('strong',(delta>0?'+':'')+fmt(delta)+' pp',{'data-change':delta>0?'improved':delta<0?'declined':'unchanged',class:'impact-delta'}));card.append(visual);
  }
  card.append(el('p',c.paired+' matched · '+c.missing+' excluded from baseline cohort'));
  const detail=matchedCoverage(c);
  if(!detail){card.append(el('p','Detailed cohort coverage and change distribution unavailable from this report source.'));return card;}
  const {coverage:v,distribution:d,marks}=detail;

  const bar=el('div',null,{class:'impact-change-bar',role:'img','aria-label':'Improved '+d.improved+', unchanged '+d.unchanged+', declined '+d.declined});
  const legend=el('div',null,{class:'impact-change-legend'});
  for(const [key,name] of [['improved','Improved'],['unchanged','Unchanged'],['declined','Declined']]){
   if(d[key]){const segment=el('span',null,{'data-change':key});segment.style.flexGrow=String(d[key]);bar.append(segment);}
   const item=onOutcome&&d[key]?btn(name+' '+d[key],()=>onOutcome(key)):el('span',name+' '+d[key]);item.dataset.change=key;legend.append(item);
  }
  if(c.paired)card.append(bar,legend);
  const exclusions=el('details',null,{class:'assessment-impact-breakdown'});exclusions.append(el('summary','Eligibility and missing evidence'));
  exclusions.append(el('p','Baseline: '+v.baselineCompleted+'/'+v.baselineEligible+' submitted · Follow-up: '+v.followupCompleted+'/'+v.followupEligible+' submitted'));if(marks)exclusions.append(el('p','Matched mean marks: '+fmt(marks.baseline)+' → '+fmt(marks.followup)+' / '+marks.maximum));
  for(const [key,name] of Object.entries(EXCLUSION_LABELS))exclusions.append(el('p',name+': '+v.excluded[key]));
  exclusions.append(el('p','Follow-up-only eligible (outside baseline cohort): '+v.followupOnlyEligible),el('p','Exclusions are mutually exclusive; changed eligibility takes precedence, then missing baseline, then missing follow-up.'));
  card.append(exclusions);
  return card;
 }
 async function moderatedCycles(){
  clearInterval(timer);active=null;const epoch=++viewEpoch,selectedClass=classId;
  body.replaceChildren();
  const panel=el('section',null,{class:'cycle-ux'});body.append(panel);
  const top=el('div',null,{class:'impact-toolbar'});top.append(el('h2','Moderated assessment cycles'),btn('Back to Educational Impact',()=>impact()));panel.append(top);if(sandbox)panel.append(el('p','SYNTHETIC SANDBOX · No genuine assessment activation or school impact claim.',{class:'assessment-synthetic-warning'}));
  const tabs=el('nav',null,{class:'assessment-library-tabs','aria-label':'Assessment cycle type'}),vocabulary=el('section'),writing=el('section');writing.hidden=true;
  const choose=key=>{vocabulary.hidden=key!=='vocabulary';writing.hidden=key!=='writing';for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.tab===key));};
  for(const [key,name] of (sandbox?[['vocabulary','Vocabulary'],['writing','Writing']]:[['vocabulary','Vocabulary']])){const b=btn(name,()=>choose(key));b.dataset.tab=key;tabs.append(b);}if(sandbox)panel.append(tabs);panel.append(vocabulary,writing);choose('vocabulary');
  if(sandbox)mountSandboxWritingTeacher(writing,{invoke,classId:selectedClass,isCurrent:()=>!disposed&&epoch===viewEpoch});
  const drafts=await call({action:'list',classId:selectedClass});if(!drafts||disposed||epoch!==viewEpoch)return;
  const cycles=await call({action:'cycles',classId:selectedClass});if(!cycles||disposed||epoch!==viewEpoch)return;
  const form=el('form',null,{class:'cycle-create cycle-vocabulary-create assessment-impact-panel',hidden:''});
  const intro=el('div',null,{class:'cycle-wide cycle-registration-head'});intro.append(el('h3','Register a prospective cycle'),el('p','Choose equivalent drafts with the same coverage and duration. Registration does not open or schedule assessments.'));form.append(intro);
  const options=drafts.filter(r=>r.state==='draft'&&!r.archivedAt&&!r.title.startsWith(templatePrefix));
  const stages=el('div',null,{class:'cycle-stage-track cycle-wide'});
  const stageDetails=[['Baseline','Baseline draft','Independent starting point','baseline'],['Follow-up','Follow-up draft','After targeted practice','followup'],['Delayed recall','Delayed draft','Later independent check','delayed']];
  const selectors=stageDetails.map(([name,label,description,tone])=>{
   const stage=el('div',null,{class:'cycle-stage','data-stage':tone,'data-selected':'false'}),head=el('div',null,{class:'cycle-stage-head'}),mark=el('span','',{class:'cycle-stage-mark','aria-hidden':'true'}),copy=el('div');copy.append(el('h4',name),el('p',description));head.append(mark,copy);
   const l=el('label',null,{class:'cycle-draft'}),select=el('select',null,{required:'','aria-label':label}),meta=el('p','Not selected',{class:'cycle-draft-meta'});select.append(el('option','Choose draft',{value:''}));for(const d of options)select.append(el('option',d.title,{value:d.id}));l.append(select);stage.append(head,l,meta);stages.append(stage);
   select.addEventListener('change',()=>{const d=options.find(x=>x.id===select.value);stage.dataset.selected=String(Boolean(d));meta.textContent=d?[d.questionCount!=null?d.questionCount+' questions':null,d.durationSeconds!=null?d.durationSeconds/60+' min':null,'Draft selected'].filter(Boolean).join(' · '):'Not selected';updateReadiness();});return select;
  });form.append(stages);
  const [pl,plan]=input('Targeted practice plan','text','',{required:'',maxlength:'1000'}),[ml,moderation]=input('Moderation note (coverage, difficulty and supervision checked)','text','',{required:'',maxlength:'1000'}),[minLabel,min]=input('Earliest delayed check (days)','number','7',{min:'1',max:'365',required:''}),[maxLabel,max]=input('Latest delayed check (days)','number','14',{min:'1',max:'365',required:''});
  const setup=el('div',null,{class:'cycle-wide cycle-setup'}),notes=el('section',null,{class:'cycle-notes'});notes.append(el('h4','Practice and moderation'),pl,ml);
  const windowBox=el('fieldset',null,{class:'cycle-window'});windowBox.append(el('legend','Delayed assessment window'),el('p','Days after follow-up'));const range=el('div',null,{class:'cycle-range'});range.append(minLabel,el('span','–',{'aria-hidden':'true'}),maxLabel);windowBox.append(range);setup.append(notes,windowBox);form.append(setup);
  const submit=el('button','Register cycle',{type:'submit',class:'assessment-primary'}),controls=el('div',null,{class:'cycle-wide cycle-actions'}),readiness=el('div',null,{class:'cycle-readiness','aria-live':'polite'}),guidance=el('p'),missing=btn('Prepare drafts',()=>list());readiness.append(guidance,missing);
  const create=btn('New vocabulary cycle',()=>{form.hidden=false;selectors[0].focus();},true),cancel=btn('Cancel',()=>{form.hidden=true;create.focus();});controls.append(readiness,cancel,submit);form.append(controls);submit.disabled=options.length<3;
  function updateReadiness(){const picked=new Set(selectors.map(x=>x.value).filter(Boolean)).size;guidance.textContent=options.length<3?'Prepare at least three compatible drafts ('+options.length+'/3 available).':picked<3?picked+'/3 distinct drafts selected.':'3/3 distinct drafts selected. Complete the notes and verify comparability.';readiness.dataset.complete=String(options.length>=3&&picked===3);missing.hidden=options.length>=3;}
  updateReadiness();
  form.onsubmit=async event=>{event.preventDefault();const [baselineId,followupId,delayedId]=selectors.map(x=>x.value);if(new Set([baselineId,followupId,delayedId]).size!==3||Number(max.value)<Number(min.value)){status.textContent='Choose three distinct drafts and a valid delay window.';return;}submit.disabled=true;const id=await call({action:'create-cycle',classId:selectedClass,baselineId,followupId,delayedId,practicePlan:plan.value,moderationNote:moderation.value,minDays:Number(min.value),maxDays:Number(max.value)});if(disposed||epoch!==viewEpoch)return;if(id){void moderatedCycles();}else submit.disabled=false;};
  const tools=el('div',null,{class:'impact-toolbar'});tools.append(el('h3','Vocabulary cycles'),create);const results=el('section',null,{class:'cycle-results'});vocabulary.append(tools,form,results);
  if(!cycles.length){const empty=el('div',null,{class:'assessment-empty'});empty.classList.add('cycle-empty');empty.append(el('h3','No registered cycles'),el('p','Register three comparable drafts before opening the baseline.'));if(options.length<3)empty.append(btn('Prepare assessment drafts',()=>list(),true));else empty.append(btn('Register your first cycle',()=>create.click(),true));results.append(empty);}
  for(const c of cycles){const row=el('article',null,{class:'cycle-row'});const top=el('div',null,{class:'impact-toolbar'});top.append(el('strong',c.title),el('span','Vocabulary · registered',{class:'cycle-chip'}));const open=btn('View cycle',()=>cycleReport(c));open.setAttribute('aria-label',c.title);top.append(open);const steps=el('div',null,{class:'cycle-steps'});for(const [name,id] of [['Baseline',c.baselineId],['Targeted practice',null],['Follow-up',c.followupId],['Delayed assessment',c.delayedId]]){const assessment=id?drafts.find(d=>d.id===id):null;const state=assessment?.state;const stage=el('span',name+' · '+(name==='Targeted practice'?'Plan recorded; completion unverified':state==='released'?'Released':state==='closed'?'Closed':state==='live'?'Live':state==='ready'?'Ready':state==='draft'?'Draft':'Not verified'),{'data-state':state??'unknown'});steps.append(stage);}row.append(top,steps);results.append(row);}
  async function cycleReport(c){
   const data=await call({action:'cycle-report',classId:selectedClass,cycleId:c.id});if(!data||disposed||epoch!==viewEpoch)return;
   const report=el('section',null,{class:'assessment-impact-panel'});report.append(el('h3',c.title),el('p',(sandbox?'SYNTHETIC EVIDENCE · ':'Practice plan · ')+c.practicePlan),el('p',data.status==='available'?'Matched descriptive comparison':'Insufficient comparable evidence ('+String(data.reason).replaceAll('_',' ')+'). Release all three independently supervised checkpoints within the moderated window.'));
   const fmt=v=>v==null?'Unavailable':Number(v).toFixed(1);
   const csv=[[sandbox?'Synthetic evidence only':'Moderated classroom evidence','Cycle',c.title],['Checkpoint','Eligible','Completed','Incomplete','Not started','Mean percentage']];
   for(const f of data.forms??[]){report.append(el('p',f.phase+' · '+f.completed+'/'+f.eligible+' completed · '+fmt(f.average)+'% · '+f.notStarted+' not started, '+f.incomplete+' incomplete'));csv.push([f.phase,f.eligible,f.completed,f.incomplete,f.notStarted,f.average]);}
   if(data.synthetic!==sandbox)return;
   for(const [label,x] of [['Baseline to follow-up',data.comparison],['Follow-up to delayed',data.delayedComparison]])if(x){
    // The cycle endpoint already enforces prospective moderation conditions.
    report.append(impactComparison(label,{...x,moderatedComparable:true},{csv}));
   }
   if(data.synthetic===true&&data.interventionFollowUp){
    const follow=data.interventionFollowUp;
    const panel=el('section',null,{class:'assessment-impact-panel'});
    panel.append(el('h4','Intervention follow-up · synthetic only'));
    if(follow.status!=='teacher_review_required')panel.append(el('p','Insufficient independent evidence: '+String(follow.reason??'missing paired results').replaceAll('_',' ')));
    else{
     const names={improved:'Improved',persistent_weakness:'Persistent weakness',inconclusive:'Inconclusive',insufficient_evidence:'Insufficient evidence'};
     panel.append(el('p','Proposed outcomes · at least '+follow.rules.minimumItems+' matched items; baseline below '+follow.rules.weakBelowPercent+'%. Improved requires ≥'+follow.rules.improvedMinimumGain+' percentage points and ≥'+follow.rules.improvedMinimumFollowUp+'% follow-up.'));
     const counts=Object.fromEntries(Object.keys(names).map(k=>[k,follow.rows.filter(r=>r.proposal===k).length]));
     for(const [key,label] of Object.entries(names)){panel.append(el('p',label+': '+counts[key]));csv.push(['Synthetic proposed outcome',label,counts[key]]);}
     const list=el('details',null,{class:'assessment-private-report'});list.append(el('summary','Inspect fictional learner comparisons'));
     for(const [i,r] of follow.rows.entries())list.append(el('p','Fictional learner '+(i+1)+' · '+names[r.proposal]+' · '+fmt(r.baseline)+' → '+fmt(r.followup)+'%'));
     panel.append(list);
     const status=el('p',data.interventionReview?'Reviewed synthetic comparison':'Not reviewed · proposals only',{role:'status'}),review=btn('Confirm synthetic comparison review',async()=>{
      review.disabled=true;
      const confirmed=await call({action:'review-intervention-followup',classId:selectedClass,cycleId:c.id});
      if(disposed||epoch!==viewEpoch)return;
      if(confirmed?.interventionReview?.reviewedAt){status.textContent='Reviewed synthetic comparison · stored in the sandbox only.';}
      else {status.textContent='Review not saved. Try again.';review.disabled=false;}
     });
     review.disabled=Boolean(data.interventionReview);
     panel.append(status,review);
    }
    report.append(panel);
   }
   for(const note of data.limitations??[]){report.append(el('p',note));csv.push(['Limitation',note]);}
   if(data.formRelationship){const relationship='Form relationship: '+data.formRelationship+' · Delayed gap: '+fmt(data.delayedGapDays)+' days';report.append(el('p',relationship));csv.push(['Conditions',relationship]);}report.append(el('p','Independent supervised forms; same scoring scale, coverage and duration. Teacher moderation is not psychometric equating.',{class:'assessment-evidence-note'}));
   report.append(btn('Export aggregate CSV',()=>{const encode=v=>{let x=String(v??'');if(/^[=+@-]/.test(x))x="'"+x;return '"'+x.replaceAll('"','""')+'"';};const url=URL.createObjectURL(new Blob([csv.map(r=>r.map(encode).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})),a=el('a',null,{href:url,download:sandbox?'synthetic-moderated-cycle.csv':'moderated-classroom-cycle.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}),btn('Print report',()=>doc.defaultView.print()));
   results.querySelector('[data-cycle-report]')?.remove();report.dataset.cycleReport='true';results.append(report);
  }
 }
 async function impact(start=null,end=null,example=false){
  clearInterval(timer);active=null;const epoch=++viewEpoch;
  const actual=await call({action:'impact',classId,start,end});if(!actual||disposed||epoch!==viewEpoch)return;
  const data=example&&sandbox?exampleImpact():actual;
  const dashboard=el('section',null,{class:'assessment-impact-dashboard impact-ux impact-acceptance'}),heading=el('div',null,{class:'assessment-impact-heading'}),headingCopy=el('div');headingCopy.append(el('h2','Educational Impact'),el('p',(classes.find(c=>c.id===classId)?.className??classes.find(c=>c.id===classId)?.name??'Selected class')+' · '+impactPeriod(start,end)));heading.append(headingCopy,btn('All assessments',()=>list('results')));dashboard.append(heading);body.replaceChildren(dashboard);
  if(sandbox){const tools=el('div',null,{class:'impact-toolbar impact-sandbox-switch'});tools.append(el('span',example?'ILLUSTRATIVE SYNTHETIC SAMPLE · Fictional results, not school impact.':'SYNTHETIC EVIDENCE · Not a school impact claim.',{class:'assessment-synthetic-warning'}),btn(example?'Show sandbox assessment results':'Explore populated example dashboard',()=>impact(null,null,!example)),btn('Moderated assessment cycles',()=>moderatedCycles()));dashboard.append(tools);}else dashboard.append(btn('Moderated assessment cycles',()=>moderatedCycles()));
  const evidence=el('div',null,{class:'impact-domain-strip','aria-label':'Evidence categories'});for(const [name,desc] of [['Usage','Participation, not attainment'],['Supported practice','Pathway and Unit Check signals'],['Retention','Observed delayed recall, not a forgetting curve'],['Independent attainment','Released supervised assessments']]){const item=el('span',name,{title:desc});evidence.append(item);}dashboard.append(evidence);
  const headline=headlineComparison(data.comparisons,{illustrative:example&&sandbox}),matched=headline.comparison,delayed=data.forms.filter(f=>f.phase==='delayed'),retention=delayed.length===1?delayed[0].average:null;
  const fmt=n=>n==null?'Not available':Number(n).toFixed(1)+'%';
  const chart=(label,value)=>{const row=el('div',null,{class:'assessment-chart-row'});row.append(el('span',label),el('strong',fmt(value)));if(value!=null){const meter=el('meter',null,{min:'0',max:'100',value:String(value),'aria-label':label});row.append(meter);}return row;};
  const label=id=>data.labels.find(x=>x.id===id)?.title??id;
  const filter=el('form',null,{class:'assessment-toolbar assessment-impact-filter'});const [fl,from]=input('Assessment period start','date',start?.slice(0,10)??'');const [ul,until]=input('Assessment period end (exclusive)','date',end?.slice(0,10)??'');filter.append(fl,ul,el('button','Apply dates',{type:'submit'}));filter.onsubmit=e=>{e.preventDefault();void impact(from.value?new Date(from.value+'T00:00:00+08:00').toISOString():null,until.value?new Date(until.value+'T00:00:00+08:00').toISOString():null);};if(!example)dashboard.append(filter);
  const csv=[...(sandbox?[[example?'ILLUSTRATIVE SYNTHETIC SAMPLE — fictional results':'SYNTHETIC EVIDENCE — not school data']]:[]),['Class',classes.find(c=>c.id===classId)?.className??classes.find(c=>c.id===classId)?.name??'Selected class'],['Period',impactPeriod(start,end)],['Form','Phase','Eligible','Completed','Incomplete','Not started','Mean %','Spelling %','Meaning %','Context %']];
  const panels=el('section',null,{class:'impact-story'}),comparisonPanel=el('div',null,{class:'impact-story-main'}),retentionPanel=el('section',null,{class:'impact-retention-strip'});dashboard.append(panels);panels.append(comparisonPanel);
  const storyHead=el('header',null,{class:'impact-story-head'}),storyTitle=el('div');storyTitle.append(el('h3','Learning progress'),el('p','Matched independent assessment evidence',{class:'assessment-impact-subtitle'}));storyHead.append(storyTitle);comparisonPanel.append(storyHead);
  if(headline.reason&&data.forms.length)comparisonPanel.append(el('p',headline.reason,{class:'assessment-evidence-note'}));
  const formPanel=el('details',null,{class:'assessment-methods'});formPanel.append(el('summary','Released assessment evidence'));const formGrid=el('div',null,{class:'impact-form-grid'});formPanel.append(formGrid);
  for(const f of data.forms){
   const card=el('article',null,{class:'assessment-question assessment-impact-card'});card.append(el('h3',label(f.id)),el('p',f.phase+' · '+f.completed+'/'+f.eligible+' complete · '+fmt(f.average)+' mean'));
   card.append(chart('Mean attainment',f.average));const breakdown=el('details',null,{class:'assessment-impact-breakdown'});breakdown.append(el('summary','Question-type breakdown'));for(const [type,b] of Object.entries(f.breakdown))breakdown.append(chart(type+' ('+b.correct+'/'+b.total+')',b.accuracy));card.append(breakdown);
   formGrid.append(card);csv.push([label(f.id),f.phase,f.eligible,f.completed,f.incomplete,f.notStarted,f.average,f.breakdown.spelling.accuracy,f.breakdown.meaning.accuracy,f.breakdown.context.accuracy]);
  }
  const comparisonGrid=el('div',null,{class:'impact-series-list'});comparisonPanel.append(comparisonGrid);
  const verified=data.comparisons.filter(c=>canReportGrowth(c,{illustrative:example&&sandbox}));
  function learnerMatch(row,c){if(!c)return null;const a=row.results.filter(r=>r.formId===c.baselineId),b=row.results.filter(r=>r.formId===c.followupId);if(a.length!==1||b.length!==1||![a[0],b[0]].every(r=>r?.status==='submitted'&&Number.isInteger(r.score)&&Number.isInteger(r.total)&&r.total>0&&r.score>=0&&r.score<=r.total))return null;const [first]=a,[last]=b;const cross=last.score*first.total-first.score*last.total;return {change:100*cross/(last.total*first.total),outcome:cross>0?'improved':cross<0?'declined':'unchanged'};}
  function verifiedRows(c){const d=matchedCoverage(c)?.distribution;if(!d)return false;const series=data.studentSeries??[];if(new Set(series.map(r=>r.id)).size!==series.length)return false;const rows=series.map(r=>learnerMatch(r,c)).filter(Boolean);return rows.length===c.paired&&Math.abs(rows.reduce((n,r)=>n+r.change,0)/rows.length-c.changePercentagePoints)<0.00001&&['improved','unchanged','declined'].every(k=>rows.filter(r=>r.outcome===k).length===d[k]);}
  const supported=verified.filter(verifiedRows);
  const datedLabel=id=>{const value=data.labels.find(x=>x.id===id)?.openedAt;return label(id)+(value&&Number.isFinite(Date.parse(value))?' · '+new Date(value).toLocaleDateString('en-GB',{timeZone:'Asia/Shanghai'}):'');};
  const allowedOptions={illustrative:example&&sandbox};
  const axis=el('div',null,{class:'impact-plot-axis','aria-hidden':'true'});for(const tick of ['0%','25%','50%','75%','100%'])axis.append(el('span',tick));
  if(verified.length){const titles=el('div',null,{class:'impact-series-head'}),left=el('div');left.append(el('span','Mean attainment'),axis);titles.append(left,el('span','Learner outcomes'),el('span','Cohort coverage'));comparisonGrid.append(titles);}
  for(const c of data.comparisons){
   const comparisonLabel=datedLabel(c.baselineId)+' → '+datedLabel(c.followupId),allowed=canReportGrowth(c,allowedOptions),coverage=matchedCoverage(c);
   csv.push(...comparisonExportRows(label(c.baselineId)+' → '+label(c.followupId),c,allowedOptions));
   const series=el('section',null,{class:'impact-series','aria-label':comparisonLabel});comparisonGrid.append(series);
   const top=el('div',null,{class:'impact-series-title'});top.append(el('h4',comparisonLabel),el('small',comparisonStatus(c,allowedOptions)));series.append(top);
   if(!allowed){series.append(el('p','Growth unavailable — comparable independent evidence is required.',{class:'assessment-evidence-note'}));if(!allowedOptions.illustrative&&c.moderatedComparable!==true)continue;}
   const grid=el('div',null,{class:'impact-series-grid'}),plot=el('div',null,{class:'impact-plot'}),outcomes=el('div',null,{class:'impact-outcomes'}),cohort=el('div',null,{class:'impact-cohort'});grid.append(plot,outcomes,cohort);series.append(grid);
   if(allowed){
    for(const [kind,name,value] of [['baseline','Baseline',c.baselineAverage],['followup',c.phase==='delayed'?'Delayed':'Follow-up',c.followupAverage]]){
     const row=el('div',null,{class:'impact-plot-row','data-series':kind}),track=el('div',null,{class:'impact-plot-track'}),fill=el('span',null,{class:'impact-plot-fill'});fill.style.width=value+'%';track.append(fill);row.append(el('span',name),track,el('strong',fmt(value)));plot.append(row);
    }
    const delta=c.changePercentagePoints;const change=el('div',null,{class:'impact-plot-change','data-change':delta>0?'improved':delta<0?'declined':'unchanged'});change.append(el('strong',(delta>0?'+':'')+delta.toFixed(1)+' pp'),el('span',c.phase==='delayed'?'vs matched baseline':'matched change'));plot.append(change);
   }
   cohort.append(el('strong',c.paired+' / '+(c.paired+c.missing)),el('span','matched baseline learners'),el('small',c.missing+' excluded'));
   const detail=el('details',null,{class:'impact-coverage-detail'});detail.append(el('summary','Coverage details'));cohort.append(detail);
   if(coverage){
    const {coverage:v,distribution:d,marks}=coverage;
    const bar=el('div',null,{class:'impact-change-bar',role:'img','aria-label':'Improved '+d.improved+', unchanged '+d.unchanged+', declined '+d.declined});const legend=el('div',null,{class:'impact-outcome-list'});
    for(const [key,name] of [['improved','Improved'],['unchanged','Unchanged'],['declined','Declined']]){
     if(d[key]){const segment=el('span',null,{'data-change':key});segment.style.flexGrow=String(d[key]);bar.append(segment);}
     const item=supported.includes(c)&&d[key]?btn(name+' '+d[key],()=>openOutcome(c,key)):el('span',name+' '+d[key]);item.dataset.change=key;legend.append(item);
    }
    if(c.paired)outcomes.append(bar,legend);
    detail.append(el('p','Baseline: '+v.baselineCompleted+'/'+v.baselineEligible+' submitted · Follow-up: '+v.followupCompleted+'/'+v.followupEligible+' submitted'));if(marks)detail.append(el('p','Matched mean marks: '+marks.baseline.toFixed(1)+' → '+marks.followup.toFixed(1)+' / '+marks.maximum));
    for(const [key,name] of Object.entries(EXCLUSION_LABELS))detail.append(el('p',name+': '+v.excluded[key]));detail.append(el('p','Follow-up-only eligible (outside baseline cohort): '+v.followupOnlyEligible),el('p','Exclusions are mutually exclusive; changed eligibility takes precedence, then missing baseline, then missing follow-up.'));
   }else{outcomes.append(el('p','Outcome distribution unavailable.'));detail.append(el('p','Detailed cohort coverage and change distribution unavailable from this report source.'));}
  }
  const retentionIntro=el('div');retentionIntro.append(el('h3','Delayed vocabulary recall'),el('p','Observed accuracy by unit · not a retention gain'));retentionPanel.append(retentionIntro);
  const delayedMetric=el('div',null,{class:'impact-delayed-metric'});delayedMetric.append(el('strong',fmt(retention)),el('small','Single delayed form attainment'));retentionPanel.append(delayedMetric);dashboard.append(retentionPanel);

  const detail=el('details',null,{class:'assessment-methods assessment-impact-detail'});detail.append(el('summary','Detailed comparisons and learner breakdowns'));dashboard.append(detail);for(const c of data.comparisons){
   if(canReportGrowth(c,{illustrative:example&&sandbox})&&c.confidence95)detail.append(el('p','Descriptive 95% interval: '+c.confidence95.lower.toFixed(1)+' to '+c.confidence95.upper.toFixed(1)+' percentage points.'));
   if(IMPACT_ADVANCED_ANALYSIS_ENABLED)for(const b of c.attainmentBands??[])detail.append(el('p','Baseline '+b.name+' group: n='+b.n+'; '+fmt(b.baseline)+' → '+fmt(b.final)));
   if(IMPACT_ADVANCED_ANALYSIS_ENABLED&&c.attainmentGap)detail.append(el('p','Higher–lower attainment gap change: '+c.attainmentGap.change.toFixed(1)+' percentage points'));
   if(IMPACT_ADVANCED_ANALYSIS_ENABLED&&c.baselineAdjustedUsage)detail.append(el('p','Baseline-adjusted descriptive association: '+c.baselineAdjustedUsage.percentagePointsPerObservedDay.toFixed(2)+' percentage points per observed day (n='+c.baselineAdjustedUsage.n+'). Not causal.'));
   if(IMPACT_ADVANCED_ANALYSIS_ENABLED)for(const g of c.usageGroups??[])detail.append(el('p',g.name+': n='+g.n+'; baseline '+fmt(g.baseline)+' → '+fmt(g.final)));
  }
  if(IMPACT_ADVANCED_ANALYSIS_ENABLED){detail.append(el('h3','Delayed assessment by observed Hub exposure gap'));for(const g of data.retentionByObservedGap??[])detail.append(el('p',g.key+': '+fmt(g.accuracy)+' ('+g.correct+'/'+g.total+')'));}
  const learnerSection=el('section',null,{class:'impact-learners assessment-private-report'});const learnerHeader=el('header',null,{class:'impact-learner-header'});learnerHeader.append(el('h3','Learner evidence'),el('small','Private · select a learner to expand assessment results'));learnerSection.append(learnerHeader);dashboard.insertBefore(learnerSection,detail);
  const filters=el('div',null,{class:'impact-learner-filters assessment-private-report'}),search=el('input',null,{type:'search',placeholder:'Search learners','aria-label':'Search learners'}),names=el('select',null,{'aria-label':'Learner'}),outcome=el('select',null,{'aria-label':'Learner outcome'}),pair=el('select',null,{'aria-label':'Learner comparison'});
  names.append(el('option','All students',{value:''}));for(const row of data.studentSeries??[])names.append(el('option',row.name??'Student',{value:row.id}));
  for(const [value,name] of [['','All outcomes'],['improved','Improved'],['unchanged','Unchanged'],['declined','Declined'],['insufficient','Unavailable']])outcome.append(el('option',name,{value}));
  pair.append(el('option','No verified learner comparison',{value:''}));for(const [i,c] of supported.entries())pair.append(el('option',label(c.baselineId)+' → '+label(c.followupId),{value:String(i)}));if(supported.length)pair.value='0';else outcome.disabled=true;
  filters.append(search,names,pair,outcome);learnerSection.append(filters);
  const individuals=el('div',null,{class:'assessment-private-report impact-learner-table'});learnerSection.append(individuals);
  function openOutcome(c,key){pair.value=String(supported.indexOf(c));outcome.value=key;search.value='';names.value='';renderIndividuals();search.focus();learnerSection.scrollIntoView({block:'start'});}
  function renderIndividuals(){
   individuals.replaceChildren();const c=pair.value===''?null:supported[Number(pair.value)];
   const table=el('table'),head=el('thead'),hr=el('tr');for(const label of ['Learner','Baseline','Follow-up','Delayed','Change','Evidence'])hr.append(el('th',label,{scope:'col'}));head.append(hr);table.append(head);const tb=el('tbody');table.append(tb);
   for(const row of data.studentSeries??[]){
    if(names.value&&row.id!==names.value||!(row.name??'Student').toLowerCase().includes(search.value.toLowerCase()))continue;const m=learnerMatch(row,c);if(outcome.value&&(m?.outcome??'insufficient')!==outcome.value)continue;
    const tr=el('tr'),evidenceRow=el('tr',null,{hidden:'',class:'impact-expanded-learner'}),cell=el('td',null,{colspan:'6'});for(const result of row.results)cell.append(el('p',label(result.formId)+': '+(result.score==null?result.status.replaceAll('_',' '):result.score+' / '+result.total)+' · '+result.status.replaceAll('_',' ')));evidenceRow.append(cell);
    const toggle=btn(row.name??'Student',()=>{evidenceRow.hidden=!evidenceRow.hidden;toggle.setAttribute('aria-expanded',String(!evidenceRow.hidden));});toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label',row.name??'Student');toggle.classList.add('impact-learner-toggle');const name=el('th',null,{scope:'row'});name.append(toggle);tr.append(name);
    for(const phase of ['baseline','followup','delayed']){const exact=c&&(phase==='baseline'?c.baselineId:phase===c.phase?c.followupId:null),ids=exact?[exact]:data.forms.filter(f=>f.phase===phase).map(f=>f.id),r=ids.length===1?row.results.find(r=>r.formId===ids[0]):null;tr.append(el('td',ids.length>1?'See evidence':r?.score!=null?r.score+' / '+r.total:r?.status?.replaceAll('_',' ')??'—'));}
    tr.append(el('td',m?(m.change>0?'+':'')+m.change.toFixed(1)+' pp':'—'),el('td',m?m.outcome[0].toUpperCase()+m.outcome.slice(1):'Unavailable',{'data-change':m?.outcome??'unknown'}));tb.append(tr,evidenceRow);
   }
   if(!tb.children.length)individuals.append(el('p','No matching learner evidence.'));else individuals.append(table);
  }
  search.oninput=names.onchange=outcome.onchange=()=>renderIndividuals();pair.onchange=()=>{outcome.disabled=pair.value==='';outcome.value='';renderIndividuals();};renderIndividuals();
  const unitFilter=el('select',null,{'aria-label':'Retention vocabulary unit'}),retentionCharts=el('div',null,{class:'assessment-impact-grid'});unitFilter.append(el('option','All units',{value:''}));for(const g of data.retentionByUnit??[])unitFilter.append(el('option','Unit '+g.key,{value:g.key}));function renderRetention(){retentionCharts.replaceChildren();for(const g of (data.retentionByUnit??[]).filter(g=>!unitFilter.value||String(g.key)===unitFilter.value))retentionCharts.append(chart('Unit '+g.key+' ('+g.correct+'/'+g.total+')',g.accuracy));if(!retentionCharts.children.length)retentionCharts.append(el('p','No delayed vocabulary evidence available.'));}unitFilter.onchange=renderRetention;renderRetention();const retentionUnits=el('div',null,{class:'impact-retention-units'});retentionUnits.append(unitFilter,retentionCharts);retentionPanel.append(retentionUnits);
  if(!data.comparisons.length){const empty=el('div',null,{class:'impact-empty-state'});empty.append(el('h4',data.forms.length?'No comparable released baseline and follow-up yet.':'No released assessment evidence yet'),el('p','Release a moderated baseline and a comparable follow-up to measure matched student improvement. Missing evidence is not zero attainment.'));comparisonPanel.append(empty);}
  const limitations=[...initialImpactLimitations(data.limitations),'Participation bias, attrition, task difficulty and external exposure can affect observed outcomes. No verified reading, listening or paraphrasing independent matched series; usage is not attainment.'];const methods=el('details',null,{class:'assessment-methods assessment-impact-methodology'});methods.append(el('summary','Methodology & limitations'));for(const l of limitations)methods.append(el('p',l));const dictionary=el('details',null,{class:'assessment-methods'});dictionary.append(el('summary','Evidence sources and metric definitions'));for(const m of IMPACT_METRICS){const item=el('article',null,{class:'impact-definition'});item.append(el('h3',m.name+' · '+m.category),el('p',m.definition),el('p','Source: '+m.source),el('p',m.limitation));dictionary.append(item);}const context=el('div',null,{class:'impact-context'});context.append(formPanel,dictionary,methods,detail);dashboard.append(context);dashboard.append(el('p','Descriptive evidence only; observed differences do not establish causation.',{class:'assessment-evidence-note'}));
  const actions=el('div',null,{class:'assessment-impact-actions'});heading.append(actions);actions.append(btn('Print report',()=>doc.defaultView.print()),btn('Export aggregate CSV',()=>{
   const encode=v=>{let s=String(v??'');if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
   const lines=csv.map(r=>r.map(encode).join(','));
   lines.push('', ['Retention unit','Correct','Total','Accuracy %'].map(encode).join(','));
   for(const g of data.retentionByUnit??[])lines.push([g.key,g.correct,g.total,g.accuracy].map(encode).join(','));
   if(IMPACT_ADVANCED_ANALYSIS_ENABLED){lines.push('', ['Observed exposure gap','Correct','Total','Accuracy %'].map(encode).join(','));for(const g of data.retentionByObservedGap??[])lines.push([g.key,g.correct,g.total,g.accuracy].map(encode).join(','));}
   lines.push('',...limitations.map(l=>encode(l)),'',['Metric','Category','Definition','Source','Limitation'].map(encode).join(','),...IMPACT_METRICS.map(m=>[m.name,m.category,m.definition,m.source,m.limitation].map(encode).join(',')));
   const url=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
   const a=el('a',null,{href:url,download:'supervised-assessment-impact.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  },true));
 }
 function form(preset=null){
  const epoch=++viewEpoch;
  body.replaceChildren();
  const f=el('form',null,{class:'assessment-wizard'}),heading=el('h2','New test',{class:'assessment-builder-heading'});
  const stages=['Details','Vocabulary','Questions'];const panels=stages.map(name=>el('section',null,{class:'assessment-stage assessment-stage-'+name.toLowerCase()}));
  let choices=[],selectedUnits=new Map(),wordsKey='',mode='automatic',fixed=new Map(),refreshSummary=()=>{};
  const [tl,title]=input('Test name','text','Vocabulary spelling check',{required:'',maxlength:'200'});
  const [dl,duration]=input('Time limit (minutes)','number','7',{min:'1',max:'60',required:''});
  const [schedLabel,schedule]=input('Scheduled availability (optional, local time)','datetime-local','');
  const [sl,spelling]=input('Spelling questions','number','10',{min:'0',max:'100',required:''});
  const [ml,meaning]=input('Meaning questions','number','0',{min:'0',max:'100',required:''});
  const [cl,context]=input('Context questions','number','0',{min:'0',max:'100',required:''});
  const [wl,wr]=input('Recently taught (%)','number','100',{min:'0',max:'100',step:'1'});
  const [wpl,wp]=input('Previously taught (%)','number','0',{min:'0',max:'100',step:'1'});
  const [wol,wo]=input('Older vocabulary (%)','number','0',{min:'0',max:'100',step:'1'});
  const builderClassLabel=el('label','Assessment class'),builderClass=el('select',null,{'aria-label':'Assessment class'});for(const c of classes)builderClass.append(el('option',c.className??c.name,{value:c.id}));builderClass.value=classId;builderClassLabel.append(builderClass);builderClass.onchange=()=>{classId=builderClass.value;onClassChange(classId);selectedUnits.clear();fixed.clear();unitSearch.value='';unitPicker.open=false;redrawAges();refreshSource();refreshWeights();invalidate();void discoverUnits();};
  panels[0].append(tl,builderClassLabel);
  const pathwayLabel=el('fieldset',null,{class:'assessment-pathway-controls'});pathwayLabel.append(el('legend','Vocabulary pathways'));const pathway=[];
  for(const [value,label] of [['all','All pathways'],['meaning','Meaning'],['context','Context'],['word_families','Word Families'],['paraphrasing','Paraphrasing'],['precision_use','Precision & Use'],['spelling_recall','Spelling & Recall']]){const l=el('label',null,{class:'assessment-pathway-tile','data-tone':value}),box=el('input',null,{type:'checkbox',value});box.checked=value==='all';l.append(presetIcon(({all:3,meaning:1,context:2,word_families:3,paraphrasing:4,precision_use:5,spelling_recall:0})[value]),el('span',label),box);pathway.push(box);pathwayLabel.append(l);}
  const selectedPathways=()=>pathway[0].checked?'all':pathway.filter(x=>x.checked).map(x=>x.value);
  const unitSearch=el('input',null,{type:'search',placeholder:'Search vocabulary units','aria-label':'Search vocabulary units'});
  const unitPicker=el('details',null,{class:'assessment-unit-picker'}),unitToggle=el('summary','Choose vocabulary units',{'aria-label':'Choose vocabulary units'}),unitCount=el('span','',{class:'assessment-unit-count','aria-hidden':'true'}),unitPopup=el('div',null,{class:'assessment-unit-popup'}),unitGrid=el('div',null,{class:'assessment-units','aria-label':'Available vocabulary units'}),unitEmpty=el('p','No matching units.',{class:'assessment-unit-empty',hidden:''}),unitDone=btn('Done',()=>{unitPicker.open=false;unitToggle.focus();});
  unitToggle.append(unitCount);unitPopup.append(unitSearch,unitGrid,unitEmpty,unitDone);unitPicker.append(unitToggle,unitPopup);unitPicker.addEventListener('toggle',()=>{if(unitPicker.open)unitSearch.focus();});
  const advanced=el('details',null,{class:'assessment-advanced'}),ages=el('div',null,{class:'assessment-age-grid'}),cumulative=el('input',null,{type:'checkbox'}),cumulativeLabel=el('label','Use cumulative weighting');cumulativeLabel.prepend(cumulative);
  const targets=el('fieldset',null,{class:'assessment-targets'}),search=el('input',null,{type:'search',placeholder:'Search loaded words','aria-label':'Search vocabulary targets'}),targetCount=el('p','No fixed targets selected',{role:'status'});
  const chips=el('div',null,{class:'assessment-selection-chips','aria-label':'Selected vocabulary'});
  targets.append(el('legend','Individual vocabulary targets'));
  const invalidate=()=>{wordsKey='';choices=[];targets.replaceChildren(el('legend','Individual vocabulary targets'));updateTargetCount();if(mode==='manual'&&selectedUnits.size)load.click();};
  function updateTargetCount(){targetCount.textContent=fixed.size+' fixed targets selected';chips.replaceChildren();for(const [id,name] of fixed){const chip=btn(name+' ×',()=>{fixed.delete(id);const box=choices.find(b=>b.value===id);if(box)box.checked=false;updateTargetCount();});chip.setAttribute('aria-label','Remove '+name);chips.append(chip);}refreshSummary();}
  function redrawAges(){ages.replaceChildren();for(const [unit,age] of selectedUnits){const l=el('label','Unit '+unit),select=el('select',null,{'aria-label':'Teaching period for Unit '+unit});for(const [value,label] of [['recent','Recently taught'],['previous','Previously taught'],['older','Older vocabulary']])select.append(el('option',label,{value}));select.value=age;select.onchange=()=>{selectedUnits.set(unit,select.value);refreshWeights();};l.append(select);ages.append(l);}}
  unitGrid.append(el('p','Discovering live vocabulary units…'));
  let discoveryVersion=0;
  async function discoverUnits(){
   const version=++discoveryVersion,sourceClass=classId;unitEmpty.hidden=true;unitGrid.replaceChildren(el('p','Discovering live vocabulary units…'));
   const units=Object.values(UNIT_REGISTRY).map(u=>u.unitNumber);let rows=[];
   for(let i=0;i<units.length;i+=5){const batch=await call({action:'targets',classId:sourceClass,units:units.slice(i,i+5),pathway:'all'});if(disposed||epoch!==viewEpoch||version!==discoveryVersion)return;if(!batch){rows=null;break;}rows.push(...batch);}
   if(disposed||epoch!==viewEpoch||version!==discoveryVersion)return;
   unitGrid.replaceChildren();
   if(!rows){unitGrid.append(btn('Retry vocabulary discovery',discoverUnits));return;}
   const live=[...new Set(rows.map(row=>Number(row.unit)))].sort((a,b)=>a-b);
   if(!live.length)unitGrid.append(el('p','No live vocabulary units available.'));
   for(const unit of live){const control=btn('Unit '+unit+' · '+(UNIT_REGISTRY[unit]?.title??'Vocabulary'),()=>{if(selectedUnits.has(unit))selectedUnits.delete(unit);else selectedUnits.set(unit,'recent');updateUnits();});control.dataset.unit=String(unit);control.setAttribute('aria-pressed',String(selectedUnits.has(unit)));unitGrid.append(control);}
   filterUnits();
  }
  function filterUnits(){const buttons=[...unitGrid.querySelectorAll('button[aria-pressed]')];for(const button of buttons)button.hidden=!button.textContent.toLowerCase().includes(unitSearch.value.trim().toLowerCase());unitEmpty.hidden=!buttons.length||buttons.some(button=>!button.hidden);}
  unitSearch.oninput=filterUnits;
  function updateUnits(){for(const button of unitGrid.querySelectorAll('button[aria-pressed]'))button.setAttribute('aria-pressed',String(selectedUnits.has(Number(button.dataset.unit))));redrawAges();refreshSource();refreshWeights();invalidate();}
  void discoverUnits();
  const periods=['recent','previous','older'],periodNames=['Recently taught','Previously taught','Older vocabulary'],weightFields=[wr,wp,wo],weightLabels=[wl,wpl,wol],periodHints=[];const weightInputs=el('div',null,{class:'assessment-weight-inputs'});for(const [i,label] of weightLabels.entries()){label.dataset.tone=periods[i];const hint=el('small','',{class:'assessment-weight-hint',id:'assessment-weight-'+periods[i]+'-hint'});weightFields[i].setAttribute('aria-label',periodNames[i]+' (%)');weightFields[i].setAttribute('aria-describedby',hint.id);label.append(hint);periodHints.push(hint);weightInputs.append(label);}const weightOptions=el('section',null,{class:'assessment-config-card assessment-weight-card'}),weightBody=el('div',null,{class:'assessment-weight-body'}),weightBar=el('div',null,{class:'assessment-weight-bar','aria-hidden':'true'}),weightSegments=['recent','previous','older'].map(t=>el('span',null,{'data-tone':t}));weightBar.append(...weightSegments);cumulativeLabel.classList.add('assessment-toggle-row');weightBody.append(el('p','Choose when each unit was taught, then set the percentage of questions from each period.'),ages,weightInputs,weightBar);weightOptions.append(cumulativeLabel,weightBody);advanced.append(el('summary','Advanced options'));
  for(const box of pathway)box.onchange=()=>{if(box===pathway[0]&&box.checked)for(const x of pathway.slice(1))x.checked=false;else if(box!==pathway[0]&&box.checked)pathway[0].checked=false;if(!pathway.some(x=>x.checked))pathway[0].checked=true;invalidate();};
  const load=btn('Load words from selected units',async()=>{if(!selectedUnits.size){status.textContent='Select at least one vocabulary unit.';return;}const units=[...selectedUnits.keys()],sourceClass=classId,key=JSON.stringify([units,selectedPathways()]);load.disabled=true;const rows=await call({action:'targets',classId:sourceClass,units,pathway:selectedPathways()});load.disabled=false;if(!rows||disposed||epoch!==viewEpoch||sourceClass!==classId||key!==JSON.stringify([[...selectedUnits.keys()],selectedPathways()]))return;const prior=new Set(fixed.keys());wordsKey=key;choices=[];targets.replaceChildren(el('legend','Individual vocabulary targets'));
   for(const word of rows){const label=el('label',null,{class:'assessment-target-row'}),box=el('input',null,{type:'checkbox','aria-label':word.term+' · Unit '+word.unit});label.append(el('strong',word.term),el('span','Unit '+word.unit+' '+(UNIT_REGISTRY[word.unit]?.title??''),{class:'assessment-target-unit'}));box.dataset.term=word.term;box.value=word.id;box.checked=prior.has(word.id);box.onchange=()=>{if(box.checked)fixed.set(box.value,word.term);else fixed.delete(box.value);updateTargetCount();};label.prepend(box);targets.append(label);choices.push(box);}filterWords();updateTargetCount();});
  function filterWords(){for(const box of choices)box.parentElement.hidden=!box.parentElement.textContent.toLowerCase().includes(search.value.toLowerCase());}search.oninput=filterWords;
  const targetTools=el('div',null,{class:'assessment-toolbar'});targetTools.append(load,btn('Select all',()=>{for(const box of choices)if(!box.parentElement.hidden){box.checked=true;fixed.set(box.value,box.dataset.term);}updateTargetCount();}),btn('Deselect all',()=>{for(const box of choices)box.checked=false;fixed.clear();updateTargetCount();}));
  const vocabularyLayout=el('div',null,{class:'assessment-vocabulary-layout'}),unitPane=el('section',null,{class:'assessment-vocabulary-stack'}),wordPane=el('section',null,{class:'assessment-vocabulary-pane','aria-label':'Vocabulary words'});
  const contentSummary=el('div',null,{class:'assessment-unit-chips','aria-label':'Selected vocabulary units',hidden:''});function refreshSource(){unitCount.textContent=selectedUnits.size?selectedUnits.size+' selected':'';contentSummary.hidden=!selectedUnits.size;contentSummary.replaceChildren();for(const unit of selectedUnits.keys()){const chip=btn('Unit '+unit+' · '+(UNIT_REGISTRY[unit]?.title??'Vocabulary')+' ×',()=>{selectedUnits.delete(unit);updateUnits();unitToggle.focus();});chip.setAttribute('aria-label','Remove vocabulary unit '+unit);contentSummary.append(chip);}}
  const modeControls=el('div',null,{class:'assessment-mode-controls'}),auto=btn('Automatic sampling',()=>setMode('automatic')),manual=btn('Manual selection',()=>setMode('manual'));
  modeControls.append(auto,manual);
  function setMode(value){mode=value;displayedWeightError=false;validation.textContent='';weightOptions.hidden=value==='manual';auto.setAttribute('aria-pressed',String(value==='automatic'));manual.setAttribute('aria-pressed',String(value==='manual'));wordPane.hidden=value==='automatic';if(value==='manual'&&selectedUnits.size)load.click();refreshCount();}
  const weightStatus=el('p','',{role:'status',class:'assessment-weight-status'});let displayedWeightError=false,previousPeriods=[];
  function periodCounts(){return periods.map(period=>[...selectedUnits.values()].filter(age=>age===period).length);}
  function weightError(){const counts=periodCounts(),weights=weightFields.map(x=>Number(x.value));if(!counts.some(Boolean))return 'Select vocabulary units before setting percentages.';
   if(weightFields.some((field,i)=>counts[i]&&(!field.value.trim()||!Number.isInteger(weights[i])||weights[i]<0||weights[i]>100)))return 'Enter a whole percentage from 0 to 100 for each available period.';
   const missing=periodNames.filter((_,i)=>!counts[i]&&weights[i]>0);if(missing.length)return 'Assign a unit to '+missing.join(' and ')+' or set its percentage to 0%.';
   const sum=weights.reduce((a,b)=>a+b,0);if(sum!==100)return 'Percentages total '+sum+'%. '+(sum<100?'Add ':'Remove ')+Math.abs(100-sum)+' percentage point'+(Math.abs(100-sum)===1?'':'s')+' to reach 100%.';return '';}
  function refreshWeights(){const counts=periodCounts(),available=counts.map(Boolean),first=available.indexOf(true),newAssignment=available.some((v,i)=>v!==previousPeriods[i]);let moved=0;
   if(newAssignment){for(const [i,field] of weightFields.entries()){if(!available[i]){const n=Number(field.value);if(Number.isFinite(n)&&n>0)moved+=n;field.value='0';}}
    if(first>=0){if(!previousPeriods.some(Boolean)){weightFields[first].value='100';moved=0;}else if(moved>0){const existing=Number(weightFields[first].value)||0;weightFields[first].value=String(existing+moved);}}
    previousPeriods=available;
   }
   for(const [i,field] of weightFields.entries()){field.disabled=!available[i];weightLabels[i].dataset.unavailable=String(!available[i]);periodHints[i].textContent=counts[i]?counts[i]+' unit'+(counts[i]===1?'':'s')+' assigned':'No units assigned';}
   weightBody.hidden=!cumulative.checked;const weights=weightFields.map(x=>Number(x.value)||0),sum=weights.reduce((a,b)=>a+b,0),error=weightError();weightStatus.textContent=error||('Total: 100%'+(moved>0&&first>=0?' · Reallocated to '+periodNames[first]+'.':''));weightStatus.dataset.invalid=String(Boolean(error));for(const [i,segment] of weightSegments.entries())segment.style.flexBasis=(Math.max(0,Math.min(100,weights[i]))/Math.max(100,sum)*100)+'%';
   if(displayedWeightError){const activeError=mode==='automatic'&&cumulative.checked?error:'';validation.textContent=activeError;displayedWeightError=Boolean(activeError);}
  }
  for(const x of [wr,wp,wo,cumulative])x.addEventListener('input',refreshWeights);weightBody.append(weightStatus);
  unitPane.append(el('h3','Vocabulary units'),unitPicker,contentSummary);
  wordPane.append(el('h3','Select individual targets'),el('p','Choose exactly one distinct target for each requested question. Selections are retained when switching modes. Cumulative weighting applies only to automatic sampling.'),search,targetTools,targetCount,chips,targets);
  vocabularyLayout.append(unitPane);panels[1].append(vocabularyLayout);wordPane.hidden=true;auto.setAttribute('aria-pressed','true');manual.setAttribute('aria-pressed','false');updateTargetCount();refreshWeights();
  const total=()=>[spelling,meaning,context].reduce((n,x)=>n+Number(x.value),0),questionSummary=el('p',null,{class:'assessment-total'});
  function refreshCount(){questionSummary.textContent=total()+' question'+(total()===1?'':'s')+' · '+duration.value+' minutes';if(mode==='manual')questionSummary.textContent+=' · '+fixed.size+' selected targets';questionSummary.dataset.invalid=String(mode==='manual'&&fixed.size!==total());}for(const x of [spelling,meaning,context,duration])x.addEventListener('input',refreshCount);
  const typeLabel=el('fieldset',null,{class:'assessment-type-control'}),typeOptions=el('div',null,{class:'assessment-type-options'}),type={value:'Spelling'};typeLabel.append(el('legend','Test type'),typeOptions);for(const [index,value] of ['Spelling','Meaning','Context','Mixed'].entries()){const option=btn(value,()=>{type.value=value;syncTypes();applyType();});option.dataset.tone=value.toLowerCase();option.append(presetIcon(index));option.prepend(option.lastChild);typeOptions.append(option);}function syncTypes(){for(const option of typeOptions.children)option.setAttribute('aria-pressed',String(option.dataset.tone===type.value.toLowerCase()));}
  const [countLabel,count]=input('Question count','number','10',{min:'1',max:'100',required:''});
  const distribution=el('details',null,{class:'assessment-custom-distribution assessment-config-card'}),distributionFields=el('div',null,{class:'assessment-distribution-fields'});for(const [i,label] of [sl,ml,cl].entries()){label.dataset.tone=['spelling','meaning','context'][i];distributionFields.append(label);}distribution.append(el('summary','Custom question distribution'),distributionFields);
  function applyType(){const n=Number(count.value),mixed=type.value==='Mixed';spelling.value=mixed?Math.ceil(n/2):type.value==='Spelling'?n:0;meaning.value=mixed?Math.ceil(Math.floor(n/2)/2):type.value==='Meaning'?n:0;context.value=mixed?Math.floor(Math.floor(n/2)/2):type.value==='Context'?n:0;refreshCount();}
  count.oninput=applyType;
  for(const x of [spelling,meaning,context])x.addEventListener('input',()=>{count.value=total();type.value=spelling.value==total()?'Spelling':meaning.value==total()?'Meaning':context.value==total()?'Context':'Mixed';syncTypes();});
  panels[2].append(typeLabel,countLabel,dl);
  const settingsGrid=el('div',null,{class:'assessment-settings-grid'}),sampling=el('section',null,{class:'assessment-config-card assessment-sampling-card'}),configuration=el('div',null,{class:'assessment-config-stack'}),scheduleCard=el('section',null,{class:'assessment-config-card assessment-schedule-card'});sampling.append(el('h3','Vocabulary sampling'),modeControls,pathwayLabel);scheduleCard.append(schedLabel);configuration.append(weightOptions,distribution,scheduleCard);settingsGrid.append(sampling,configuration,wordPane);advanced.append(settingsGrid);
  const validation=el('p','',{role:'alert',class:'assessment-validation'}),submit=el('button','Review test',{type:'submit',class:'assessment-primary'});
  function validate(){displayedWeightError=false;validation.textContent='';const fail=message=>{validation.textContent=message;return false;};if(!title.value.trim()||!title.reportValidity())return fail('Enter a test name.');if(!duration.reportValidity()||!count.reportValidity())return fail('Choose a valid question count and time limit.');
   if(!selectedUnits.size){unitPicker.open=true;return fail('Select at least one vocabulary unit.');}
   if(mode==='automatic'&&cumulative.checked){const error=weightError();if(error){advanced.open=true;displayedWeightError=true;return fail(error);}}
   if(![spelling,meaning,context].every(x=>x.validity.valid&&Number.isInteger(Number(x.value)))||total()<1||total()>100)return fail('Choose between 1 and 100 questions.');
   if(mode==='manual'&&(!wordsKey||[...fixed.keys()].some(id=>!choices.some(b=>b.value===id))))return fail('Some selected vocabulary is outside the current units or pathways, or is still loading.');
   if(mode==='manual'&&fixed.size!==total())return fail('You have selected '+fixed.size+' vocabulary targets but requested '+total()+' questions.');return true;}
  const nav=el('div',null,{class:'assessment-toolbar assessment-wizard-footer'});nav.append(questionSummary,btn('Cancel',()=>list()),submit);f.classList.add('assessment-simple-builder','assessment-compact-builder');const composerHead=el('div',null,{class:'assessment-composer-head'});composerHead.append(presetIcon(3),heading);f.append(composerHead,panels[0],panels[1],panels[2],advanced,validation,nav);f.noValidate=true;body.append(f);
  if(preset){const [name,sp,me,co,mins]=preset;title.value=name;spelling.value=sp;meaning.value=me;context.value=co;duration.value=mins;count.value=sp+me+co;type.value=sp===Number(count.value)?'Spelling':me===Number(count.value)?'Meaning':co===Number(count.value)?'Context':'Mixed';if(name==='Cumulative vocabulary review'){advanced.open=true;cumulative.checked=true;}}
  refreshSummary=refreshCount;syncTypes();refreshWeights();refreshCount();
  f.onsubmit=async e=>{e.preventDefault();if(!validate())return;
   const selection=Object.fromEntries([...selectedUnits].map(([unit,age])=>[unit,mode==='automatic'&&cumulative.checked?age:'recent'])),selected=mode==='manual'?[...fixed.keys()]:[];
   submit.disabled=true;const result=await call({action:'create',classId,title:title.value,durationSeconds:Number(duration.value)*60,scheduledAt:schedule.value?new Date(schedule.value).toISOString():null,selection,pathway:selectedPathways(),benchmark:selected.length?selected:null,counts:{spelling:Number(spelling.value),meaning:Number(meaning.value),context:Number(context.value)},weights:mode==='automatic'&&cumulative.checked?{recent:Number(wr.value),previous:Number(wp.value),older:Number(wo.value)}:{recent:100,previous:0,older:0}});
   if(disposed||epoch!==viewEpoch)return;if(typeof result==='string')await report(result);else{submit.disabled=false;validation.textContent='Unable to generate a valid assessment from this configuration. Review the selected vocabulary and question types, or retry.';}
  };
 }
 async function confirmAction(title,description){const dialog=el('dialog',null,{class:'assessment-confirm','aria-label':title});dialog.append(el('h3',title),el('p',description));const actions=el('div',null,{class:'assessment-toolbar'});dialog.append(actions);shell.append(dialog);return new Promise(resolve=>{const finish=value=>{dialog.close();dialog.remove();resolve(value);};actions.append(btn('Cancel',()=>finish(false)),btn(title,()=>finish(true),true));dialog.addEventListener('cancel',e=>{e.preventDefault();finish(false);});dialog.showModal();});}
 async function deleteDraft(id){if(await confirmAction('Delete draft','Permanently remove this unstarted draft? This cannot be undone.')&&await call({action:'delete-draft',sessionId:id}))await list();}
 async function cancelReady(id){if(await confirmAction('Cancel assessment','Cancel this assessment before it starts. Its audit record is retained.')&&await call({action:'cancel-ready',sessionId:id}))await list('archived');}
 async function scheduleRecord(row){const dialog=el('dialog',null,{class:'assessment-confirm','aria-label':'Manage scheduling'}),[label,date]=input('Scheduled availability','datetime-local',row.scheduledAt?new Date(new Date(row.scheduledAt).getTime()-new Date(row.scheduledAt).getTimezoneOffset()*60000).toISOString().slice(0,16):'');const actions=el('div',null,{class:'assessment-toolbar'});dialog.append(el('h3','Manage scheduling'),label,el('p','Leave blank for teacher-controlled availability.'),actions);shell.append(dialog);const close=()=>{dialog.close();dialog.remove();};actions.append(btn('Cancel',close),btn('Save schedule',async()=>{if(await call({action:'schedule',sessionId:row.id,scheduledAt:date.value?new Date(date.value).toISOString():null})){close();await list();}},true));dialog.addEventListener('cancel',()=>dialog.remove());dialog.showModal();}
 async function transitionRecord(id,transition,label){if(!await confirmAction(label,({ready:'Finish reviewing this test? You can start it when your class is ready.',live:'Make this test available to the selected class now?',closed:'Close this test and finish participation?',released:'Release the marked results to students?',archive:'Move this assessment to the archive? Historical results remain protected.'})[transition]??'Confirm this change.'))return;const updated=await call({action:'manage',sessionId:id,transition});if(updated)await report(id);}
 async function saveTemplate(id,title){const r=await call({action:'teacher-report',sessionId:id});if(!r)return;const copied=await call({action:'copy',sessionId:id});if(typeof copied!=='string')return;if(await call({action:'edit',sessionId:copied,title:templatePrefix+title.slice(0,200-templatePrefix.length),durationSeconds:r.durationSeconds,scheduledAt:null}))await templates();}
 async function exportResults(id){const r=await call({action:'teacher-report',sessionId:id});if(!r||!['closed','released'].includes(r.state))return;const encode=v=>{let s=String(v??'');if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};const rows=[...(sandbox?[['SYNTHETIC EVIDENCE — not school data']]:[]),['Student','Status','Score','Total','Advisory integrity events'],...r.roster.map(x=>[x.displayName,x.status,x.score,x.total,x.integrityEvents])];const url=URL.createObjectURL(new Blob([rows.map(x=>x.map(encode).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=el('a',null,{href:url,download:'supervised-assessment-class-results.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 async function reuse(id,title){
  const copied=await call({action:'copy',sessionId:id});if(typeof copied!=='string'||disposed)return;
  if(title.startsWith(templatePrefix)){const result=await call({action:'teacher-report',sessionId:copied});if(!result)return;const edited=await call({action:'edit',sessionId:copied,title:title.slice(templatePrefix.length).slice(0,190)+' — copy',durationSeconds:result.durationSeconds,scheduledAt:null});if(!edited)return;}
  await report(copied);
 }
 async function report(id,preview=false){
  clearInterval(timer);active=id;++viewEpoch;
  const r=await call({action:'teacher-report',sessionId:id});
  if(disposed||active!==id||!r)return;if(preview){body.replaceChildren(btn('All assessments',list),el('h2',r.title+' · Student preview'),el('p','Read-only preview. No attempt or result is recorded.'));for(const i of r.items){const card=el('article',null,{class:'assessment-question'});card.append(el('strong','Question '+i.ordinal),el('p',i.prompt),el('input',null,{type:'text',disabled:'','aria-label':'Preview answer'}));body.append(card);}return;}
  const page=el('section',null,{class:'assessment-report-page','data-view':r.state}),back=btn('All assessments',list);back.classList.add('assessment-back-link');body.replaceChildren(page);page.append(back);
  const top=el('div',null,{class:'assessment-report-top'}),heading=el('div',null,{class:'assessment-report-title'}),stateLabel=r.title.startsWith(templatePrefix)?'Saved template':r.archivedAt?(r.state==='ready'?'Cancelled':'Archived'):({draft:'Draft',ready:'Ready',live:'Live',closed:'Closed',released:'Results released'})[r.state]??r.state;
  const titleRow=el('div',null,{class:'assessment-report-title-row'});titleRow.append(el('h2',r.title.startsWith(templatePrefix)?r.title.slice(templatePrefix.length):r.title),el('span',stateLabel,{class:'assessment-state assessment-report-state','data-state':r.archivedAt?'archived':r.state}));heading.append(titleRow);
  const className=classes.find(c=>c.id===(r.classId??classId));
  const facts=[r.items.length+' question'+(r.items.length===1?'':'s'),r.durationSeconds/60+' min',r.scheduledAt?new Date(r.scheduledAt).toLocaleString('en-GB'):'Teacher controlled'];
  if(className)facts.unshift(className.className??className.name);
  heading.append(el('p',facts.join(' · '),{class:'assessment-report-facts'}));top.append(heading);
  const transition={draft:['ready','Confirm test'],ready:['live','Start assessment'],live:['closed','Close assessment'],closed:['released','Release results'],released:['archive','Archive assessment']}[r.state];
  const reportActions=el('div',null,{class:'assessment-report-actions'}),secondaryActions=el('div',null,{class:'assessment-report-secondary'});reportActions.append(secondaryActions);
  if(r.state!=='live')secondaryActions.append(btn('Reuse as new draft',()=>reuse(id,r.title)));
  if(!r.archivedAt&&['draft','closed','released'].includes(r.state)&&!r.title.startsWith(templatePrefix))secondaryActions.append(btn('Save as template',async()=>{const copied=await call({action:'copy',sessionId:id});if(typeof copied!=='string')return;const updated=await call({action:'edit',sessionId:copied,title:templatePrefix+r.title.slice(0,200-templatePrefix.length),durationSeconds:r.durationSeconds,scheduledAt:null});if(updated)await templates();}));
  if(transition&&!r.archivedAt&&!r.title.startsWith(templatePrefix))reportActions.append(btn(transition[1],async()=>{await transitionRecord(id,transition[0],transition[1]);},true));
  top.append(reportActions);page.append(top);
  if(r.state==='draft'){
   const settings=el('details',null,{class:'assessment-report-settings'});settings.append(el('summary','Test settings'));page.append(settings);
   const edit=el('form',null,{class:'assessment-builder assessment-draft-settings'});const [tl,t]=input('Edit title','text',r.title.startsWith(templatePrefix)?r.title.slice(templatePrefix.length):r.title,{required:'',maxlength:'200'});const [dl,d]=input('Duration (minutes)','number',r.durationSeconds/60,{min:'1',max:'60',required:''});const [sc,sch]=input('Scheduled availability','datetime-local',r.scheduledAt?new Date(new Date(r.scheduledAt).getTime()-new Date(r.scheduledAt).getTimezoneOffset()*60000).toISOString().slice(0,16):'');
   edit.append(tl,dl,sc,el('button','Save draft changes',{type:'submit'}));
   edit.onsubmit=async e=>{e.preventDefault();if(await call({action:'edit',sessionId:id,title:r.title.startsWith(templatePrefix)?templatePrefix+t.value.slice(0,200-templatePrefix.length):t.value,durationSeconds:Number(d.value)*60,scheduledAt:sch.value?new Date(sch.value).toISOString():null}))await report(id);};settings.append(edit);
   if(!r.makeupOf){const phase=el('select');for(const p of ['baseline','followup','immediate','delayed'])phase.append(el('option',p,{value:p}));phase.value=r.phase??'baseline';phase.setAttribute('aria-label','Evidence phase');const phaseRow=el('div',null,{class:'assessment-evidence-controls'}),phaseCopy=el('div');phaseCopy.append(el('strong','Evidence phase'),el('small','Stage of learning being measured'));phaseRow.append(phaseCopy,phase,btn('Set evidence phase',async()=>{if(await call({action:'phase',sessionId:id,phase:phase.value}))status.textContent='Evidence phase saved.';}));settings.append(phaseRow);}
  }
  const moderationLayout=el('div',null,{class:'assessment-moderation-layout'}),questionPane=el('section',null,{class:'assessment-moderation-panel'}),modHeading=el('div',null,{class:'assessment-moderation-heading'});modHeading.append(el('h3',r.state==='draft'?'Review questions':'Answer key'),el('span','Teacher-only answers',{class:'assessment-review-note'}));questionPane.append(modHeading);
  const moderation=el('section',null,{class:'assessment-moderation','aria-label':'Private teacher question moderation'});
  const columns=el('div',null,{class:'assessment-review-columns','aria-hidden':'true'});for(const label of ['Type','Question','Accepted answer',r.state==='draft'?'Edit':''])columns.append(el('span',label));questionPane.append(columns,moderation);moderationLayout.append(questionPane);
  for(const i of r.items){const item=el('article',null,{class:'assessment-question assessment-moderation-item','data-tone':i.type}),overview=el('div',null,{class:'assessment-moderation-overview'}),fields=el('div',null,{class:'assessment-moderation-fields'}),type=el('div',null,{class:'assessment-review-type'}),promptBlock=el('div',null,{class:'assessment-review-prompt'});type.append(el('span',String(i.ordinal),{class:'assessment-review-number'}),el('span',i.type,{class:'assessment-moderation-kicker'}));promptBlock.append(el('strong',i.teacherWord??i.prompt));if(i.teacherWord&&i.teacherWord!==i.prompt)promptBlock.append(el('small',i.prompt));if(i.teacherExample)promptBlock.append(el('small',i.teacherExample));overview.append(type,promptBlock,el('span',i.accepted.join(' / '),{class:'assessment-accepted-answer','aria-label':'Accepted: '+i.accepted.join(' / ')}));item.append(overview);
   if(r.state==='draft'){
    const editPanel=el('details',null,{class:'assessment-item-edit'});editPanel.append(el('summary','Edit',{'aria-label':'Edit question '+i.ordinal}));
    const [pl,prompt]=input('Public prompt','text',i.prompt,{maxlength:'1000'});if(i.type==='spelling')prompt.disabled=true;
    const [al,accepted]=input('Permitted answers (separate using |)','text',i.accepted.join(' | '),{required:''});
    const [xl,example]=input('Private dictation example','text',i.teacherExample??'',{maxlength:'1000'});
    fields.append(pl,al);if(i.type==='spelling')fields.append(xl);editPanel.append(fields);item.append(editPanel);
    fields.append(btn('Save item',async()=>{if(await call({action:'edit-item',sessionId:id,itemId:i.id,prompt:prompt.value,accepted:accepted.value.split('|').map(a=>a.trim()).filter(Boolean),example:i.type==='spelling'?example.value:null}))await report(id);},true));
   }
   moderation.append(item);}
  if(r.state==='draft'){page.append(moderationLayout);return;}
  const rosterPanel=el('section',null,{class:'assessment-participation-panel'}),rosterHeader=el('div',null,{class:'assessment-participation-header'});rosterHeader.append(el('h3','Participation'),el('span',r.roster.length+' eligible',{class:'assessment-review-note'}));
  if(['closed','released'].includes(r.state))rosterHeader.append(btn('Export class results CSV',()=>exportResults(id)));
  rosterPanel.append(rosterHeader);
  if(r.deadlineAt&&r.state==='live')rosterPanel.append(el('p','Deadline: '+new Date(r.deadlineAt).toLocaleString('en-GB')+' · '+Math.max(0,Math.ceil((new Date(r.deadlineAt)-Date.now())/1000))+' seconds remaining at last refresh',{class:'assessment-deadline'}));
  const counts={submitted:0,participating:0,incomplete:0,not_started:0,waiting:0};
  for(const row of r.roster)counts[row.status]=(counts[row.status]??0)+1;
  const participation=el('div',null,{class:'assessment-participation-bar','aria-label':'Participation totals'});
  for(const [key,label,always] of [['submitted','Submitted',true],['participating','In progress',true],['not_started','Not started',true],['waiting','Waiting',false],['incomplete','Incomplete',false]]){if(!always&&!counts[key])continue;const metric=el('div',null,{class:'assessment-participation-count','data-state':key});metric.append(el('strong',String(counts[key])),el('span',label));participation.append(metric);}rosterPanel.append(participation);
  const rosterList=el('div',null,{class:'assessment-roster-list'});rosterPanel.append(rosterList);page.append(rosterPanel);
  for(const row of r.roster){
   const item=el('article',null,{class:'assessment-question assessment-roster-row','data-state':row.status}),activity=el('div',null,{class:'assessment-roster-activity'});item.append(el('strong',row.displayName??'Student'),el('span',row.status.replaceAll('_',' '),{class:'assessment-state','data-state':row.status}),activity);
   if(row.score!=null)activity.append(el('strong',row.score+' / '+row.total));
   activity.append(el('span',row.lastSavedAt?'Last saved: '+new Date(row.lastSavedAt).toLocaleTimeString('en-GB'):'No response saved'));
   if(row.lastSeenAt)activity.append(el('span','Last connection: '+new Date(row.lastSeenAt).toLocaleTimeString('en-GB')));
   if(row.integrityEvents)activity.append(el('span',row.integrityEvents+' advisory events — not proof of cheating'));
   if(['closed','released'].includes(r.state)&&!r.archivedAt&&!r.makeupOf&&row.status!=='submitted')item.append(btn('Authorise make-up',async()=>{const copy=await call({action:'copy',sessionId:id,studentId:row.studentId});if(typeof copy==='string')await report(copy);}));
   rosterList.append(item);
  }
  if(r.state!=='draft'){const privateDetails=el('details',null,{class:'assessment-methods'});privateDetails.append(el('summary','Private teacher question list and answer key'),moderationLayout);page.append(privateDetails);}
  if(r.state==='live')timer=setInterval(()=>{if(active===id&&!shell.querySelector('dialog[open]'))void report(id);},15000);
 }
 void list();
 return ()=>{disposed=true;clearInterval(timer);doc.removeEventListener('click',dismissMenus);doc.removeEventListener('keydown',escapeMenus);root.replaceChildren();};
}

 // Illustrative-only sandbox dashboard; never writes or substitutes for actual sandbox evidence.
 function exampleImpact(){
  const cohort=['Example learner A','Example learner B','Example learner C','Example learner D'];
  const scores=[[3,5,7,5],[6,5,9,4],[5,5,8,4]],phases=['baseline','followup','delayed'],names=['Example baseline','Example follow-up','Example delayed retention'];
  const labels=names.map((title,i)=>({id:'example-'+i,title}));const types=['spelling','meaning','context'];
  const forms=scores.map((row,i)=>{const breakdown=Object.fromEntries(types.map((type,j)=>{const slots=j===0?4:3,offset=j===0?0:j===1?4:7,correct=row.reduce((sum,v)=>sum+Math.max(0,Math.min(slots,v-offset)),0);return [type,{correct,total:slots*row.length,accuracy:100*correct/(slots*row.length)}];}));return {id:labels[i].id,phase:phases[i],eligible:4,completed:4,incomplete:0,notStarted:0,average:row.reduce((a,b)=>a+b,0)*2.5,breakdown};});
  const comparisons=forms.slice(1).map((f,i)=>{const changes=scores[i+1].map((v,j)=>v-scores[0][j]);return {baselineId:forms[0].id,followupId:f.id,phase:f.phase,paired:4,missing:0,baselineAverage:forms[0].average,followupAverage:f.average,changePercentagePoints:f.average-forms[0].average,coverage:{baselineEligible:4,followupEligible:4,baselineCompleted:4,followupCompleted:4,followupOnlyEligible:0,excluded:{notEligibleAtFollowup:0,baselineIncomplete:0,baselineNotStarted:0,followupIncomplete:0,followupNotStarted:0}},distribution:{improved:changes.filter(v=>v>0).length,unchanged:changes.filter(v=>v===0).length,declined:changes.filter(v=>v<0).length},matchedMarks:{maximum:10,baseline:forms[0].average/10,followup:f.average/10}};});
  const studentSeries=cohort.map((name,i)=>({id:'example-learner-'+i,name,results:forms.map((f,j)=>({formId:f.id,status:'submitted',score:scores[j][i],total:10}))}));
  return {labels,forms,comparisons,studentSeries,retentionByUnit:[{key:'4',correct:scores[2].reduce((n,v)=>n+v,0),total:40,accuracy:forms[2].average}],retentionByObservedGap:[],limitations:['Fictional illustrative data for administrator visual acceptance only. No genuine assessment evidence or student records.']};
 }

