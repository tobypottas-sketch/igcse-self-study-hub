import { escapeHtml as e } from '../views/html.js';
import { RUBRIC, bandFor, countAssessorWords } from '../assessor/view.js';
import { WRITING_APPS } from './submissions.js';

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
  host.innerHTML=`<section class="wa-review"><header class="wa-review-head"><div><button type="button" class="wa-secondary" data-list>← Submissions</button><h1>${e(row.displayName)}</h1><p>${e(className)} · ${e(WRITING_APPS[submission.app_key])} · ${e(date)} (China)</p></div><span class="wa-status wa-status--done">Submitted</span></header><div class="wa-review-grid"><article class="wa-panel wa-reading"><div class="wa-reading-meta"><h2>Original writing</h2><strong>${countAssessorWords(submission.response)} words</strong></div>${row.submissions.length>1?`<label>Submission <select data-version>${row.submissions.map(s=>`<option value="${e(s.id)}" ${s.id===submission.id?'selected':''}>${e(new Date(s.submitted_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'}))}</option>`).join('')}</select></label>`:''}<h3>Task</h3><p class="wa-original-task">${e(submission.task)}</p><h3>Response</h3><div class="wa-original-response">${e(submission.response)}</div></article><aside class="wa-panel wa-marking"><div class="wa-reading-meta"><h2>Teacher assessment</h2><strong data-mark-status>Unmarked</strong></div><p class="wa-mark-note">Cambridge IGCSE ESL 0511 · Rubric summaries</p><form autocomplete="off">${bands('Content',6)}${bands('Language',9)}<div class="wa-total"><span>Total</span><output data-total>— / 15</output></div><h3>Teacher feedback</h3><label>Strengths<textarea name="strengths" rows="2" maxlength="2000"></textarea></label><label>Priorities for improvement<textarea name="priorities" rows="2" maxlength="2000"></textarea></label><label>Actionable next steps<textarea name="nextSteps" rows="2" maxlength="2000"></textarea></label>${adapter?'<div class="wa-form-actions"><button class="wa-primary" type="submit">Save draft</button><button class="wa-secondary" type="button" data-release>Release feedback</button></div>':'<p class="wa-gate-note" role="status">Teacher feedback is unavailable. Your original submission is safe.</p>'}<p role="status" data-save-status></p></form></aside></div></section>`;
  host.querySelector('h1').focus();
  const form=host.querySelector('form'), status=host.querySelector('[data-save-status]');
  const read=()=>{const f=new FormData(form);return {content:f.has('content')?Number(f.get('content')):null,language:f.has('language')?Number(f.get('language')):null,strengths:f.get('strengths'),priorities:f.get('priorities'),nextSteps:f.get('nextSteps')};};
  function update(){const v=read();for(const name of ['Content','Language']){const band=bandFor(name,v[name.toLowerCase()]);host.querySelector('[data-band="'+name+'"]').textContent=band?band[2]:'Select a mark to see its band.';}host.querySelector('[data-total]').textContent=markValid(v.content,6)&&markValid(v.language,9)?(v.content+v.language)+' / 15':'— / 15';}
  form.addEventListener('change',update);
  let saved=null,busy=false,dirty=false;
  form.addEventListener('input',()=>{dirty=true;host.querySelector('[data-mark-status]').textContent='Unsaved';});
  const leave=fn=>{if(busy)return;if(!dirty||host.ownerDocument.defaultView.confirm('Discard unsaved marking?'))fn();};
  host.querySelector('[data-list]').onclick=()=>leave(onBack);
  const versions=host.querySelector('[data-version]');if(versions)versions.onchange=()=>{const value=versions.value;versions.value=submission.id;leave(()=>onSelect(value));};
  const controls=()=>[...form.querySelectorAll('input,textarea,button')];
  const lock=value=>controls().forEach(input=>input.disabled=value);
  lock(true);
  form.onsubmit=ev=>ev.preventDefault();
  if(!adapter){form.addEventListener('submit',event=>event.preventDefault());return;}
  const stillCurrent=()=>form.isConnected&&host.contains(form);
  try{
    const initial=await adapter.get(submission.id);
    if(!stillCurrent())return;
    lock(false);
    if(initial){for(const [k,v] of Object.entries(initial)){const input=form.elements.namedItem(k);if(input)input.value=v;}saved=initial;host.querySelector('[data-mark-status]').textContent=initial.released?'Released':'Draft';update();}
    lock(Boolean(saved?.released));
    if(saved?.released)status.textContent='Feedback released. This assessment is read-only.';
  }catch{if(stillCurrent())status.textContent='Could not load assessment. Reopen this submission to retry. No changes saved.';return;}
  const save=async(release)=>{
    if(busy||saved?.released)return;
    try{
      const value=validateFormativeAssessment(read());
      if(release&&(!saved||dirty))throw new Error('Save the draft before releasing feedback.');
      if(release&&!syntheticAssessment&&!host.ownerDocument.defaultView.confirm('Release this saved feedback to the student? Released feedback cannot be edited.'))return;
      busy=true;lock(true);
      const result=await adapter.save(submission.id,{...value,released:release},saved);
      if(!stillCurrent())return;
      saved=result??{...value,released:release};dirty=false;
      host.querySelector('[data-mark-status]').textContent=release?'Released':'Draft';
      status.textContent=syntheticAssessment?(release?'Synthetic feedback released.':'Synthetic draft saved.'):(release?'Feedback released to the student.':'Draft saved. Not yet visible to the student.');
    }catch(err){if(stillCurrent())status.textContent=err.message||'Not saved. Try again.';}
    finally{busy=false;if(stillCurrent())lock(Boolean(saved?.released));}
  };
  form.onsubmit=ev=>{ev.preventDefault();void save(false);};
  host.querySelector('[data-release]').onclick=()=>void save(true);
}
