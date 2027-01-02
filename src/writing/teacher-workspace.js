import { escapeHtml as e } from '../views/html.js';
import { RUBRIC, bandFor, countAssessorWords } from '../assessor/view.js';
import { WRITING_APPS } from './submissions.js';
import { mountWritingAnnotations } from './annotations.js';


/** Format recognised exam prompts without changing their stored wording. */
import {renderExamTask} from './exam-task.js';
export {renderExamTask} from './exam-task.js';

export const markValid=(value,max)=>Number.isInteger(value)&&value>=0&&value<=max;
export function validateFormativeAssessment(value) {
  if(!markValid(value.content,6)||!markValid(value.language,9))throw new Error('Select both marks.');
  const fields=['strengths','priorities','nextSteps'];
  if(fields.some(k=>typeof value[k]!=='string'||!value[k].trim()||value[k].length>2000))throw new Error('Complete all three feedback fields.');
  return {content:value.content,language:value.language,total:value.content+value.language,...Object.fromEntries(fields.map(k=>[k,value[k].trim()]))};
}
export async function openTeacherWorkspace(host,{row,submission,className,onBack,onSelect,syntheticAssessment=null,assessment=null,onReturned=()=>{}}) {
  const adapter=syntheticAssessment??assessment;
  const date=new Date(submission.submitted_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'});
  const bands=(name,max)=>`<fieldset class="wa-mark"><legend>${name} / ${max}</legend><div class="wa-mark-options">${Array.from({length:max+1},(_,i)=>`<label><input type="radio" name="${name.toLowerCase()}" value="${i}"><span>${i}</span></label>`).join('')}</div><p data-band="${name}">Select a mark to see its band.</p><details><summary>Rubric bands</summary>${RUBRIC[name].map(([min,max,desc])=>`<p><strong>${min===max?min:min+'–'+max}</strong> · ${e(desc)}</p>`).join('')}</details></fieldset>`;
  host.innerHTML=`<section class="wa-review"><header class="wa-review-head"><div><button type="button" class="wa-secondary" data-list>← Submissions</button><h1>${e(row.displayName)}</h1><p>${e(className)} · ${e(WRITING_APPS[submission.app_key])} · ${e(date)} (China)</p></div><div class="wa-return-state" data-return-state role="status"><span class="wa-status">Submitted</span></div></header><div class="wa-review-grid"><article class="wa-panel wa-reading"><div class="wa-reading-meta"><h2>Original writing</h2><strong>${countAssessorWords(submission.response)} words</strong></div>${row.submissions.length>1?`<label>Submission <select data-version>${row.submissions.map(s=>`<option value="${e(s.id)}" ${s.id===submission.id?'selected':''}>${e(new Date(s.submitted_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'}))}</option>`).join('')}</select></label>`:''}<h3>Task</h3>${renderExamTask(submission.task,submission.app_key)}<h3>Response</h3><div class="wa-original-response" data-annotation-host></div></article><aside class="wa-panel wa-marking"><div class="wa-reading-meta"><h2>Teacher assessment</h2><strong data-mark-status>Unmarked</strong></div><p class="wa-mark-note">Cambridge IGCSE ESL 0511 · Rubric summaries</p><form autocomplete="off">${bands('Content',6)}${bands('Language',9)}<div class="wa-total"><span>Total</span><output data-total>— / 15</output></div><h3>Teacher feedback</h3><label>Strengths<textarea name="strengths" rows="2" maxlength="2000"></textarea></label><label>Priorities for improvement<textarea name="priorities" rows="2" maxlength="2000"></textarea></label><label>Actionable next steps<textarea name="nextSteps" rows="2" maxlength="2000"></textarea></label>${adapter?'<div class="wa-form-actions"><button class="wa-primary" type="submit">Save draft</button><button class="wa-secondary" type="button" data-release>Return marked work</button></div>':'<p class="wa-gate-note" role="status">Teacher feedback is unavailable. Your original submission is safe.</p>'}<p role="status" data-save-status></p></form></aside></div></section>`;
  host.querySelector('h1').focus();
  const form=host.querySelector('form'), status=host.querySelector('[data-save-status]');
  const read=()=>{const f=new FormData(form);return {content:f.has('content')?Number(f.get('content')):null,language:f.has('language')?Number(f.get('language')):null,strengths:f.get('strengths'),priorities:f.get('priorities'),nextSteps:f.get('nextSteps')};};
  function update(){const v=read();for(const name of ['Content','Language']){const band=bandFor(name,v[name.toLowerCase()]);host.querySelector('[data-band="'+name+'"]').textContent=band?band[2]:'Select a mark to see its band.';}host.querySelector('[data-total]').textContent=markValid(v.content,6)&&markValid(v.language,9)?(v.content+v.language)+' / 15':'— / 15';}
  form.addEventListener('change',update);
  let saved=null,busy=false,dirty=false,annotationDirty=false,timer=null,inflight=null,renderer=null;
  const win=host.ownerDocument.defaultView;
  const stillCurrent=()=>form.isConnected&&host.contains(form);
  const statusMark=value=>host.querySelector('[data-mark-status]').textContent=value;
  const returnState=host.querySelector('[data-return-state]'),returnButton=form.querySelector('[data-release]');
  const confirmed=value=>value?.released===true&&typeof value.releasedAt==='string'&&Number.isFinite(Date.parse(value.releasedAt));
  function paintReturned(value){
    if(!confirmed(value))throw new Error('Return could not be confirmed. Reopen this submission to check its status.');
    returnState.classList.add('wa-returned');
    returnState.innerHTML='<span class="wa-return-check" aria-hidden="true">✓</span><div><strong>Returned to student</strong><time datetime="'+e(value.releasedAt)+'">'+e(new Date(value.releasedAt).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'}))+' (China)</time></div>';
    statusMark('Returned');onReturned(value);returnButton.textContent='Returned to student';
  }
  function hydrate(value){
    for(const [k,v] of Object.entries(value)){const input=form.elements.namedItem(k);if(input&&v!==null&&v!==undefined)input.value=v;}
    saved=value;renderer.set(value.annotations??[]);update();
    if(value.released)paintReturned(value);else statusMark('Draft');
  }
  const pending=()=>dirty||annotationDirty||busy;
  const unload=event=>{if(pending()){event.preventDefault();event.returnValue='';}};
  win.addEventListener('beforeunload',unload);
  const observer=new MutationObserver(()=>{if(!stillCurrent()){clearTimeout(timer);win.removeEventListener('beforeunload',unload);observer.disconnect();renderer?.dispose();}});
  observer.observe(host.ownerDocument.body,{childList:true,subtree:true});
  form.addEventListener('input',()=>{dirty=true;statusMark('Unsaved');});
  const controls=()=>[...form.querySelectorAll('input,textarea,button')];
  const lock=value=>controls().forEach(input=>input.disabled=value);
  const leave=async fn=>{
    if(busy&&!inflight)return;
    if(annotationDirty||inflight){await flushAnnotations();if(annotationDirty)return;}
    if(dirty&&!win.confirm('Discard unsaved marks and general feedback?'))return;
    renderer?.dispose();fn();
  };
  host.querySelector('[data-list]').onclick=()=>void leave(onBack);
  const versions=host.querySelector('[data-version]');if(versions)versions.onchange=()=>{const value=versions.value;versions.value=submission.id;void leave(()=>onSelect(value));};
  function scheduleAnnotations(){annotationDirty=true;status.textContent='Annotation changes pending…';renderer.setStatus('Unsaved');clearTimeout(timer);timer=setTimeout(()=>void flushAnnotations(),650);}
  async function flushAnnotations(){
    clearTimeout(timer);
    if(inflight){await inflight;if(!annotationDirty)return;}
    if(!annotationDirty||!adapter||saved?.released||!stillCurrent())return;
    const snapshot=renderer.get();
    status.textContent='Saving annotations…';renderer.setStatus('Saving…');
    inflight=(async()=>{
      try{
        const result=adapter.saveAnnotations?await adapter.saveAnnotations(submission.id,snapshot,saved):
          await adapter.save(submission.id,{...(saved??{content:null,language:null,strengths:null,priorities:null,nextSteps:null}),annotations:snapshot,released:false},saved);
        if(!stillCurrent())return;
        saved=result??{...saved,annotations:snapshot,released:false};
        annotationDirty=JSON.stringify(renderer.get())!==JSON.stringify(snapshot);
        statusMark(dirty?'Unsaved':'Draft');status.textContent=annotationDirty?'Annotation changes pending…':'Annotations saved. Private draft.';renderer.setStatus(annotationDirty?'Unsaved':'Saved');
      }catch{if(stillCurrent()){annotationDirty=true;status.textContent='Annotations not saved. Use Save draft to retry.';renderer.setStatus('Not saved — retry Save draft');}}
    })();
    await inflight;inflight=null;
    if(annotationDirty&&JSON.stringify(renderer.get())!==JSON.stringify(snapshot))scheduleAnnotations();
  }
  lock(true);
  form.onsubmit=ev=>ev.preventDefault();
  renderer=mountWritingAnnotations(host.querySelector('[data-annotation-host]'),{text:submission.response,editable:false,onChange:scheduleAnnotations});
  if(!adapter)return;
  try{
    const initial=await adapter.get(submission.id);
    if(!stillCurrent())return;
    lock(false);
    if(initial)hydrate(initial);
    lock(Boolean(saved?.released));renderer.setEditable(!saved?.released);
    if(saved?.released)status.textContent='Returned work is read-only.';
  }catch{if(stillCurrent()){lock(true);renderer.setEditable(false);status.textContent='Could not load assessment. Reopen this submission to retry. No changes saved.';}return;}
  const save=async(release)=>{
    if(busy||saved?.released)return;
    const valueAtClick=read();let attemptedReturn=false;busy=true;clearTimeout(timer);lock(true);renderer.setEditable(false);
    try{
      if(inflight)await inflight;
      if(release&&(!saved||dirty||annotationDirty))throw new Error('Save the draft before returning marked work.');
      if(!release&&annotationDirty){await flushAnnotations();if(annotationDirty)throw new Error('Annotations not saved. Try again.');if(!dirty&&!markValid(valueAtClick.content,6))return;}
      const value=validateFormativeAssessment(valueAtClick);
      if(release&&!syntheticAssessment&&!win.confirm('Return this saved marked work to the student? Returned feedback cannot be edited.'))return;
      status.classList.remove('wa-return-error','wa-return-success');
      if(release){attemptedReturn=true;returnButton.textContent='Returning…';status.textContent='Returning marked work…';}
      const result=await adapter.save(submission.id,{...value,annotations:renderer.get(),released:release},saved);
      if(!stillCurrent())return;
      if(release&&!confirmed(result))throw new Error('Return could not be confirmed.');
      saved=result??{...value,annotations:renderer.get(),released:false};dirty=false;annotationDirty=false;renderer.setStatus(release?'Returned':'Saved');
      if(release){paintReturned(saved);status.textContent='Marked work returned successfully.';status.classList.add('wa-return-success');win.setTimeout(()=>{if(stillCurrent())status.textContent='Returned work is read-only.';},5000);}
      else{statusMark('Draft');status.textContent='Draft saved. Not yet visible to the student.';}
    }catch(err){
      // A response can be lost after commit. Re-read the authoritative row before
      // displaying success or allowing another attempt; never invent a timestamp.
      if(attemptedReturn){
        try{const actual=await adapter.get(submission.id);if(stillCurrent()&&confirmed(actual)){hydrate(actual);dirty=false;annotationDirty=false;status.textContent='Marked work returned successfully.';return;}}catch{}
      }
      if(stillCurrent()){status.textContent=attemptedReturn?'Could not confirm return. Your saved draft is preserved. Retry or reopen the submission.':err.message||'Not saved. Try again.';status.classList.toggle('wa-return-error',attemptedReturn);}
    }
    finally{busy=false;if(stillCurrent()){if(!saved?.released)returnButton.textContent='Return marked work';lock(Boolean(saved?.released));renderer.setEditable(!saved?.released);}}
  };
  form.onsubmit=ev=>{ev.preventDefault();void save(false);};
  host.querySelector('[data-release]').onclick=()=>void save(true);
}
