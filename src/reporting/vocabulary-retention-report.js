// Stage 5 reporting view. Mount only after pilot approval; never mix with usage/XP.
const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const count=n=>Number.isSafeInteger(Number(n))&&Number(n)>=0?Number(n):0;
export function recallLabel(correct,total){
 const n=count(total),c=count(correct);
 return n===0?'Insufficient evidence':Math.round(Math.min(c,n)/n*100)+'% ('+Math.min(c,n)+'/'+n+')';
}
const intervals=['Under 1 day','1–2 days','3–6 days','7–13 days','14–27 days','28–55 days','56+ days'];
export function renderVocabularyRetentionReport(root,data){
 if(!data||!Array.isArray(data.students)){root.innerHTML='<p role="alert">Vocabulary retention report unavailable.</p>';return;}
 const rows=(values,render,empty)=>values.length?values.map(render).join(''):'<tr><td colspan="4">'+escape(empty)+'</td></tr>';
 root.innerHTML='<section class="sp-shell"><h2>Vocabulary retention</h2><p>Independent first-response typed recall. Observed intervals only; exposure outside the Hub is unknown. These results do not establish causal impact or overall mastery.</p>'+
 '<div class="sp-warm-tabs"><strong>Eligible '+count(data.eligible)+' / '+count(data.cohort)+'</strong> · <strong>Participating '+count(data.participating)+' / '+count(data.eligible)+'</strong> · <strong>Recall '+escape(recallLabel(data.correct,data.attempts))+'</strong></div>'+
 '<h3>Individual students</h3><table><thead><tr><th>Student</th><th>Pilot</th><th>Allocated opportunities</th><th>Recall accuracy</th></tr></thead><tbody>'+
 rows(data.students,s=>'<tr><td>'+escape(s.display_name)+'</td><td>'+(s.eligible?'Eligible':'Not eligible')+'</td><td>'+count(s.allocated)+'</td><td>'+escape(recallLabel(s.correct,s.attempts))+'</td></tr>','No students in scope')+'</tbody></table>'+
 '<h3>Recall by observed exposure interval</h3><table><thead><tr><th>Interval</th><th>Recall accuracy</th></tr></thead><tbody>'+
 intervals.map((label,bucket)=>{const row=data.intervals?.find(r=>r.bucket===bucket);return '<tr><td>'+escape(label)+'</td><td>'+escape(recallLabel(row?.correct,row?.attempts))+'</td></tr>';}).join('')+'</tbody></table>'+
 '<h3>Vocabulary requiring reinforcement</h3><table><thead><tr><th>Word</th><th>Sense</th><th>Failed / attempted</th><th>Students</th></tr></thead><tbody>'+
 rows(data.reinforcement??[],r=>'<tr><td>'+escape(r.term)+'</td><td>'+escape(r.sense_id)+'</td><td>'+count(r.failures)+' / '+count(r.attempts)+'</td><td>'+count(r.students)+'</td></tr>','No failed recall recorded')+'</tbody></table>'+
 '<h3>Class trend</h3><table><thead><tr><th>Week beginning (China)</th><th>Recall accuracy</th></tr></thead><tbody>'+
 rows(data.trends??[],r=>'<tr><td>'+escape(r.week_start)+'</td><td>'+escape(recallLabel(r.correct,r.attempts))+'</td></tr>','Insufficient evidence')+'</tbody></table></section>';
}
export async function loadVocabularyRetentionReport(client,{classId,start,end,assignedOnly=true}){
 const {data,error}=await client.rpc('vocabulary_retention_class_report',{p_class:classId,p_start:start,p_end:end,p_assigned_only:assignedOnly});
 if(error)throw Error('Vocabulary retention report unavailable');
 return data;
}
