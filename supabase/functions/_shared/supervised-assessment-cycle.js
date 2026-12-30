import {summarizeSupervisedImpact} from './supervised-assessment-impact.js';

// Prospective cycle only: caller supplies immutable, pre-opening moderation records.
// Do not retrospectively infer a cycle from an identical question fingerprint.
export function summarizeModeratedCycle({cycle,cohort,forms,attempts}) {
 const fail=reason=>({status:'insufficient_evidence',reason,comparison:null,delayedComparison:null,forms:[],limitations:['Only released, independently supervised and prospectively moderated checkpoints are comparable. No causal attribution.']});
 const ts=v=>typeof v==='string'?Date.parse(v):NaN;
 if(!cycle||typeof cycle.id!=='string'||!cycle.id||typeof cycle.practicePlan!=='string'||!cycle.practicePlan.trim()||
    !Number.isInteger(cycle.delayMinDays)||!Number.isInteger(cycle.delayMaxDays)||cycle.delayMinDays<1||cycle.delayMaxDays<cycle.delayMinDays||
    !Number.isFinite(ts(cycle.moderatedAt))||cycle.condition!=='supervised-independent'||cycle.scoringVersion!=='strict-correct-v1')return fail('missing_moderation');
 if(!Array.isArray(forms)||!Array.isArray(attempts)||!Array.isArray(cohort))return fail('missing_evidence');
 const expected=[['baseline',cycle.baselineId],['followup',cycle.followupId],['delayed',cycle.delayedId]];
 if(expected.some(([,id])=>typeof id!=='string'||!id)||new Set(expected.map(([,id])=>id)).size!==3)return fail('invalid_cycle');
 const selected=[];
 for(const [phase,id] of expected){
   const matching=forms.filter(f=>f.id===id);
   if(matching.length!==1)return fail('missing_checkpoint');
   const f=matching[0],moderated=cycle.fingerprints?.[phase];
   if(f.phase!==phase||f.cycleId!==cycle.id||f.released!==true||typeof moderated!=='string'||!moderated||f.benchmark!==moderated||
      f.coverageFingerprint!==cycle.coverageFingerprint||!cycle.coverageFingerprint||f.durationSeconds!==cycle.durationSeconds||
      !Number.isInteger(f.durationSeconds)||f.durationSeconds<60||f.total!==cycle.total||f.condition!==cycle.condition||
      f.scoringVersion!==cycle.scoringVersion||!Number.isFinite(ts(f.openedAt))||!Number.isFinite(ts(f.closedAt))||
      ts(f.openedAt)<=ts(cycle.moderatedAt)||ts(f.closedAt)<=ts(f.openedAt))return fail('incomparable_checkpoint');
   selected.push(f);
 }
 const [baseline,followup,delayed]=selected;
 if(ts(followup.openedAt)<ts(baseline.closedAt)||ts(delayed.openedAt)<ts(followup.closedAt))return fail('invalid_chronology');
 const gapDays=(ts(delayed.openedAt)-ts(followup.closedAt))/86400000;
 if(gapDays<cycle.delayMinDays||gapDays>cycle.delayMaxDays)return fail('outside_delayed_window');
 // Use existing verified score validation, denominators and matched learner arithmetic.
 // Only AFTER exact moderation checks substitute the common cycle benchmark.
 function pair(a,b){
   const records=attempts.filter(x=>x.formId===a.id||x.formId===b.id);
   const out=summarizeSupervisedImpact({cohort,forms:[{...a,phase:'baseline',benchmark:cycle.id},{...b,benchmark:cycle.id}],attempts:records});
   const c=out.comparisons[0];
   const {usageGroups,baselineAdjustedUsage,attainmentBands,attainmentGap,...matched}=c; // 5C requires separate approval.
   return {matched:{...matched,moderatedComparable:true},forms:out.forms};
 }
 const primary=pair(baseline,followup),retention=pair(followup,delayed);
 return {status:primary.matched.paired&&retention.matched.paired?'available':'insufficient_evidence',reason:primary.matched.paired&&retention.matched.paired?null:'no_matched_outcomes',
   cycleId:cycle.id,comparison:primary.matched,delayedComparison:retention.matched,forms:[...primary.forms,retention.forms[1]],
   delayedGapDays:gapDays,formRelationship:new Set(selected.map(f=>f.benchmark)).size===1?'repeated-form':'teacher-moderated forms',
   limitations:['Matched descriptive changes only; no causal attribution.','Teacher moderation is not psychometric equating. Repeated forms may reflect familiarity.','Missing, incomplete or transferred learners are reported separately, not assigned zero.','External learning exposure is unknown.']};
}

