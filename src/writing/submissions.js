import { WRITING_RETENTION_UI_ENABLED,createWritingVersionController } from './retention.js';
export const WRITING_APPS = Object.freeze({review_writing:'Review Writing',email_writing:'Informal Email',essay_writing:'Essay Writing'});
export function submissionPayload(appKey, task, response) {
  task=String(task??'').trim(); response=String(response??'').trim();
  if(!Object.hasOwn(WRITING_APPS,appKey)||!task||!response||task.length>12000||response.length>30000) throw new Error('Choose a task and write your response before submitting.');
  return {app_key:appKey,task,response};
}
export function chinaDate(value) {
  const date=new Date(value);
  return Number.isFinite(date.getTime())?new Date(date.getTime()+8*3600000).toISOString().slice(0,10):'';
}
export function buildWritingRows(roster, submissions, {classId,appKey,from,to,task=''}) {
  const byStudent=new Map();
  for(const entry of submissions){
    const day=chinaDate(entry.submitted_at);
    if(entry.app_key!==appKey||!day||day<from||day>to||(task&&entry.task!==task))continue;
    if(!byStudent.has(entry.student_id))byStudent.set(entry.student_id,[]);
    byStudent.get(entry.student_id).push(entry);
  }
  return roster.filter(s=>s.classId===classId).map(s=>({...s,submissions:(byStudent.get(s.studentId)||[]).sort((a,b)=>Date.parse(b.submitted_at)-Date.parse(a.submitted_at))})).sort((a,b)=>a.displayName.localeCompare(b.displayName,'en',{numeric:true}));
}
export async function submitWriting(client, appKey, task, response) {
  const payload=submissionPayload(appKey,task,response);
  const {error}=await client.from('student_writing_submissions').insert(payload);
  if(error)throw error;
}
export function mountWritingSubmission(host,{client,appKey,getTask,getResponse,allowed=()=>true,retainedTask=getTask,retainedResponse=getResponse,retainedSections=null,assessedResponse=getResponse}) {
  const doc=host.ownerDocument;
  const section=doc.createElement('section');section.className='student-feedback';
  const title=doc.createElement('h2');title.textContent='Submit writing to your teacher';
  const hint=doc.createElement('p');hint.textContent=WRITING_RETENTION_UI_ENABLED?'Submit this version, including verified feedback for this exact draft if available. Your authorised teacher can review it. AI feedback is optional.':'Save a copy of your current writing for your teacher. AI feedback is not required.';
  const button=doc.createElement('button');button.type='button';button.className='sf-button button button--primary';button.textContent='Submit Writing';
  const without=doc.createElement('button');without.type='button';without.className='button';without.textContent='Submit without AI feedback';without.hidden=!WRITING_RETENTION_UI_ENABLED;
  const status=doc.createElement('p');status.setAttribute('role','status');
  section.append(title,hint,button);if(WRITING_RETENTION_UI_ENABLED)section.append(without);section.append(status);host.append(section);
  const feedbackToggle=doc.createElement('button');feedbackToggle.type='button';feedbackToggle.className='button';feedbackToggle.textContent='My teacher feedback';
  const feedbackHost=doc.createElement('div');feedbackHost.setAttribute('aria-live','polite');feedbackHost.hidden=true;section.append(feedbackToggle,feedbackHost);
  feedbackToggle.addEventListener('click',async()=>{
    if(!feedbackHost.hidden){feedbackHost.hidden=true;feedbackToggle.textContent='My teacher feedback';return;}
    feedbackHost.hidden=false;feedbackToggle.disabled=true;feedbackToggle.textContent='Hide teacher feedback';feedbackHost.textContent='Loading teacher feedback…';
    try{const {getReleasedFormativeFeedback,renderReleasedFeedback}=await import('./formative-feedback.js');const rows=await getReleasedFormativeFeedback(client,appKey);if(!disposed)renderReleasedFeedback(feedbackHost,rows);}
    catch{if(!disposed)feedbackHost.textContent='Could not load teacher feedback. Close and reopen to try again.';}
    finally{feedbackToggle.disabled=false;}
  });
  let busy=false;
  const retention=createWritingVersionController(client);
  let history=null,disposed=false;
  if(WRITING_RETENTION_UI_ENABLED)void import('./student-history.js').then(({mountWritingHistory})=>{if(!disposed)history=mountWritingHistory(host,{client,appKey,allowed,onSelectRevision(version){if(busy||!allowed())return false;if(String(retainedTask()??'')!==version.task){status.textContent='Choose the same original task before linking a revision.';return false;}retention.selectParent({id:version.id,appKey,task:version.task,response:version.response});status.textContent='Your next changed submission will be linked as a revision. Your current draft has not been changed.';return true;}});});
  const submit=async(omitReceipt=false)=>{
    if(busy||!allowed())return;
    try {
      const task=WRITING_RETENTION_UI_ENABLED?String(retainedTask()??''):getTask(),response=WRITING_RETENTION_UI_ENABLED?String(retainedResponse()??''):getResponse();
      const payload=submissionPayload(appKey,task,response);
      busy=true;button.disabled=true;without.disabled=true;status.textContent='Submitting…';
      if(WRITING_RETENTION_UI_ENABLED)await retention.submit({appKey,task,response,sections:retainedSections?.()??null,assessmentResponse:String(assessedResponse()??''),omitReceipt});
      else await submitWriting(client,payload.app_key,payload.task,payload.response);
      status.textContent='Submitted successfully. Your teacher can now see this version.';
    }catch(error){status.textContent='Not submitted. '+(error instanceof Error?error.message:'Please try again. Your writing is still here.');}
    finally{busy=false;button.disabled=false;without.disabled=false;}
  };
  button.addEventListener('click',()=>void submit());without.addEventListener('click',()=>void submit(true));
  return {rememberAssessment(input){if(WRITING_RETENTION_UI_ENABLED)retention.remember({appKey,...input});},clearAssessment(){if(WRITING_RETENTION_UI_ENABLED)retention.clear();},dispose(){disposed=true;history?.dispose();retention.clear();section.remove();}};
}

