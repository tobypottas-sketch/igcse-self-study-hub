import { WRITING_RETENTION_UI_ENABLED } from './retention.js';
import { reportingPeriod, timestampOf } from '../reporting/periods.js';
import { WRITING_APPS, chinaDate, buildWritingRows } from './submissions.js';
import { escapeHtml as e } from '../views/html.js';
import { countAssessorWords } from '../assessor/view.js';
import {fetchPendingWriting,openPendingWriting} from './pending-writing.js?v=adaptive-v3-2c-v1';
async function allPages(query) {
  const rows=[];for(let offset=0;;offset+=500){const {data,error}=await query().range(offset,offset+499);if(error)throw error;rows.push(...(data??[]));if((data??[]).length<500)return rows;}
}
const options=(items)=>items.map(([value,label])=>'<option value="'+e(value)+'">'+e(label)+'</option>').join('');
export async function openWritingActivity(root,client,{onBack,initialId=null,canDelete=false,context=null,syntheticAssessment=null,awaitingMarking=false}) {
  root.innerHTML='<section class="shell wa-page wa-classroom"><header class="wa-hero"><div class="wa-hero-icon" aria-hidden="true">✎</div><div><p class="wa-kicker">TEACHER DASHBOARD · WRITING</p><h1>Writing Activity</h1><p>Review writing submitted through the Hub.</p></div><button class="wa-back" data-writing-back>← Back</button></header><p class="wa-message" role="status">Loading your classes…</p></section>';
  const page=root.firstElementChild;page.querySelector('[data-writing-back]').onclick=onBack;
  if(awaitingMarking){
    // Use exactly the same permission-scoped RPC and exact-submission workspace as the homepage.
    const status=page.querySelector('[role=status]');
    const show=()=>openWritingActivity(root,client,{onBack,canDelete,awaitingMarking:true});
    status.textContent='Loading outstanding submissions…';
    try{
      const rows=await fetchPendingWriting(client);
      if(!page.isConnected)return;
      status.remove();
      const count=rows.length;
      page.insertAdjacentHTML('beforeend',`<section class="wa-panel wa-roster" data-writing-pending-list><div class="wa-panel-heading"><div><h2>Awaiting marking</h2><p>${count} outstanding submission${count===1?'':'s'} · All assigned classes · All writing types</p></div><button type="button" class="wa-secondary" data-writing-browse>Browse all writing</button></div><div class="wa-list">${rows.map(r=>`<article class="wa-student-row"><div><strong>${e(r.display_name)}</strong><p>${e(r.class_name)} · ${e(WRITING_APPS[r.app_key])}</p></div><div class="wa-submission-item"><span>${e(new Date(r.submitted_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'}))} · ${e(r.word_count)} words${r.draft_saved?' · Draft saved':''}</span><button type="button" class="wa-primary" data-submission-id="${e(r.submission_id)}">Mark writing</button></div></article>`).join('')||'<p class="wa-empty">No outstanding submissions.</p>'}</div></section>`);
      page.querySelector('[data-writing-browse]').onclick=()=>openWritingActivity(root,client,{onBack,canDelete});
      for(const button of page.querySelectorAll('[data-submission-id]'))button.onclick=()=>{
        if(!page.isConnected||!rows.some(r=>r.submission_id===button.dataset.submissionId))return;
        void openPendingWriting(root,client,button.dataset.submissionId,{onBack:show,backLabel:'Awaiting marking'});
      };
      const heading=page.querySelector('[data-writing-pending-list] h2');heading.tabIndex=-1;heading.focus({preventScroll:true});
    }catch{
      if(page.isConnected){status.textContent='Could not load outstanding writing submissions.';const retry=page.ownerDocument.createElement('button');retry.type='button';retry.className='wa-secondary';retry.textContent='Try again';retry.onclick=show;status.after(retry);}
    }
    return;
  }
  try{
    const [classes,members,profiles]=await Promise.all([
      allPages(()=>client.from('classes').select('id,class_name').eq('active',true).order('id')),
      allPages(()=>client.from('student_class_memberships').select('student_id,class_id,started_at').is('ended_at',null).order('student_id').order('class_id')),
      allPages(()=>client.from('profiles').select('id,display_name').eq('role','student').eq('active',true).order('id'))
    ]);
    if(!page.isConnected)return;
    const names=new Map(profiles.map(p=>[p.id,p.display_name]));
    classes.sort((a,b)=>a.class_name.localeCompare(b.class_name,'en',{numeric:true}));
    const classIds=new Set(classes.map(c=>c.id));
    const roster=members.filter(m=>classIds.has(m.class_id)&&names.has(m.student_id)).map(m=>({studentId:m.student_id,classId:m.class_id,displayName:names.get(m.student_id),startedAt:m.started_at}));
    if(WRITING_RETENTION_UI_ENABLED){
      const {data:enabled}=await client.rpc('writing_retention_status');
      if(enabled===true&&page.isConnected){
        const open=async()=>{const {openRetainedWriting}=await import('./retained-review.js');if(page.isConnected)await openRetainedWriting(root,client,{classes,roster,initialId,canDelete,onBack:()=>openWritingActivity(root,client,{onBack,canDelete,context})});};
        if(initialId){await open();return;}
        const btn=page.ownerDocument.createElement('button');btn.className='button button--primary';btn.textContent='Review submitted versions';btn.onclick=open;page.querySelector('.wa-hero').append(btn);
      }
    }
    const today=chinaDate(new Date()),start=chinaDate(new Date(Date.now()-6*86400000));
    // An unavailable inherited class must not silently fall back to a different class.
    if(context?.classId&&!classIds.has(context.classId)){
      page.querySelector('p[role=status]').textContent='The originating class is not available to this account.';return;
    }
    let exactPeriod=context?.period&&Number.isFinite(context.period.start)&&Number.isFinite(context.period.end)&&context.period.start<context.period.end?context.period:null;
    let selectedStudent=context?.studentId??null;
    const appKeys=['email_writing','review_writing','essay_writing'];
    page.insertAdjacentHTML('beforeend',`<section class="wa-panel wa-filters"><div class="wa-compact-controls"><label>Class<select data-w-class>${options(classes.map(c=>[c.id,c.class_name]))}</select></label><label>From (China)<input type="date" data-w-from value="${exactPeriod?chinaDate(exactPeriod.start):start}"></label><label>To (China)<input type="date" data-w-to value="${exactPeriod?chinaDate(exactPeriod.end-1):today}"></label></div><div class="wa-category-tabs" role="group" aria-label="Writing category">${appKeys.map(key=>`<button type="button" data-w-category="${key}" aria-pressed="false">${e(WRITING_APPS[key])}</button>`).join('')}</div><select hidden data-w-app aria-label="Writing category">${options(appKeys.map(key=>[key,WRITING_APPS[key]]))}</select><details class="wa-more"><summary>More filters</summary><label>Exact writing question<select data-w-task><option value="">All questions</option></select></label></details></section><div class="wa-results" data-w-results aria-live="polite"></div><div data-w-workspace hidden></div>`);
    page.querySelector('p[role=status]').remove();
    const $=s=>page.querySelector('[data-w-'+s+']');
    if(context?.classId)$('class').value=context.classId;
    $('app').value=appKeys.includes(context?.appKey)?context.appKey:'email_writing';
    const results=$('results'), workspace=$('workspace'), filterPanel=page.querySelector('.wa-filters');
    let entries=[],generation=0,loaded=false;
    const filters=()=>({classId:$('class').value,appKey:$('app').value,from:$('from').value,to:$('to').value,task:$('task').value});
    function syncTabs(){for(const tab of page.querySelectorAll('[data-w-category]'))tab.setAttribute('aria-pressed',String(tab.dataset.wCategory===$('app').value));}
    async function read(row,id){
      const submission=row.submissions.find(s=>s.id===id);if(!submission)return;
      const token=generation;const {openTeacherWorkspace}=await import('./teacher-workspace.js');
      const assessment=syntheticAssessment?null:(await import('./formative-feedback.js')).createFormativeAssessment(client);
      if(token!==generation||!page.isConnected)return;
      results.hidden=true;filterPanel.hidden=true;page.querySelector('.wa-hero').hidden=true;workspace.hidden=false;
      void openTeacherWorkspace(workspace,{row,submission,assessment,className:classes.find(c=>c.id===row.classId)?.class_name??'',syntheticAssessment,onReturned:value=>{submission.writing_formative_feedback={released:true,released_at:value.releasedAt};},onBack:()=>{render();workspace.hidden=true;workspace.replaceChildren();results.hidden=false;filterPanel.hidden=false;page.querySelector('.wa-hero').hidden=false;results.querySelector('[data-submission-id="'+CSS.escape(id)+'"]')?.focus();},onSelect:next=>read(row,next)});
    }
    function render(){
      const f=filters(),rows=buildWritingRows(roster,entries,f).filter(row=>!selectedStudent||row.studentId===selectedStudent);
      const submitted=rows.filter(row=>row.submissions.length),missing=rows.filter(row=>!row.submissions.length);
      const total=submitted.reduce((n,row)=>n+row.submissions.length,0);
      results.innerHTML=`<section class="wa-panel wa-roster"><div class="wa-panel-heading"><div><h2>Student submissions</h2><p>${submitted.length} of ${rows.length} students submitted · ${total} submission${total===1?'':'s'}</p></div>${selectedStudent?'<button type="button" class="wa-secondary" data-all-students>Show all students</button>':''}</div><div class="wa-list">${submitted.map(row=>`<article class="wa-student-row"><div><strong>${e(row.displayName)}</strong><p>${row.submissions.length} submission${row.submissions.length===1?'':'s'}</p></div><div class="wa-submission-items">${row.submissions.map(s=>`<div class="wa-submission-item"><span>${e(new Date(s.submitted_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'}))} · ${countAssessorWords(s.response)} words${s.writing_formative_feedback?.released?' · Returned to student':''}</span><button class="wa-primary" type="button" data-submission-id="${e(s.id)}">View writing</button></div>`).join('')}</div></article>`).join('')||'<p class="wa-empty">No recorded submissions for this selection.</p>'}</div>${missing.length?`<details class="wa-missing"><summary>${missing.length} student${missing.length===1?'':'s'} without a recorded submission</summary><ul>${missing.map(row=>`<li>${e(row.displayName)}</li>`).join('')}</ul></details>`:''}</section>`;
      for(const button of results.querySelectorAll('[data-submission-id]'))button.onclick=()=>{const row=submitted.find(r=>r.submissions.some(s=>s.id===button.dataset.submissionId));if(row)read(row,button.dataset.submissionId);};
      const all=results.querySelector('[data-all-students]');if(all)all.onclick=()=>{selectedStudent=null;render();};
    }
    async function refresh(){
      syncTabs();const f=filters(),token=++generation;results.innerHTML='<p class="wa-message" role="status">Loading submissions…</p>';entries=[];loaded=false;
      if(!f.classId){results.textContent='No assigned classes.';return;}
      if(!f.from||!f.to||f.from>f.to){results.textContent='Choose a valid date range.';return;}
      try{
        const ids=roster.filter(s=>s.classId===f.classId).map(s=>s.studentId);
        const period=exactPeriod??reportingPeriod('custom',f);
        const start=new Date(period.start).toISOString();
        const end=new Date(Math.min(period.end,(Number.isFinite(period.asOf)?period.asOf:Date.now())+1)).toISOString();
        const collected=[];
        for(let i=0;i<ids.length;i+=50)collected.push(...await allPages(()=>client.from('student_writing_submissions').select('id,student_id,app_key,task,response,submitted_at,homework_class_id,writing_formative_feedback(released,released_at)').in('student_id',ids.slice(i,i+50)).eq('app_key',f.appKey).gte('submitted_at',start).lt('submitted_at',end).order('id')));
        if(token!==generation||!page.isConnected)return;
        const enrolment = new Map(roster.filter(s=>s.classId===f.classId).map(s=>[s.studentId,timestampOf(s.startedAt)]));
        entries=collected.filter(row=>(!row.homework_class_id||row.homework_class_id===f.classId)&&timestampOf(row.submitted_at)>=enrolment.get(row.student_id));loaded=true;
        const tasks=[...new Set(entries.map(s=>s.task))].sort();
        $('task').innerHTML='<option value="">All questions</option>'+options(tasks.map(t=>[t,t]));
        if(tasks.includes(f.task))$('task').value=f.task;
        render();
      }catch{if(token===generation&&page.isConnected){results.innerHTML='<p class="wa-message wa-message--error" role="alert">Could not load writing activity.</p><button type="button" class="wa-secondary" data-retry>Try again</button>';results.querySelector('[data-retry]')?.addEventListener('click',refresh);}}
    }
    $('class').addEventListener('change',()=>{selectedStudent=null;$('task').value='';void refresh();});
    for(const key of ['from','to'])$(key).addEventListener('change',()=>{exactPeriod=null;$('task').value='';void refresh();});
    for(const tab of page.querySelectorAll('[data-w-category]'))tab.onclick=()=>{if($('app').value===tab.dataset.wCategory)return;$('app').value=tab.dataset.wCategory;$('task').value='';void refresh();};
    $('task').addEventListener('change',()=>{if(loaded)render();});
    await refresh();
  }catch{if(page.isConnected){const status=page.querySelector('p[role=status]')??page.querySelector('[data-w-results]');if(status)status.textContent='Could not load classes. Return to the Hub and try again.';}}
}

