import {escapeHtml as h} from '../views/html.js';
const paths={meaning:'Meaning',context:'Context',word_families:'Word Families',paraphrasing:'Paraphrasing',precision_use:'Precision & Use',spelling_recall:'Spelling & Recall'};
const actions={meaning:'Revisit meanings with fresh examples.',context:'Choose words in unfamiliar sentence contexts.',word_families:'Practise deriving the correct word form.',paraphrasing:'Model equivalent phrases, then check a fresh paraphrase without word substitution.',precision_use:'Contrast confusable words in new sentences.',spelling_recall:'Check typed recall without clues.'};
const groups=[['foundation','Foundation','Reteach and model the specific difficulty.'],['consolidation','Consolidation','Practise with varied examples and feedback.'],['extension','Extension','Apply the vocabulary in a new context.'],['insufficient','Insufficient evidence','Collect fresh first responses before grouping.']];
const pct=(n,d)=>d?Math.round(100*n/d)+'%':'—';
export function classIntelligenceKey(actor,state){
 return JSON.stringify([actor,state.scope,state.classId,state.period?.start,state.period?.end,state.period?.asOf]);
}
export function renderClassIntelligence(group,data){
 const header='<h2>Class learning priorities</h2><p class="sp-muted">Current class membership · selected period · first responses without presented support</p>';
 const wrap=body=>'<section class="sp-card sp-focus-summary" data-class-intelligence>'+header+body+'</section>';
 if(!data)return wrap('<p role="status">Loading class learning evidence…</p>');
 if(data.error||data.evidenceContract!=='phase3b-v1'||data.classId!==group.classId)return wrap('<p role="alert">Class learning evidence unavailable. Engagement statistics are unchanged.</p><button class="sp-button" data-action="sp-class-intelligence-retry">Retry evidence</button>');
 const names=new Map(group.students.map(s=>[s.studentId,s.displayName??'Student']));
 const eligible=data.eligibleStudents??[];
 if(eligible.some(id=>!names.has(id)))return wrap('<p role="alert">Class membership has changed. Refresh the report to review current evidence.</p>');
 const n=eligible.length,allowed=new Set(eligible);
 const list=ids=>ids.filter(id=>allowed.has(id)).sort((a,b)=>names.get(a).localeCompare(names.get(b))||a.localeCompare(b)).map(id=>'<li><label><input type="checkbox" data-class-evidence-selection value="'+h(id)+'" aria-label="Select '+h(names.get(id))+'"></label> <button type="button" class="sp-ci-student" data-action="sp-student" data-student-id="'+h(id)+'">'+h(names.get(id))+'</button></li>').join('')||'<li>No students in this group.</li>';
 const rows=(data.paths??[]).filter(r=>paths[r.pathway_id]);
 const row=(r,index)=>{
  const known=new Set([...r.foundation,...r.consolidation,...r.extension]);
  const targets=(data.targets??[]).filter(t=>t.unit_number===r.unit_number&&t.pathway_id===r.pathway_id);
  const shared=r.affected>=2;
  const targetRow=t=>'<details class="sp-ci-target"><summary><strong>'+h(t.term)+'</strong><span>'+h(t.affected)+' / '+h(t.sufficient)+' affected</span><span>'+pct(t.affected,t.sufficient)+'</span><small>'+h(t.sufficient)+' / '+n+' covered</small></summary><ul class="sp-ci-students">'+list(t.students)+'</ul></details>';
  return '<article class="sp-ci-priority" data-ci-unit="'+h(r.unit_number)+'" data-ci-path="'+h(r.pathway_id)+'" data-ci-shared="'+shared+'" data-ci-affected="'+h(r.affected)+'" data-ci-index="'+index+'"><div class="sp-ci-header"><span class="sp-ci-path"><strong>Unit '+h(r.unit_number)+' · '+h(paths[r.pathway_id])+'</strong><small>'+(shared?'Shared weakness':r.affected?'Individual follow-up':'No shared weakness')+'</small></span><span class="sp-ci-affected"><strong>'+h(r.affected)+' / '+h(r.sufficient)+'</strong> affected<small>'+pct(r.affected,r.sufficient)+' of evidenced students</small></span><span class="sp-ci-coverage"><span class="sp-track"><span style="width:'+ (n?100*r.sufficient/n:0)+'%"></span></span><small>'+h(r.sufficient)+' / '+n+' eligible covered</small></span><div class="sp-ci-action"><button type="button" class="sp-button sp-ci-primary" data-action="sp-ci-homework" data-ci-recommend="'+r.foundation.length+'"'+(r.foundation.length?'':' disabled')+'>Prepare homework</button><small data-ci-handoff>'+(r.foundation.length?r.foundation.length+' recommended':'Select students to prepare')+'</small></div></div><details class="sp-ci-evidence" name="sp-ci-priority"><summary>Review groups &amp; vocabulary</summary>'+
   '<div class="sp-ci-detail"><div class="sp-ci-focus"><h3>Classroom focus</h3><p>'+h(actions[r.pathway_id])+' Collect fresh first responses to check understanding.</p><p class="sp-muted">Pooled practice accuracy: '+pct(r.pooled_correct,r.pooled_known)+' ('+h(r.pooled_correct)+' / '+h(r.pooled_known)+'); equal-student accuracy among sufficiently evidenced: '+(r.sufficient?pct(r.student_weighted_accuracy,1):'—')+'. '+h(r.observed)+' students with recorded eligible opportunities.</p></div>'+
   '<div class="sp-ci-review"><strong>Classroom review list</strong><p data-ci-selection role="status">No students selected.</p><p class="sp-muted">Use the recommended group, or select individual students below to customise the recipients.</p><button type="button" class="sp-button" data-ci-clear disabled>Clear selection</button></div><h3>Recommended practice groups</h3><div class="sp-ci-group-grid">'+groups.map(([key,label,description])=>{const ids=key==='insufficient'?eligible.filter(id=>!known.has(id)):r[key];return '<details class="sp-ci-group is-'+key+'"><summary><strong>'+label+' · '+ids.length+'</strong><small>'+description+'</small><span class="sp-ci-review-group">Review group</span></summary><ul class="sp-ci-students">'+list(ids)+'</ul>'+(ids.length&&key!=='insufficient'?'<div class="sp-ci-group-action"><button type="button" class="sp-button" data-action="sp-ci-homework" data-ci-prepare-group="'+key+'">Prepare group homework</button></div>':'')+'</details>';}).join('')+'</div>'+
   '<h3>Vocabulary targets requiring follow-up</h3>'+(targets.length?'<div class="sp-ci-targets">'+targets.slice(0,5).map(targetRow).join('')+(targets.length>5?'<details class="sp-ci-more"><summary>Show '+(targets.length-5)+' more targets</summary>'+targets.slice(5).map(targetRow).join('')+'</details>':'')+'</div>':'<p class="sp-muted">No recurring target errors meet the evidence rule.</p>')+
   '</div></details></article>';
 };
 const coverage='<p class="sp-ci-overall"><strong>'+h(data.studentsWithEvidence)+' / '+n+'</strong> eligible students have sufficient evidence for at least one unit/pathway. '+h(data.studentsWithOpportunities??data.studentsWithEvidence)+' have recorded qualifying opportunities. '+(group.enrolled>n?h(group.enrolled-n)+' roster members excluded from current teaching evidence.':'')+'</p>';
 const rules='<details class="sp-ci-rules"><summary>Evidence and group rules</summary><p>At least 10 scored first-response opportunities and 80% known-score coverage per student and unit/pathway. Foundation: below 60% or recurring target errors (at least 3 scored opportunities and errors in 2 separate sessions). Consolidation: 60–79% without recurring errors; Extension: at least 80% without recurring errors. No quotas or fixed ability labels. Up to 20 recurring targets per unit/pathway are displayed. Pooled accuracy weights recorded opportunities; equal-student accuracy weights each sufficiently evidenced student once. Practice is not independent attainment or retention.</p></details>';
 if(!rows.length)return wrap(coverage+'<p>No qualifying practice opportunities. Collect first responses before identifying weaknesses.</p>'+rules);
 const shared=rows.filter(r=>r.affected>=2);
 const sorted=[...rows].sort((a,b)=>b.affected-a.affected||b.sufficient-a.sufficient);
 const options=(items,selected)=>items.map(([key,label])=>'<option '+(key===selected?'selected ':'')+'value="'+h(key)+'">'+h(label)+'</option>').join('');
 return wrap(coverage+'<div class="sp-ci-filters"><label>Unit<select data-ci-filter="unit">'+options([['all','All units'],...[...new Set(rows.map(r=>r.unit_number))].sort((a,b)=>a-b).map(n=>[n,'Unit '+n])])+'</select></label><label>Pathway<select data-ci-filter="path">'+options([['all','All pathways'],...Object.entries(paths)])+'</select></label><label>Evidence<select data-ci-filter="shared">'+options([['true','Shared weaknesses ('+shared.length+')'],['all','All unit/pathway evidence ('+rows.length+')'],['false','Other evidence']],shared.length?'true':'all')+'</select></label></div>'+
  '<div class="sp-ci-priorities">'+sorted.map((r,i)=>row(r,i).replace('<article class="sp-ci-priority"','<article '+(shared.length&&r.affected<2?'hidden ':'')+'class="sp-ci-priority"')).join('')+'</div><p data-ci-empty role="status" hidden>No evidence matches these filters.</p>'+(!shared.length?'<p>No shared weakness meets the evidence rule. Review individual follow-up or gather more evidence.</p>':'')+rules);
}

// All controls operate on the authorised, in-memory report. No new requests or assignments.
export function handleClassIntelligenceControl(event){
 const updateSelection=priority=>{
  const selected=new Map();
  for(const input of priority.querySelectorAll('[data-class-evidence-selection]:checked'))selected.set(input.value,input.getAttribute('aria-label').slice(7));
  priority.querySelector('[data-ci-selection]').textContent=selected.size?selected.size+' selected: '+[...selected.values()].sort((a,b)=>a.localeCompare(b)).join(', '):'No students selected.';
  priority.querySelector('[data-ci-clear]').disabled=!selected.size;
  const primary=priority.querySelector('[data-ci-recommend]');
  primary.disabled=!selected.size&&!Number(primary.dataset.ciRecommend);
  priority.querySelector('[data-ci-handoff]').textContent=selected.size?selected.size+' selected':Number(primary.dataset.ciRecommend)?primary.dataset.ciRecommend+' recommended':'Select students to prepare';
 };
 if(event.type==='change'){
  const target=event.target,panel=target?.closest?.('[data-class-intelligence]');
  if(!panel)return false;
  if(target.matches('[data-ci-filter]')){
   const value=key=>panel.querySelector('[data-ci-filter="'+key+'"]').value;
   let count=0;
   for(const row of panel.querySelectorAll('.sp-ci-priority')){
    row.hidden=!['unit','path','shared'].every(key=>value(key)==='all'||row.dataset['ci'+key[0].toUpperCase()+key.slice(1)]===value(key));
    if(row.hidden)row.querySelector('.sp-ci-evidence').open=false;else count++;
   }
   panel.querySelector('[data-ci-empty]').hidden=count>0;
  }else if(target.matches('[data-class-evidence-selection]')){
   const priority=target.closest('.sp-ci-priority');
   for(const input of priority.querySelectorAll('[data-class-evidence-selection]'))if(input.value===target.value)input.checked=target.checked;
   updateSelection(priority);
  }else return false;
  return true;
 }
 if(event.type==='click'){
  const clear=event.target?.closest?.('[data-ci-clear]');
  if(!clear)return false;
  const priority=clear.closest('.sp-ci-priority');
  for(const input of priority.querySelectorAll('[data-class-evidence-selection]'))input.checked=false;
  updateSelection(priority);
  return true;
 }
 return false;
}
