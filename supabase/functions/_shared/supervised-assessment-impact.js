// Independent evidence only. Server caller must supply authorised, immutable,
// released supervised attempts; never ordinary Hub practice or synthetic data.
const families = ['spelling', 'meaning', 'context'];
const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
const percent = (n,d) => d ? 100*n/d : null;
function interval(values){
 if(values.length<2)return null;
 const m=mean(values),df=values.length-1;
 const t=[0,12.706,4.303,3.182,2.776,2.571,2.447,2.365,2.306,2.262,2.228,2.201,2.179,2.160,2.145,2.131,2.120,2.110,2.101,2.093,2.086,2.080,2.074,2.069,2.064,2.060,2.056,2.052,2.048,2.045,2.042];
 const se=Math.sqrt(values.reduce((a,v)=>a+(v-m)**2,0)/df/values.length);
 const radius=(t[df]??2.042)*se;
 return {lower:m-radius,upper:m+radius,method:'Paired student-level t interval (descriptive)'};
}
const usageMap=rows=>new Map(rows.map(r=>[r.studentId,r.practiceDays]));
// Descriptive baseline-adjusted OLS: follow-up score ~ baseline + observed days.
// No estimate for an underidentified model or a tiny sample.
function adjustedUsage(pairs,exposure){
 const data=pairs.filter(p=>Number.isInteger(exposure.get(p[2]))&&exposure.get(p[2])>=0).map(p=>[p[0],exposure.get(p[2]),p[1]]);
 if(data.length<5)return null;
 const means=[0,1,2].map(i=>mean(data.map(v=>v[i])));
 let xx=0,zz=0,xz=0,xy=0,zy=0;
 for(const row of data){const [x,z,y]=row.map((v,i)=>v-means[i]);xx+=x*x;zz+=z*z;xz+=x*z;xy+=x*y;zy+=z*y;}
 const det=xx*zz-xz*xz;
 if(det<=1e-9||!Number.isFinite(det))return null;
 return {n:data.length,percentagePointsPerObservedDay:(xx*zy-xz*xy)/det,method:'Descriptive OLS follow-up score adjusted for baseline; not causal'};
}

export function summarizeSupervisedImpact({cohort,forms,attempts,usage=[],retention=[]}) {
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
    const paired=[];const exposure=usageMap(usage);
    const baselineCohort=baseline.eligibleIds??cohort;
    const followupCohort=followup.eligibleIds??cohort;
    const baselineIds=new Set(baselineCohort),followupIds=new Set(followupCohort);
    const excluded={notEligibleAtFollowup:0,baselineIncomplete:0,baselineNotStarted:0,followupIncomplete:0,followupNotStarted:0};
    const distribution={improved:0,unchanged:0,declined:0};
    const baselineMarks=[],followupMarks=[];
    const n=baselineCohort.length;
    for(const id of baselineCohort){
      const a=byForm.get(baseline.id).get(id),b=byForm.get(followup.id).get(id);
      // Mutually exclusive exclusions within the original eligible cohort. A
      // transfer/eligibility change takes precedence; missing scores are not zeros.
      if(!followupIds.has(id)){excluded.notEligibleAtFollowup++;continue;}
      if(a?.status!=='submitted'){excluded[a?.status==='incomplete'?'baselineIncomplete':'baselineNotStarted']++;continue;}
      if(b?.status!=='submitted'){excluded[b?.status==='incomplete'?'followupIncomplete':'followupNotStarted']++;continue;}
      paired.push([percent(a.score,a.total),percent(b.score,b.total),id]);
      baselineMarks.push(a.score);followupMarks.push(b.score);
      const sign=Math.sign(b.score*a.total-a.score*b.total);
      distribution[sign>0?'improved':sign<0?'declined':'unchanged']++;
    }
    const differences=paired.map(([a,b])=>b-a);
    const bands=[['lower',0,40],['middle',40,70],['higher',70,101]].map(([name,lo,hi])=>{
      const group=paired.filter(p=>p[0]>=lo&&p[0]<hi);
      return {name,n:group.length,baseline:mean(group.map(p=>p[0])),final:mean(group.map(p=>p[1])),change:mean(group.map(p=>p[1]-p[0]))};
    });
    const usageGroups=[['0 observed days',0,1],['1–4 observed days',1,5],['5+ observed days',5,Infinity]].map(([name,lo,hi])=>{
      const group=paired.filter(p=>Number.isInteger(exposure.get(p[2]))&&exposure.get(p[2])>=lo&&exposure.get(p[2])<hi);
      return {name,n:group.length,baseline:mean(group.map(p=>p[0])),final:mean(group.map(p=>p[1])),change:mean(group.map(p=>p[1]-p[0]))};
    });
    const low=bands[0],high=bands[2];
    const gap=low.n&&high.n?{baseline:high.baseline-low.baseline,final:high.final-low.final,change:(high.final-low.final)-(high.baseline-low.baseline)}:null;
    return {baselineId:baseline.id,followupId:followup.id,phase:followup.phase,
      paired:paired.length,missing:n-paired.length,
      coverage:{baselineEligible:n,followupEligible:followupCohort.length,
        baselineCompleted:baselineCohort.filter(id=>byForm.get(baseline.id).get(id)?.status==='submitted').length,
        followupCompleted:followupCohort.filter(id=>byForm.get(followup.id).get(id)?.status==='submitted').length,
        followupOnlyEligible:followupCohort.filter(id=>!baselineIds.has(id)).length,excluded},
      distribution,matchedMarks:baseline.total===followup.total?{maximum:baseline.total,baseline:mean(baselineMarks),followup:mean(followupMarks)}:null,
      baselineAverage:mean(paired.map(p=>p[0])),
      followupAverage:mean(paired.map(p=>p[1])),changePercentagePoints:mean(differences),confidence95:interval(differences),attainmentBands:bands,attainmentGap:gap,usageGroups,baselineAdjustedUsage:adjustedUsage(paired,exposure),
      // Worst/best-case bounds on full-cohort mean change, not a confidence interval.
      missingSensitivity:n?{
        lower:(differences.reduce((a,b)=>a+b,0)-100*(n-paired.length))/n,
        upper:(differences.reduce((a,b)=>a+b,0)+100*(n-paired.length))/n
      }:null};
  }
  const aggregate=key=>{
    const groups=new Map();
    for(const row of retention){
      if(!ids.has(row.formId)||typeof row.correct!=='boolean')throw new Error('INVALID_RETENTION');
      const k=String(row[key]??'unknown');const g=groups.get(k)??{key:k,total:0,correct:0};g.total++;if(row.correct)g.correct++;groups.set(k,g);
    }
    return [...groups.values()].map(g=>({...g,accuracy:percent(g.correct,g.total)}));
  };
  return {retentionByUnit:aggregate('unit'),retentionByObservedGap:aggregate('gap'),forms:forms.map(report),comparisons:forms.filter(f=>f.phase==='baseline').flatMap(b=>
    forms.filter(f=>f.phase!=='baseline').map(f=>compare(b,f)).filter(Boolean)),
    limitations:['Paired descriptive changes do not establish causation.',
      'Missing outcomes are not zero. Sensitivity bounds are worst/best cases, not confidence intervals.',
      'Benchmark equivalence requires teacher moderation; external exposure is unknown.', 'Usage groups are descriptive observed Hub exposure over the class reporting window, not randomised comparisons.', 'Attainment bands use fixed baseline thresholds (under 40%, 40–69%, 70%+).']};
}

