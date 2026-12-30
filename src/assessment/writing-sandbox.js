import {summarizeSandboxWritingImpact} from './impact-evidence.js';
const genres={email_writing:'Informal Email',review_writing:'Review',essay_writing:'Essay'};
const phases=['baseline','followup'];
function helpers(root){
 const doc=root.ownerDocument;
 const el=(tag,text='',attrs={})=>{const n=doc.createElement(tag);if(text)n.textContent=text;for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n;};
 const btn=(text,fn)=>{const n=el('button',text,{type:'button',class:'assessment-primary'});n.onclick=fn;return n;};
 const field=(label,tag='input',attrs={})=>{const l=el('label',label),control=el(tag,'',attrs);l.append(control);return [l,control];};
 return {el,btn,field};
}
export function mountSandboxWritingTeacher(root,{invoke,classId,isCurrent=()=>true}){
 const {el,btn,field}=helpers(root);
 const shell=el('section','',{class:'writing-cycle-ux'}),status=el('p','',{role:'status'}),body=el('div');
 shell.append(status,body);root.append(shell);
 let disposed=false,epoch=0;
 const active=()=>!disposed&&isCurrent()&&shell.isConnected;
 const rpc=(operation,other={})=>invoke({action:'writing-sandbox',operation,classId,...other});
 async function action(fn){if(!active())return;status.textContent='Working…';try{await fn();if(active())status.textContent='';}catch{if(active())status.textContent='Writing assessment unavailable. Check the state and try again.';}}
 async function draw(){
  const token=++epoch,rows=await rpc('list');if(!active()||token!==epoch)return;
  body.replaceChildren();
  const form=el('form','',{class:'assessment-impact-panel cycle-create',hidden:''});const intro=el('div','',{class:'cycle-wide'});intro.append(el('h3','New writing cycle'),el('p','Register two distinct equivalent fictional prompts before either opens. Teacher-confirmed marks only.'));form.append(intro);
  const [titleLabel,title]=field('Assessment cycle name','input',{required:'',maxlength:'200'}),[appLabel,app]=field('Writing type','select');
  for(const [key,label]of Object.entries(genres))app.append(el('option',label,{value:key}));
  const [bl,baseline]=field('Baseline task (fictional)','textarea',{required:'',minlength:'10',maxlength:'12000',rows:'3'}),[fl,followup]=field('Follow-up task (different, equivalent)','textarea',{required:'',minlength:'10',maxlength:'12000',rows:'3'}),[dl,duration]=field('Time limit (minutes)','input',{type:'number',required:'',min:'1',max:'60',step:'1'});duration.value='20';
  const [nl,note]=field('Prospective moderation note (difficulty, conditions, rubric)','textarea',{required:'',minlength:'10',maxlength:'1000',rows:'2'});
  const [ml,moderated]=field('I confirm these fictional forms have comparable difficulty, the same time limit and supervision conditions.','input',{type:'checkbox',required:''});
  const create=el('button','Register writing cycle',{type:'submit',class:'assessment-primary'});const open=btn('New writing cycle',()=>{form.hidden=false;title.focus();}),cancel=btn('Cancel',()=>{form.hidden=true;open.focus();});cancel.className='assessment-secondary';dl.classList.add('cycle-duration');ml.classList.add('cycle-wide','cycle-confirm');const actions=el('div','',{class:'cycle-wide cycle-actions'});actions.append(cancel,create);form.append(titleLabel,appLabel,bl,fl,dl,nl,ml,actions);
  form.onsubmit=e=>{e.preventDefault();if(!moderated.checked)return;create.disabled=true;void action(async()=>{try{await rpc('create',{payload:{title:title.value,app:app.value,baseline:baseline.value,followup:followup.value,duration:Number(duration.value)*60,note:note.value,moderated:true}});await draw();}finally{create.disabled=false;}});};
  const tools=el('div','',{class:'impact-toolbar'});tools.append(el('h3','Writing cycles'),open);
  const results=el('section','',{class:'cycle-results'});body.append(tools,form,results);
  if(!rows.length)results.append(el('div','No writing cycles registered.',{class:'assessment-empty'}));
  for(const c of rows){
   const card=el('article','',{class:'cycle-row'});const top=el('div','',{class:'impact-toolbar'});top.append(el('h4',c.title),el('span',genres[c.app_key]+' · '+c.duration_seconds/60+' min',{class:'cycle-chip'}));card.append(top);
   for(const phase of phases){
    const group=el('div','',{class:'writing-stage-row'}),opened=c[phase+'_opened'],closed=c[phase+'_closed'],released=c[phase+'_released'];
    group.append(el('strong',phase==='baseline'?'Baseline':'Follow-up'),el('span',released?'Released':closed?'Closed':opened?'Open':'Ready',{class:'cycle-chip','data-state':released?'released':closed?'closed':opened?'open':'ready'}));if(typeof opened==='string'&&Number.isFinite(Date.parse(opened)))group.append(el('small',new Date(opened).toLocaleDateString('en-GB',{timeZone:'Asia/Shanghai'})));
    if(!opened&&(phase==='baseline'||c.baseline_released))group.append(btn('Open '+phase,()=>void action(async()=>{await rpc('open',{cycleId:c.id,phase});await draw();})));
    if(opened&&!closed)group.append(btn('Close '+phase,()=>void action(async()=>{await rpc('close',{cycleId:c.id,phase});await draw();})));
    if(closed)group.append(btn('Review '+phase,()=>void action(()=>review(card,c,phase,released))));
    if(closed&&!released)group.append(btn('Release '+phase,()=>void action(async()=>{await rpc('release',{cycleId:c.id,phase});await draw();})));
    card.append(group);
   }
   const reportButton=btn('Writing attainment',()=>void action(()=>report(card,c)));reportButton.className='assessment-secondary';card.append(reportButton);results.append(card);
  }
 }
 async function review(card,c,phase,released){
  const rows=await rpc('review',{cycleId:c.id,phase});if(!active()||!card.isConnected)return;
  card.querySelector('[data-writing-detail]')?.remove();const section=el('section','',{class:'assessment-impact-panel','data-writing-detail':''});section.append(el('h4','Teacher marking · '+phase));
  for(const r of rows){
   const item=el('div','',{class:'assessment-question'});item.append(el('strong',r.name),el('p',r.submitted?'First response received':r.started?'Incomplete':'Not started'));
   if(r.submitted){const response=el('pre',r.response);response.style.whiteSpace='pre-wrap';item.append(response);
    if(r.marked)item.append(el('p','Content '+r.content+'/6 · Language '+r.language+'/9 · '+(r.supervised?'Supervision confirmed':'Supervision not verified')));
    else if(!released){const form=el('form'),[cl,content]=field('Content /6','input',{type:'number',min:'0',max:'6',step:'1',required:''}),[ll,language]=field('Language /9','input',{type:'number',min:'0',max:'9',step:'1',required:''}),[sl,supervised]=field('I confirm independent supervised conditions for this synthetic attempt.','input',{type:'checkbox'});const mark=el('button','Confirm marks',{type:'submit',class:'assessment-primary'});form.append(cl,ll,sl,mark);
     form.onsubmit=e=>{e.preventDefault();mark.disabled=true;void action(async()=>{try{await rpc('mark',{cycleId:c.id,phase,learnerId:r.learnerId,payload:{content:Number(content.value),language:Number(language.value),supervised:supervised.checked}});await review(card,c,phase,false);}finally{mark.disabled=false;}});};item.append(form);}
   }section.append(item);
  }card.append(section);
 }
 async function report(card,c){
  const data=summarizeSandboxWritingImpact(await rpc('impact',{cycleId:c.id}));if(!active()||!card.isConnected)return;
  card.querySelector('[data-writing-detail]')?.remove();const detail=el('section','',{class:'writing-attainment assessment-impact-panel','data-writing-detail':''});detail.append(el('h4','Writing attainment · matched evidence'));const coverage=el('div','',{class:'writing-coverage'});for(const [name,value] of [['Eligible',data.eligible],['Matched',data.matched],['Missing or unverified',data.missing]]){const item=el('div');item.append(el('strong',String(value)),el('small',name));coverage.append(item);}detail.append(coverage,el('p',data.matched===1?'One matched learner · descriptive evidence only':data.matched===0?'No matched independent evidence':'Matched learners only',{class:'assessment-evidence-note'}));
  const fmt=x=>x===null?'Unavailable':x.toFixed(2);
  const visual=el('div','',{class:'writing-criteria'});for(const r of data.criteria){const item=el('div','',{class:'writing-criterion'});item.append(el('strong',r.key[0].toUpperCase()+r.key.slice(1)+' /'+r.max));for(const [label,value] of [['Baseline',r.baseline],['Follow-up',r.followup]]){const row=el('div','',{class:'impact-pair-row'});row.append(el('span',label),el('strong',fmt(value)));if(value!==null)row.append(el('meter','',{min:'0',max:String(r.max),value:String(value),'aria-label':label+' '+r.key}));item.append(row);}item.append(el('strong',r.change===null?'Unavailable':(r.change>0?'+':'')+fmt(r.change)+' marks',{'data-change':r.change===null?'unknown':r.change>0?'improved':r.change<0?'declined':'unchanged'}));visual.append(item);}detail.append(visual,el('p',data.limitation,{class:'assessment-evidence-note'}));
  const rows=[['SYNTHETIC EVIDENCE ONLY','Cycle',c.title],['Eligible','Matched','Missing or unverified'],[data.eligible,data.matched,data.missing],['Criterion','Maximum','Matched baseline','Matched follow-up','Change'],...data.criteria.map(r=>[r.key,r.max,r.baseline,r.followup,r.change]),['Limitation',data.limitation]];
  detail.append(btn('Export aggregate CSV',()=>{const encode=v=>{let x=String(v??'');if(/^[=+@-]/.test(x))x="'"+x;return '"'+x.replaceAll('"','""')+'"';};const url=URL.createObjectURL(new Blob([rows.map(r=>r.map(encode).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})),a=el('a','',{href:url,download:'synthetic-writing-attainment.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}));
  card.append(detail);
 }
 void action(draw);return ()=>{disposed=true;epoch++;shell.remove();};
}
export function mountSandboxWritingStudent(root,{invoke,classId,learnerId,isCurrent=()=>true}){
 const {el,btn,field}=helpers(root);const panel=el('section','',{class:'assessment-centre assessment-student-signature'}),status=el('p','',{role:'status'}),body=el('div');
 panel.append(el('h2','Supervised writing · synthetic learner'),el('p','Use fictional text only. No writing assistance or AI feedback is available.'),status,body);root.append(panel);
 let disposed=false,timer=null,epoch=0;
 const active=()=>!disposed&&isCurrent()&&panel.isConnected;
 const rpc=(operation,other={})=>invoke({action:'writing-sandbox',operation,classId,learnerId,...other});
 async function list(){
  const token=++epoch;clearInterval(timer);const rows=await rpc('learner-list');if(!active()||token!==epoch)return;body.replaceChildren();status.textContent='';
  if(!rows.length)body.append(el('p','No open writing assessments.'));
  for(const row of rows){
   const article=el('article','',{class:'assessment-question'});article.append(el('h3',row.title+' · '+row.phase),el('p',genres[row.app]));
   if(row.submitted)article.append(el('p','First response received.'),el('p',row.released&&row.content!=null?'Content '+row.content+'/6 · Language '+row.language+'/9':'Waiting for teacher release.'));
   else if(!row.closed&&Date.parse(row.opened)+row.duration*1000>Date.now())article.append(btn('Begin '+row.phase,()=>void begin(row)));
   else article.append(el('p','Assessment closed or time expired.'));
   body.append(article);
  }
  body.append(btn('Refresh writing assessments',()=>void load()));
 }
 async function load(){try{await list();}catch{if(active())status.textContent='Writing assessment unavailable.';}}
 async function begin(row){
  const token=++epoch;try{const attempt=await rpc('begin',{cycleId:row.id,phase:row.phase});if(!active()||token!==epoch)return;
   body.replaceChildren();const form=el('form','',{class:'assessment-question'}),prompt=el('p',attempt.task),clock=el('p','',{role:'timer','aria-label':'Time remaining'}),[label,response]=field('Your independent first response','textarea',{required:'',rows:'12',maxlength:'30000',autocomplete:'off',spellcheck:'false',autocorrect:'off',autocapitalize:'none'}),submit=el('button','Submit first response',{type:'submit',class:'assessment-primary'});prompt.style.whiteSpace='pre-wrap';form.append(el('h3',row.title+' · '+row.phase),prompt,clock,label,submit);body.append(form);
   const base=Date.parse(attempt.serverNow),started=performance.now(),deadline=Date.parse(attempt.deadline);let requestId=null,busy=false,expired=false;
   const tick=()=>{const remaining=Math.max(0,Math.ceil((deadline-base-(performance.now()-started))/1000));clock.textContent=Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0');if(!remaining){expired=true;submit.disabled=true;response.readOnly=true;clearInterval(timer);status.textContent=requestId?'Time expired. Retry only the exact pending response.':'Time expired. Your response was not submitted.';if(requestId&&!busy)submit.disabled=false;}};tick();timer=setInterval(tick,500);
   form.onsubmit=async e=>{e.preventDefault();if(busy||(expired&&!requestId)||!response.value.trim())return;busy=true;submit.disabled=true;response.readOnly=true;requestId??=crypto.randomUUID();
    try{await rpc('submit',{cycleId:row.id,phase:row.phase,payload:{requestId,response:response.value}});if(active()&&token===epoch){clearInterval(timer);await list();}}
    catch{if(active()&&token===epoch){status.textContent='Submission not confirmed. Retry this exact response.';submit.disabled=false;}}
    finally{busy=false;}
   };
  }catch{if(active())status.textContent='This writing assessment is unavailable or closed.';}
 }
 void load();return ()=>{disposed=true;epoch++;clearInterval(timer);panel.remove();};
}
