// Independent evidence only. Server caller must supply authorised, immutable,
// released supervised attempts; never ordinary Hub practice or synthetic data.
const families = ['spelling', 'meaning', 'context'];
const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
const percent = (n,d) => d ? 100*n/d : null;
export function summarizeSupervisedImpact({cohort,forms,attempts}) {
  if (!Array.isArray(cohort) || !Array.isArray(forms) || !Array.isArray(attempts)) throw new Error('INVALID_REPORT');
  const students = new Set(cohort);
  if (students.size !== cohort.length || cohort.some(x=>typeof x!=='string'||!x)) throw new Error('INVALID_COHORT');
  const ids = new Set();
  for (const form of forms) {
    if (!form?.id || ids.has(form.id) || !['baseline','followup','immediate','delayed'].includes(form.phase) ||
      typeof form.benchmark !== 'string' || !form.benchmark || !Number.isInteger(form.total) || form.total<1 || form.total>100) throw new Error('INVALID_FORM');
    if(form.eligibleIds!==undefined && (!Array.isArray(form.eligibleIds)||new Set(form.eligibleIds).size!==form.eligibleIds.length||form.eligibleIds.some(id=>!students.has(id))))throw new Error('INVALID_ELIGIBILITY');
    ids.add(form.id);
  }
  const byForm = new Map(forms.map(f=>[f.id,new Map()]));
  for (const a of attempts) {
    const map = byForm.get(a?.formId);
    const form = forms.find(f=>f.id===a?.formId);
    if (!map || !students.has(a.studentId) || (form.eligibleIds && !form.eligibleIds.includes(a.studentId)) || map.has(a.studentId) || a.source!=='supervised' || a.released!==true ||
        !['submitted','incomplete','not_started'].includes(a.status)) throw new Error('INVALID_ATTEMPT');
    if (a.status==='submitted') {
      if (a.total!==form.total || !Number.isInteger(a.score) || a.score<0 || a.score>a.total ||
          !Array.isArray(a.items) || a.items.length!==a.total || a.items.some(i=>!families.includes(i.type)||typeof i.correct!=='boolean') ||
          a.items.filter(i=>i.correct).length!==a.score) throw new Error('INVALID_RESULT');
    } else if (a.score!=null || a.total!=null || a.items!=null) throw new Error('INVALID_MISSING_RESULT');
    map.set(a.studentId,a);
  }
  function report(form) {
    const rows=[...byForm.get(form.id).values()];
    const complete=rows.filter(a=>a.status==='submitted');
    const breakdown=Object.fromEntries(families.map(type=>{
      const items=complete.flatMap(a=>a.items).filter(i=>i.type===type);
      const correct=items.filter(i=>i.correct).length;
      return [type,{correct,total:items.length,accuracy:percent(correct,items.length)}];
    }));
    const eligible=form.eligibleIds?.length??students.size;
    return {id:form.id,phase:form.phase,eligible,completed:complete.length,
      incomplete:rows.filter(a=>a.status==='incomplete').length,
      notStarted:eligible-complete.length-rows.filter(a=>a.status==='incomplete').length,
      average:mean(complete.map(a=>percent(a.score,a.total))),breakdown};
  }
  function compare(baseline,followup) {
    if(baseline.benchmark!==followup.benchmark) return null;
    const paired=[];
    const baselineCohort=baseline.eligibleIds??cohort;
    const n=baselineCohort.length;
    for(const id of baselineCohort){
      const a=byForm.get(baseline.id).get(id),b=byForm.get(followup.id).get(id);
      if(a?.status==='submitted'&&b?.status==='submitted') paired.push([percent(a.score,a.total),percent(b.score,b.total)]);
    }
    const differences=paired.map(([a,b])=>b-a);
    return {baselineId:baseline.id,followupId:followup.id,phase:followup.phase,
      paired:paired.length,missing:n-paired.length,baselineAverage:mean(paired.map(p=>p[0])),
      followupAverage:mean(paired.map(p=>p[1])),changePercentagePoints:mean(differences),
      // Worst/best-case bounds on full-cohort mean change, not a confidence interval.
      missingSensitivity:n?{
        lower:(differences.reduce((a,b)=>a+b,0)-100*(n-paired.length))/n,
        upper:(differences.reduce((a,b)=>a+b,0)+100*(n-paired.length))/n
      }:null};
  }
  return {forms:forms.map(report),comparisons:forms.filter(f=>f.phase==='baseline').flatMap(b=>
    forms.filter(f=>f.phase!=='baseline').map(f=>compare(b,f)).filter(Boolean)),
    limitations:['Paired descriptive changes do not establish causation.',
      'Missing outcomes are not zero. Sensitivity bounds are worst/best cases, not confidence intervals.',
      'Benchmark equivalence requires teacher moderation; observed external exposure is unknown.']};
}
