// Unmounted candidate view. Never renders private answers or marks locally.
export function mountAssessmentStudent(root,{session,onBack=()=>{},pollMs=10000}){
 const doc=root.ownerDocument;
 const make=(tag,text,attrs={})=>{const node=doc.createElement(tag);if(text!=null)node.textContent=text;for(const [k,v]of Object.entries(attrs))node.setAttribute(k,v);return node;};
 let disposed=false,timer=null,poller=null,saving=null,busy=false,sideClock=null;
 const shell=make('section',null,{class:'assessment-centre assessment-student-signature','aria-label':'Supervised assessment'});
 const title=make('h1','Supervised assessment'),indicator=make('p','Loading…',{role:'status'}),body=make('div'),clock=make('span','',{class:'assessment-clock','aria-label':'Time remaining'});
 const head=make('header'),headTitle=make('div');headTitle.append(make('small','ASSESSMENT CENTRE'),title);head.append(headTitle,clock);shell.append(head,indicator,body);root.replaceChildren(shell);
 const button=(text,fn)=>{const b=make('button',text,{type:'button',class:'vocab-button vocab-button--primary'});b.onclick=fn;return b;};
 function update(){
  if(disposed)return;
  const v=session.view();
  clock.textContent=v.remaining===null?'':Math.floor(v.remaining/60)+':'+String(v.remaining%60).padStart(2,'0');
  if(sideClock)sideClock.textContent=clock.textContent||'—';
  indicator.textContent=v.error??(v.unsynced?'Saving '+v.unsynced+' response(s)…':'');
  if(v.remaining===0&&v.status?.state==='live')void refresh();
 }
 function draw(){
  if(disposed)return;
  const v=session.view(),s=v.status;
  body.replaceChildren();sideClock=null;title.textContent=s?.title??'Supervised assessment';
  if(!s){body.append(make('p','Unable to load the assessment.'),button('Retry',()=>refresh()));}
  else if(s.submitted||s.state==='closed'||s.state==='released'){
   body.append(make('h2',s.submitted?'Responses received':'Assessment closed'));
   if(s.result)body.append(make('p',s.result.score+' / '+s.result.total+' · '+(s.result.finalisation==='manual'?'Submitted':'Automatically finalised')));
   else body.append(make('p','Results will be available after your teacher releases them.'));
   body.append(button('Back to Hub',onBack));
  }else if(s.state==='ready'){
   body.append(make('h2','Waiting for your teacher'),make('p','The assessment will become available when your teacher starts it.'),button('Check availability',()=>refresh()),button('Back to Hub',onBack));
  }else if(!s.started){
   body.append(make('h2','Ready to begin?'),make('p','Work independently. For dictation, listen to your teacher and type the word. Do not use spelling tools. One submission only.'),button('Start assessment',async()=>{await session.refresh(true);draw();}));
  }else{
   const form=make('form',null,{autocomplete:'off'}),fields=make('div',null,{class:'assessment-questions'});
   const progress=make('div',null,{class:'assessment-student-progress'}),progressText=make('p','',{role:'status'}),bar=make('progress',null,{max:String(s.questions.length),value:'0','aria-label':'Questions answered'});sideClock=make('strong',clock.textContent||'—',{class:'assessment-student-time'});progress.append(make('small','REMAINING TIME'),sideClock,make('div',null,{class:'assessment-student-rule'}),make('h3','Completion'),progressText,bar);
   const dots=make('div',null,{class:'assessment-student-dots','aria-hidden':'true'});progress.append(dots);const rows=[];let current=0;function count(){const a=session.view().answers;const answered=s.questions.filter(q=>a[q.id]?.trim()).length;progressText.textContent=answered+' of '+s.questions.length+' answered ('+Math.round(100*answered/Math.max(1,s.questions.length))+'%)';bar.value=answered;dots.replaceChildren(...s.questions.map((q,i)=>make('span',null,{class:a[q.id]?.trim()?'answered':i===current?'current':''})));}
   s.questions.forEach((q,i)=>{
    const label=make('label',q.type==='spelling'?'Word '+(i+1):q.prompt,{for:'assessment-answer-'+i});
    const input=make('input',null,{id:'assessment-answer-'+i,type:'text',maxlength:'500',autocomplete:'off',autocorrect:'off',autocapitalize:'none',spellcheck:'false',placeholder:'Type your answer here…'});
    input.value=v.answers[q.id]??'';
    input.addEventListener('input',()=>{session.edit(q.id,input.value);count();update();clearTimeout(saving);saving=setTimeout(()=>void session.flush().then(update),400);});
    const row=make('div',null,{class:'assessment-question'});row.append(make('small','QUESTION '+(i+1)+' OF '+s.questions.length,{class:'assessment-student-kicker'}),label);if(q.type==='spelling')row.append(make('p','Listen to your teacher, then type the word exactly as you hear it.',{class:'assessment-student-hint'}));row.append(input);fields.append(row);rows.push(row);
   });
   const submit=make('button','Submit assessment',{type:'submit',class:'vocab-button vocab-button--primary'});
   const confirmation=make('p','',{role:'status'});
   let confirming=false;
   form.onsubmit=async e=>{e.preventDefault();if(!confirming){confirming=true;confirmation.textContent='Check your answers. Select Confirm submission to finish.';submit.textContent='Confirm submission';return;}
    submit.disabled=true;clearTimeout(saving);const ok=await session.submit();if(ok)draw();else{submit.disabled=false;update();}};
   if(s.questions.some(q=>q.type==='spelling'))body.append(make('p','Teacher-led dictation · Listen to your teacher and type each word independently.',{class:'assessment-student-instruction'}));const nav=make('div',null,{class:'assessment-student-nav'});const prev=button('Previous',()=>show(current-1)),next=button('Next question',()=>show(current+1));function show(index){current=Math.max(0,Math.min(rows.length-1,index));rows.forEach((row,i)=>{row.hidden=i!==current;});prev.disabled=current===0;next.disabled=current>=rows.length-1;confirming=false;confirmation.textContent='';submit.textContent='Submit assessment';count();}nav.append(prev,next,submit);fields.append(nav,confirmation);form.append(progress,fields);body.append(form);show(0);
  }
  update();
 }
 async function refresh(){if(disposed||busy)return;busy=true;try{await session.refresh();draw();}finally{busy=false;}}
 const visibility=()=>{if(doc.hidden)void session.advisory?.('hidden');};
 const blur=()=>void session.advisory?.('blur');
 const paste=e=>{if(e.target instanceof doc.defaultView.HTMLInputElement){void session.advisory?.('paste');e.preventDefault();}};
 doc.addEventListener('visibilitychange',visibility);doc.defaultView.addEventListener('blur',blur);shell.addEventListener('paste',paste);
 function poll(){void session.advisory?.('heartbeat');const s=session.view().status;if(!s||s.state!=='live'||!s.started||s.submitted||session.view().remaining===0)void refresh();else void session.flush().then(update);}
 timer=setInterval(update,1000);poller=setInterval(poll,pollMs);void refresh();
 return ()=>{disposed=true;doc.removeEventListener('visibilitychange',visibility);doc.defaultView.removeEventListener('blur',blur);shell.removeEventListener('paste',paste);clearInterval(timer);clearInterval(poller);clearTimeout(saving);root.replaceChildren();};
}
