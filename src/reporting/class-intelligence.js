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
 const list=ids=>ids.filter(id=>allowed.has(id)).sort((a,b)=>names.get(a).localeCompare(names.get(b))||a.localeCompare(b)).map(id=>'<li><label><input type="checkbox" data-class-evidence-selection> <span class="sp-muted">Select</span></label> <button type="button" class="sp-button" data-action="sp-student" data-student-id="'+h(id)+'">'+h(names.get(id))+'</button></li>').join('')||'<li>No students in this group.</li>';
 const rows=(data.paths??[]).filter(r=>paths[r.pathway_id]);
 const row=r=>{
  const known=new Set([...r.foundation,...r.consolidation,...r.extension]);
  const targets=(data.targets??[]).filter(t=>t.unit_number===r.unit_number&&t.pathway_id===r.pathway_id);
  const shared=r.affected>=2;
  return '<details class="sp-card"><summary><strong>Unit '+h(r.unit_number)+' · '+h(paths[r.pathway_id])+'</strong> — '+h(r.affected)+' affected / '+h(r.sufficient)+' sufficiently evidenced / '+n+' eligible'+(shared?' · shared weakness':'')+'</summary>'+
   '<p>'+h(actions[r.pathway_id])+' Collect fresh first responses to check understanding.</p>'+
   '<p class="sp-muted">Pooled practice accuracy: '+pct(r.pooled_correct,r.pooled_known)+' ('+h(r.pooled_correct)+' / '+h(r.pooled_known)+'); equal-student accuracy among sufficiently evidenced: '+(r.sufficient?pct(r.student_weighted_accuracy,1):'—')+'. '+h(r.observed)+' students with recorded eligible opportunities.</p>'+
   '<h3>Flexible practice groups</h3><p class="sp-muted">Review and select students for this specific unit/pathway. Selections are local only and do not assign work.</p>'+
   groups.map(([key,label,description])=>{const ids=key==='insufficient'?eligible.filter(id=>!known.has(id)):r[key];return '<details><summary>'+label+' · '+ids.length+'</summary><p>'+description+'</p><ul class="sp-insight-list">'+list(ids)+'</ul></details>';}).join('')+
   '<h3>Vocabulary targets requiring follow-up</h3>'+(targets.length?targets.map(t=>'<details><summary>'+h(t.term)+' — '+h(t.affected)+' affected / '+h(t.sufficient)+' with target evidence / '+n+' eligible</summary><ul class="sp-insight-list">'+list(t.students)+'</ul></details>').join(''):'<p class="sp-muted">No recurring target errors meet the evidence rule.</p>')+'</details>';
 };
 const coverage='<p><strong>'+h(data.studentsWithEvidence)+' / '+n+'</strong> eligible students have sufficient evidence for at least one unit/pathway. '+h(data.studentsWithOpportunities??data.studentsWithEvidence)+' have recorded qualifying opportunities. '+(group.enrolled>n?h(group.enrolled-n)+' roster members excluded from current teaching evidence.':'')+'</p>';
 const rules='<details><summary>Evidence and group rules</summary><p>At least 10 scored first-response opportunities and 80% known-score coverage per student and unit/pathway. Foundation: below 60% or recurring target errors (at least 3 scored opportunities and errors in 2 separate sessions). Consolidation: 60–79% without recurring errors; Extension: at least 80% without recurring errors. No quotas or fixed ability labels. Up to 20 recurring targets per unit/pathway are displayed. Pooled accuracy weights recorded opportunities; equal-student accuracy weights each sufficiently evidenced student once. Practice is not independent attainment or retention.</p></details>';
 if(!rows.length)return wrap(coverage+'<p>No qualifying practice opportunities. Collect first responses before identifying weaknesses.</p>'+rules);
 const shared=rows.filter(r=>r.affected>=2);
 const other=rows.filter(r=>r.affected<2);
 return wrap(coverage+(shared.length?'<div class="sp-insight-grid">'+shared.map(row).join('')+'</div>':'<p>No shared weakness meets the evidence rule. Review individual follow-up or gather more evidence.</p>')+
  (other.length?'<details><summary>Other unit/pathway evidence ('+other.length+')</summary><div class="sp-insight-grid">'+other.map(row).join('')+'</div></details>':'')+rules);
}
