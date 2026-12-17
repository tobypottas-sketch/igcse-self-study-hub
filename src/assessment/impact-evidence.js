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
 const valid=(Array.isArray(comparisons)?comparisons:[]).filter(c=>c?.phase==='followup'&&c.paired>0&&(illustrative||c.moderatedComparable===true));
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
