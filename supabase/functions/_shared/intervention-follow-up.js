// Phase 3C sandbox-only prospective comparison. Practice counts and homework
// completion are never independent evidence. No writes or automatic labels.
import {summarizeSupervisedImpact} from './supervised-assessment-impact.js';
const date=value=>typeof value==='string'?Date.parse(value):NaN;
export const FOLLOW_UP_RULES=Object.freeze({minimumItems:5,weakBelowPercent:60,improvedMinimumGain:20,improvedMinimumFollowUp:80});
export function proposeInterventionOutcomes(input) {
 const fail=reason=>({status:'insufficient_evidence',reason,rows:[],rules:FOLLOW_UP_RULES});
 const {cycle,cohort,forms,attempts}=input??{};
 if(!cycle||!cycle.id||!cycle.practicePlan||!Number.isFinite(date(cycle.moderatedAt))||
  cycle.condition!=='supervised-independent'||cycle.scoringVersion!=='strict-correct-v1'||
  !Array.isArray(cohort)||!Array.isArray(forms)||!Array.isArray(attempts)||!cycle.coverageFingerprint) return fail('missing_moderation');
 if(!Number.isInteger(cycle.total)||cycle.total<FOLLOW_UP_RULES.minimumItems)return fail('too_few_matched_items');
 const pair=['baseline','followup'].map(phase=>{
   const id=phase==='baseline'?cycle.baselineId:cycle.followupId;
   const rows=forms.filter(f=>f.id===id);
   const f=rows[0];
   if(rows.length!==1||f.phase!==phase||f.cycleId!==cycle.id||f.released!==true||
     !f.benchmark||f.benchmark!==cycle.fingerprints?.[phase]||f.coverageFingerprint!==cycle.coverageFingerprint||
     f.durationSeconds!==cycle.durationSeconds||!Number.isInteger(f.durationSeconds)||f.durationSeconds<60||
     f.total!==cycle.total||f.condition!==cycle.condition||f.scoringVersion!==cycle.scoringVersion||
     !Number.isFinite(date(f.openedAt))||!Number.isFinite(date(f.closedAt))||
     date(f.openedAt)<=date(cycle.moderatedAt)||date(f.closedAt)<=date(f.openedAt))return null;
   return f;
 });
 const [b,f]=pair;
 if(!b||!f||b.id===f.id||b.benchmark===f.benchmark||date(f.openedAt)<date(b.closedAt))return fail('incomparable_forms');
 const records=attempts.filter(a=>a.formId===b.id||a.formId===f.id);
 try{summarizeSupervisedImpact({cohort,forms:pair,attempts:records});}catch{return fail('invalid_independent_results');}
 const find=(id,form)=>records.find(a=>a.studentId===id&&a.formId===form.id&&a.status==='submitted');
 const rows=(b.eligibleIds??cohort).map(id=>{
  const a=find(id,b),z=find(id,f);
  if(!a||!z)return {studentId:id,proposal:'insufficient_evidence',baseline:null,followup:null,change:null};
  const baseline=100*a.score/a.total,followup=100*z.score/z.total,change=100*(z.score-a.score)/a.total;
  // Compare the pre-agreed moderated task, not general ability, retention or
  // causal impact. Even sufficient data may support no clear conclusion.
  const {weakBelowPercent,improvedMinimumGain,improvedMinimumFollowUp}=FOLLOW_UP_RULES;
  const proposal=baseline<weakBelowPercent&&followup<weakBelowPercent?'persistent_weakness':
   baseline<weakBelowPercent&&followup>=improvedMinimumFollowUp&&change>=improvedMinimumGain?'improved':'inconclusive';
  return {studentId:id,proposal,baseline,followup,change};
 });
 return {status:rows.some(r=>r.baseline!==null)?'teacher_review_required':'insufficient_evidence',rows,rules:FOLLOW_UP_RULES,
  limitation:'Synthetic, prospectively moderated independent forms only. Proposals need teacher review; not school attainment, retention, or causal impact.'};
}
