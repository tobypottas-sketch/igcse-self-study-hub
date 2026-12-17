// Initial reporting scope: 5A–B only. Advanced exposure associations require
// a separately approved evaluation design and sufficient comparable evidence.
export const IMPACT_ADVANCED_ANALYSIS_ENABLED=false;
export const IMPACT_METRICS=Object.freeze([
 Object.freeze({name:'Participation',category:'Engagement',definition:'Completed / eligible for each released form; incomplete and not started remain separate.',source:'Assessment Centre · immutable session eligibility',limitation:'Participation is not attainment.'}),
 Object.freeze({name:'Mean attainment',category:'Attainment',definition:'Mean percentage for submitted, released supervised attempts; valid zero scores included.',source:'Assessment Centre · finalised attempt and form total',limitation:'Missing attempts excluded from the mean; readiness and comparability must be verified.'}),
 Object.freeze({name:'Matched change',category:'Attainment',definition:'Mean of each matched learner’s follow-up percentage minus baseline percentage; units are percentage points.',source:'Released attempts matched by student and benchmark',limitation:'Generic same-benchmark comparisons are unmoderated; prospective moderated cycles are required for independent growth.'}),
 Object.freeze({name:'Delayed vocabulary accuracy',category:'Learning',definition:'Correct / attempted delayed responses by unit; no attempts is unavailable.',source:'Released delayed forms; separate retention pilot in Vocabulary Usage',limitation:'A delayed score alone is not a retention gain or proof of transfer.'}),
 Object.freeze({name:'Practice and mastery',category:'Engagement / supported learning',definition:'Recorded practice days, verified pathway evidence and Unit Checks in their own time windows.',source:'Student Progress and Vocabulary Usage',limitation:'XP, merits, time and repeat practice are not independent attainment.'}),
 Object.freeze({name:'Writing attainment',category:'Attainment · not yet available',definition:'Comparable independent drafts with teacher-confirmed Content /6 and Language /9.',source:'Writing Activity and authorised moderated writing history',limitation:'New retention is disabled; AI estimates and assisted revisions are excluded.'}),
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
