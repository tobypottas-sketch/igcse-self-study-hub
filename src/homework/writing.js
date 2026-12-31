import {renderExamTask,installExamTaskStyles} from '../writing/exam-task.js';
import {countAssessorWords} from '../assessor/view.js';
import { createWritingVersionController } from '../writing/retention.js';
import { WRITING_FIRST_DRAFT_UI_ENABLED, createAssignedDraftCapture } from '../writing/first-draft-evidence.js';
import { escapeHtml as h } from '../views/html.js';
export const WRITING_HOMEWORK_APPS=Object.freeze({email_writing:'Informal Email',review_writing:'Review Writing',essay_writing:'Essay Writing'});
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isWritingHomework=a=>a?.module==='writing';
export const writingAppLabel=a=>WRITING_HOMEWORK_APPS[a?.writing_app]??'Writing';
export function writingTaskArgs(app,task,uuid=()=>crypto.randomUUID()){
  task=String(task??'').trim();
  if(!Object.hasOwn(WRITING_HOMEWORK_APPS,app)||task.length<10||task.length>12000)throw new Error('Choose a writing type and enter the full task (10–12,000 characters).');
  const id=uuid();
  if(!uuidPattern.test(id))throw new Error('Could not create the task identity.');
  return {p_app:app,p_task:task,p_task_id:'hw_'+id.toLowerCase(),p_task_version:1};
}
export async function writingHomeworkAvailable(client,{enabled}={}){
  if(enabled===false)return false;
  try{const {data,error}=await client.rpc(enabled===true?'homework_writing_status':'homework_formative_writing_status');return !error&&data===true;}catch{return false;}
}
export const WRITING_STUDIO_PATHS=Object.freeze({email_writing:'email-writing.html',review_writing:'review-writing.html',essay_writing:'essay-writing.html'});
export function writingStudioHref(app,id){if(!Object.hasOwn(WRITING_STUDIO_PATHS,app)||!uuidPattern.test(id))throw Error('Invalid writing assignment route');return './'+WRITING_STUDIO_PATHS[app]+'?homework='+encodeURIComponent(id);}
export function assignmentContext(rows,id,expectedApp){
  if(!uuidPattern.test(id)||!Array.isArray(rows)||rows.length!==1)throw new Error('This writing assignment is unavailable.');
  const a=rows[0],student=a.students?.[0];
  if(a.id!==id||(expectedApp!=null&&a.writing_app!==expectedApp)||!isWritingHomework(a)||!Object.hasOwn(WRITING_HOMEWORK_APPS,a.writing_app)||typeof a.writing_task!=='string'||a.writing_task.length<10||a.writing_task.length>12000||!(/^[a-z0-9][a-z0-9_-]{0,79}$/.test(a.writing_task_id??''))||!Number.isInteger(a.writing_task_version)||a.writing_task_version<1||a.archived_at||a.cancelled_at||a.students?.length!==1||student.current_eligible!==true||student.active===false||student.transferred_at||student.completed_at)throw new Error('This writing assignment is unavailable or already completed.');
  return Object.freeze({appKey:a.writing_app,task:a.writing_task,taskId:a.writing_task_id,taskVersion:a.writing_task_version,assignmentId:a.id});
}
export async function mountAssignedWriting(host,{client,id,onBack,enabled,firstDraftEnabled=WRITING_FIRST_DRAFT_UI_ENABLED,expectedApp}){
  if(!await writingHomeworkAvailable(client,{enabled}))throw new Error('Writing homework is not available.');
  const {data,error}=await client.rpc('homework_read',{p_assignment:id});
  if(error)throw new Error('This writing assignment is unavailable.');
  const context=assignmentContext(data,id,expectedApp),a=data[0];
  // Explicit legacy sandbox policy remains isolated; normal classroom homework uses only the formative RPC.
  const legacy=enabled===true;
  const retention=legacy?createWritingVersionController(client,{enabled:true}):null;
  const capture=legacy&&firstDraftEnabled?createAssignedDraftCapture(client,context,{enabled:true}):null;
  installExamTaskStyles(host.ownerDocument);
  host.innerHTML=`<section class="hw-card hw-writing-assignment"><button class="button" type="button" data-hw-writing-back>← My Homework</button><h2 tabindex="-1">${h(a.title)}</h2><p>${h(writingAppLabel(a))} · Assigned writing</p><h3>Your task</h3>${renderExamTask(context.task,context.appKey)}${a.instructions?`<h3>Teacher instructions</h3><p class="hw-instructions">${h(a.instructions)}</p>`:''}<form class="hw-form hw-assigned-writing-form"><label>Your response<textarea name="response" rows="12" required maxlength="30000"></textarea></label><p data-word-count aria-live="polite">0 words</p><label class="hw-check"><input name="consent" type="checkbox" required> I am ready to submit this response to my teacher.</label><button type="submit" class="button button--primary">Submit writing</button><p role="status"></p></form></section>`;
  const back=host.querySelector('[data-hw-writing-back]'),form=host.querySelector('form'),status=form.querySelector('[role=status]'),submit=form.querySelector('button'),response=form.elements.response,consent=form.elements.consent;
  host.querySelector('h2').focus();
  // Session storage is scoped to this exact recipient and assignment; never share drafts across accounts.
  const student=a.students[0].student_id;
  const key=student?'hub:assigned-writing:'+student+':'+id:null;
  let storage=null;try{storage=host.ownerDocument.defaultView?.sessionStorage??null;}catch{}
  const count=()=>{form.querySelector('[data-word-count]').textContent=countAssessorWords(response.value)+' words';};
  let stored=false;
  try{if(key&&storage){response.value=storage.getItem(key)??'';stored=true;}}catch{}
  count();
  response.addEventListener('input',()=>{count();try{if(key&&storage){storage.setItem(key,response.value);stored=true;}}catch{stored=false;}});
  let busy=false,complete=false;
  back.onclick=()=>{if(!busy&&(!response.value.trim()||complete||stored||window.confirm('Leave without submitting this draft?')))onBack();};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||complete||!consent.checked||!response.value.trim())return;
    const text=response.value;busy=true;submit.disabled=response.disabled=consent.disabled=back.disabled=true;status.textContent='Submitting…';
    try{
      if(!await writingHomeworkAvailable(client,{enabled}))throw new Error('Writing homework is not available.');
      if(capture)await capture.submit(text,{explicitSubmit:true});
      else if(legacy)await retention.submit({...context,response:text,omitReceipt:true});
      else {const {data,error}=await client.rpc('homework_submit_formative_writing',{p_assignment:id,p_response:text});if(error||!data)throw new Error('Submission unavailable');}
      complete=true;status.textContent='Writing submitted. Your homework is complete.';
      try{if(key&&storage)storage.removeItem(key);}catch{}
      response.value='';submit.hidden=true;form.querySelector('[data-word-count]').hidden=true;consent.closest('label').hidden=true;response.closest('label').hidden=true;
    }catch{status.textContent='Not submitted. Your writing is still here. Please try again.';}
    finally{busy=false;submit.disabled=response.disabled=consent.disabled=back.disabled=false;}
  };
}
