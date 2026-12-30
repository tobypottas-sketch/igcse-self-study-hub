import { escapeHtml as e } from '../views/html.js';
import { RUBRIC, bandFor, countAssessorWords } from '../assessor/view.js';
import { WRITING_APPS } from './submissions.js';
import { mountWritingAnnotations } from './annotations.js';


/** Format recognised exam prompts without changing their stored wording. */
export function renderExamTask(task, appKey) {
  const original=String(task??'');
  const text=original.trim();
  const match=text.match(/^([\s\S]+?[.!?])\s+(Write (?:an? )?(?:email|review|essay)\b[\s\S]*?[.!?])\s+(In your (?:email|review|essay),? you (?:must|should):)\s*([\s\S]+?)\s+(Write (?:about |between )?\d+\s+(?:to|and|–|-)\s*\d+\s+words\.)([\s\S]*)$/i);
  if(!match)return '<div class="wa-original-task">'+e(original)+'</div>';
  const [,context,instruction,intro,body,limit,tail]=match;
  const points=body.split(/\s*;\s*|\n\s*[•-]\s*/).map(p=>p.replace(/^[•-]\s*/,'').trim()).filter(Boolean);
  if(points.length<2)return '<div class="wa-original-task">'+e(original)+'</div>';
  const genre={email_writing:'email',review_writing:'review',essay_writing:'essay'}[appKey];
  const marks=tail.trim()||(genre?'You will receive up to 6 marks for the content of your '+genre+', and up to 9 marks for the language used.':'');
  return '<div class="wa-original-task wa-exam-task"><p>'+e(context)+'</p><p><strong>'+e(instruction)+'</strong></p><p>'+e(intro)+'</p><ul>'+points.map(p=>'<li>'+e(p)+'</li>').join('')+'</ul><p><strong>'+e(limit)+'</strong></p>'+(marks?'<p>'+e(marks)+'</p>':'')+'</div>';
}

export const markValid=(value,max)=>Number.isInteger(value)&&value>=0&&value<=max;
export function validateFormativeAssessment(value) {
  if(!markValid(value.content,6)||!markValid(value.language,9))throw new Error('Select both marks.');
  const fields=['strengths','priorities','nextSteps'];
  if(fields.some(k=>typeof value[k]!=='string'||!value[k].trim()||value[k].length>2000))throw new Error('Complete all three feedback fields.');
  return {content:value.content,language:value.language,total:value.content+value.language,...Object.fromEntries(fields.map(k=>[k,value[k].trim()]))};
}
export async function openTeacherWorkspace(host,{row,submission,className,onBack,onSelect,syntheticAssessment=null,assessment=null}) {
  const adapter=syntheticAssessment??assessment;
  const date=new Date(submission.submitted_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'});
  const bands=(name,max)=>`<fieldset class="wa-mark"><legend>${name} / ${max}</legend><div class="wa-mark-options">${Array.from({length:max+1},(_,i)=>`<label><input type="radio" name="${name.toLowerCase()}" value="${i}"><span>${i}</span></label>`).join('')}</div><p data-band="${name}">Select a mark to see its band.</p><details><summary>Rubric bands</summary>${RUBRIC[name].map(([min,max,desc])=>`<p><strong>${min===max?min:min+'–'+max}</strong> · ${e(desc)}</p>`).join('')}</details></fieldset>`;
  host.innerHTML=`<section class="wa-review"><header class="wa-review-head"><div><button type="button" class="wa-secondary" data-list>← Submissions</button><h1>${e(row.displayName)}</h1><p>${e(className)} · ${e(WRITING_APPS[submission.app_key])} · ${e(date)} (China)</p></div><span class="wa-status wa-status--done">Submitted</span></header><div class="wa-review-grid"><article class="wa-panel wa-reading"><div class="wa-reading-meta"><h2>Original writing</h2><strong>${countAssessorWords(submission.response)} words</strong></div>${row.submissions.length>1?`<label>Submission <select data-version>${row.submissions.map(s=>`<option value="${e(s.id)}" ${s.id===submission.id?'selected':''}>${e(new Date(s.submitted_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'}))}</option>`).join('')}</select></label>`:''}<h3>Task</h3>${renderExamTask(submission.task,submission.app_key)}<h3>Response</h3><div class="wa-original-response" data-annotation-host></div></article><aside class="wa-panel wa-marking"><div class="wa-reading-meta"><h2>Teacher assessment</h2><strong data-mark-status>Unmarked</strong></div><p class="wa-mark-note">Cambridge IGCSE ESL 0511 · Rubric summaries</p><form autocomplete="off">${bands('Content',6)}${bands('Language',9)}<div class="wa-total"><span>Total</span><output data-total>— / 15</output></div><h3>Teacher feedback</h3><label>Strengths<textarea name="strengths" rows="2" maxlength="2000"></textarea></label><label>Priorities for improvement<textarea name="priorities" rows="2" maxlength="2000"></textarea></label><label>Actionable next steps<textarea name="nextSteps" rows="2" maxlength="2000"></textarea></label>${adapter?'<div class="wa-form-actions"><button class="wa-primary" type="submit">Save draft</button><button class="wa-secondary" type="button" data-release>Release feedback</button></div>':'<p class="wa-gate-note" role="status">Teacher feedback is unavailable. Your original submission is safe.</p>'}<p role="status" data-save-status></p></form></aside></div></section>`;
  host.querySelector('h1').focus();
  const form=host.querySelector('form'), status=host.querySelector('[data-save-status]');
  const read=()=>{const f=new FormData(form);return {content:f.has('content')?Number(f.get('content')):null,language:f.has('language')?Number(f.get('language')):null,strengths:f.get('strengths'),priorities:f.get('priorities'),nextSteps:f.get('nextSteps')};};
  function update(){const v=read();for(const name of ['Content','Language']){const band=bandFor(name,v[name.toLowerCase()]);host.querySelector('[data-band="'+name+'"]').textContent=band?band[2]:'Select a mark to see its band.';}host.querySelector('[data-total]').textContent=markValid(v.content,6)&&markValid(v.language,9)?(v.content+v.language)+' / 15':'— / 15';}
  form.addEventListener('change',update);
  let saved=null,busy=false,dirty=false,annotationDirty=false,timer=null,inflight=null,renderer=null;
  const win=host.ownerDocument.defaultView;
  const stillCurrent=()=>form.isConnected&&host.contains(form);
  const statusMark=value=>host.querySelector('[data-mark-status]').textContent=value;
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
    if(initial){for(const [k,v] of Object.entries(initial)){const input=form.elements.namedItem(k);if(input&&v!==null&&v!==undefined)input.value=v;}saved=initial;renderer.set(initial.annotations??[]);statusMark(initial.released?'Released':'Draft');update();}
    lock(Boolean(saved?.released));renderer.setEditable(!saved?.released);
    if(saved?.released)status.textContent='Feedback released. This assessment is read-only.';
  }catch{if(stillCurrent())status.textContent='Could not load assessment. Reopen this submission to retry. No changes saved.';return;}
  const save=async(release)=>{
    if(busy||saved?.released)return;
    const valueAtClick=read();busy=true;clearTimeout(timer);lock(true);renderer.setEditable(false);
    try{
      if(inflight)await inflight;
      if(release&&(!saved||dirty||annotationDirty))throw new Error('Save the draft before releasing feedback.');
      if(!release&&annotationDirty){await flushAnnotations();if(annotationDirty)throw new Error('Annotations not saved. Try again.');if(!dirty&&!markValid(valueAtClick.content,6))return;}
      const value=validateFormativeAssessment(valueAtClick);
      if(release&&!syntheticAssessment&&!win.confirm('Release this saved feedback to the student? Released feedback cannot be edited.'))return;
      const result=await adapter.save(submission.id,{...value,annotations:renderer.get(),released:release},saved);
      if(!stillCurrent())return;
      saved=result??{...value,annotations:renderer.get(),released:release};dirty=false;annotationDirty=false;renderer.setStatus(release?'Released':'Saved');
      statusMark(release?'Released':'Draft');
      status.textContent=syntheticAssessment?(release?'Synthetic feedback released.':'Synthetic draft saved.'):(release?'Feedback released to the student.':'Draft saved. Not yet visible to the student.');
    }catch(err){if(stillCurrent())status.textContent=err.message||'Not saved. Try again.';}
    finally{busy=false;if(stillCurrent()){lock(Boolean(saved?.released));renderer.setEditable(!saved?.released);}}
  };
  form.onsubmit=ev=>{ev.preventDefault();void save(false);};
  host.querySelector('[data-release]').onclick=()=>void save(true);
}
