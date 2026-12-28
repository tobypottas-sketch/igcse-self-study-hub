// Initial reporting scope: 5A–B only. Advanced exposure associations require
// a separately approved evaluation design and sufficient comparable evidence.
export const IMPACT_ADVANCED_ANALYSIS_ENABLED=false;
export const IMPACT_METRICS=Object.freeze([
 Object.freeze({name:'Participation',category:'Engagement',definition:'Completed / eligible for each released form; incomplete and not started remain separate.',source:'Assessment Centre · immutable session eligibility',limitation:'Participation is not attainment.'}),
 Object.freeze({name:'Mean attainment',category:'Attainment',definition:'Mean percentage for submitted, released supervised attempts; valid zero scores included.',source:'Assessment Centre · finalised attempt and form total',limitation:'Missing attempts excluded from the mean; readiness and comparability must be verified.'}),
 Object.freeze({name:'Matched change',category:'Attainment',definition:'Mean of each matched learner’s follow-up percentage minus baseline percentage; units are percentage points.',source:'Released attempts matched by student and benchmark',limitation:'Generic same-benchmark comparisons are unmoderated; prospective moderated cycles are required for independent growth.'}),
 Object.freeze({name:'Delayed vocabulary accuracy',category:'Learning',definition:'Correct / attempted delayed responses by unit; no attempts is unavailable.',source:'Released delayed forms; separate retention pilot in Vocabulary Usage',limitation:'A delayed score alone is not a retention gain or proof of transfer.'}),
 Object.freeze({name:'Practice and mastery',category:'Engagement / supported learning',definition:'Recorded practice days, verified pathway evidence and Unit Checks in their own time windows.',source:'Student Progress and Vocabulary Usage',limitation:'XP, merits, time and repeat practice are not independent attainment.'}),
 Object.freeze({name:'Writing attainment',category:'Attainment · not yet available',definition:'Comparable independent drafts with teacher-confirmed Content /6 and Language /9.',source:'Writing Activity and authorised moderated writing history',limitation:'Sandbox matched results are available under Moderated assessment cycles. Genuine retention is disabled; AI estimates and assisted revisions are excluded.'}),
 Object.freeze({name:'Reading and listening',category:'Not yet available',definition:'No verified matched independent result series for this report.',source:'Existing module activity and teacher evidence',limitation:'Do not infer comprehension gains from usage.'})
]);
export function headlineComparison(comparisons,{illustrative=false}={}){
 const valid=(Array.isArray(comparisons)?comparisons:[]).filter(c=>c?.phase==='followup'&&canReportGrowth(c,{illustrative}));
 if(valid.length!==1)return {comparison:null,reason:valid.length>1?'Multiple comparable pairs — inspect individual comparisons.':'No verified moderated follow-up pair.'};
 return {comparison:valid[0],reason:null};
}
export function impactPeriod(start,end){
 const fmt=value=>value?new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'Asia/Shanghai'}).format(new Date(value)):'Not specified';
 return 'China reporting time · '+(start||end?fmt(start)+' to '+fmt(end)+' (end exclusive)':'All available released forms');
}
export const comparisonStatus=(c,{illustrative=false}={})=>illustrative?'Illustrative synthetic comparison':c?.moderatedComparable===true?'Moderated comparable forms':'Same benchmark · equivalence not verified';
export function initialImpactLimitations(items){
 return (Array.isArray(items)?items:[]).filter(s=>!/usage groups|attainment bands|baseline-adjusted/i.test(String(s)));
}

import {comparableWritingProgress} from '../writing/first-draft-evidence.js';
// Use the same prospective evidence rules as criterion history. Cohort is frozen
// at moderation, missing / unverified attempts are not zero marks.
export function summarizeSandboxWritingImpact(data){
 if(data?.synthetic!==true||!Array.isArray(data.cohort)||!Array.isArray(data.records)||new Set(data.cohort).size!==data.cohort.length)throw Error('Invalid synthetic writing evidence');
 if(data.records.some(r=>!data.cohort.includes(r.studentId)))throw Error('Out-of-scope writing evidence');
 const pairs=[];
 if(data.released===true)for(const studentId of data.cohort){
  const result=comparableWritingProgress(data.records.filter(r=>r.studentId===studentId),{studentId});
  if(result.series.length===1&&result.series[0].n===2&&result.series[0].growth){const series=result.series[0];pairs.push({first:series.points[0],last:series.points[1]});}
 }
 const mean=(key,where)=>pairs.length?pairs.reduce((sum,x)=>sum+x[where][key],0)/pairs.length:null;
 return {synthetic:true,eligible:data.cohort.length,matched:pairs.length,missing:data.cohort.length-pairs.length,
  criteria:['content','language','total'].map((key,i)=>{const baseline=mean(key,'first'),followup=mean(key,'last');return {key,max:[6,9,15][i],baseline,followup,change:baseline===null?null:followup-baseline};}),
  limitation:'Synthetic, teacher-confirmed matched marks on two prospectively moderated supervised forms only. Missing and unverified attempts excluded; descriptive change, not causal impact.'};
}


// Report only explicit moderated comparisons (or unmistakably fictional examples).
// The backend supplies aggregate matched coverage from its authorised immutable
// eligibility snapshot; older releases may not have these additive fields.
export const canReportGrowth=(comparison,{illustrative=false}={})=>
 Boolean(comparison && (illustrative||comparison.moderatedComparable===true)&&comparison.paired>0&&
 [comparison.baselineAverage,comparison.followupAverage,comparison.changePercentagePoints].every(Number.isFinite));
export const EXCLUSION_LABELS=Object.freeze({
 notEligibleAtFollowup:'No longer eligible at follow-up',baselineIncomplete:'Baseline incomplete',
 baselineNotStarted:'No baseline submission',followupIncomplete:'Follow-up incomplete',followupNotStarted:'No follow-up submission'
});
export function matchedCoverage(c){
 const v=c?.coverage,d=c?.distribution,marks=c?.matchedMarks;
 const count=n=>Number.isInteger(n)&&n>=0;
 if(!v||!d||![c.paired,c.missing,v.baselineEligible,v.followupEligible,v.baselineCompleted,v.followupCompleted,v.followupOnlyEligible,
 ...Object.keys(EXCLUSION_LABELS).map(k=>v.excluded?.[k]),d.improved,d.unchanged,d.declined].every(count))return null;
 if(v.baselineEligible!==c.paired+c.missing||Object.keys(EXCLUSION_LABELS).reduce((n,k)=>n+v.excluded[k],0)!==c.missing||
 d.improved+d.unchanged+d.declined!==c.paired||v.baselineCompleted>v.baselineEligible||v.followupCompleted>v.followupEligible||
 c.paired>Math.min(v.baselineCompleted,v.followupCompleted)||v.followupOnlyEligible>v.followupEligible)return null;
 return {coverage:v,distribution:d,marks:marks&&Number.isInteger(marks.maximum)&&marks.maximum>0&&[marks.baseline,marks.followup].every(x=>Number.isFinite(x)&&x>=0&&x<=marks.maximum)?marks:null};
}
export function comparisonExportRows(label,c,options={}){
 const allowed=canReportGrowth(c,options),verified=options.illustrative||c?.moderatedComparable===true,details=verified?matchedCoverage(c):null;
 const rows=[['Comparison',label],['Comparability',comparisonStatus(c,options)],['Matched learners',verified?c.paired:null],
 ['Excluded from baseline cohort',verified?c.missing:null],['Matched baseline %',allowed?c.baselineAverage:null],
 ['Matched follow-up %',allowed?c.followupAverage:null],['Matched change (percentage points)',allowed?c.changePercentagePoints:null]];
 if(details){const {coverage:v,distribution:d,marks}=details;
 rows.push(['Baseline eligible',v.baselineEligible],['Baseline completed',v.baselineCompleted],['Follow-up eligible',v.followupEligible],
 ['Follow-up completed',v.followupCompleted],['Follow-up-only eligible (not in baseline cohort)',v.followupOnlyEligible],
 ...Object.entries(EXCLUSION_LABELS).map(([k,caption])=>[caption,v.excluded[k]]),['Improved',d.improved],['Unchanged',d.unchanged],['Declined',d.declined]);
 if(marks)rows.push(['Maximum marks',marks.maximum],['Matched baseline mean marks',marks.baseline],['Matched follow-up mean marks',marks.followup]);
 }else rows.push(['Coverage detail',verified?'Unavailable from report source':'Growth suppressed — comparability or matched evidence insufficient']);
 return rows;
}
