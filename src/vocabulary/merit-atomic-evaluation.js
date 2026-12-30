// V3.2c server-only reward decision. The browser never supplies an eligible
// merit number, catalogue, completion, mission or XP balance.
import {buildMeritStatus} from './merits.js?v=adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2';
import {plannerContent} from './data.js?v=adaptive-v3-2c-v1';
import {evaluateUnitReadiness} from './pathway-readiness.js';
import {coverageFromReadiness} from './pathway-coverage.js';
import {filterCurrentVerifiedAdaptiveEvidence} from './adaptive-current-membership.js?v=adaptive-v3-2c-v1';

// A batch shares one catalogue, so its readiness coverage is computed once.
export function atomicMeritCoverage(catalogue) {
  const coverageByUnit={};
  for(const unit of new Set(catalogue.occurrences.map(o=>o.unit_number))){
    const occurrences=catalogue.occurrences.filter(o=>o.unit_number===unit);
    const words=new Set(occurrences.map(o=>o.vocabulary_id));
    const ids=new Set(occurrences.map(o=>o.occurrence_id));
    const content=plannerContent({
      occurrences,
      items:catalogue.items.filter(i=>words.has(i.vocabulary_id)),
      contexts:catalogue.contexts.filter(c=>ids.has(c.occurrence_id)),
      activities:catalogue.activities.filter(a=>a.unit_number===unit)
    });
    coverageByUnit[unit]=coverageFromReadiness(evaluateUnitReadiness({content}).pathways);
  }
  return coverageByUnit;
}

export function evaluateAtomicMeritInputs(data, studentId, coverageByUnit) {
  if (!data || typeof data.proof!=='string' || !/^[0-9a-f]{64}$/.test(data.proof))
    throw new Error('Authoritative merit proof required');
  const catalogue=data.catalogue;
  for(const key of ['occurrences','items','contexts','activities']) {
    if(!Array.isArray(catalogue?.[key]))throw new Error('Incomplete live merit catalogue');
  }
  for(const key of ['students','missions','mastery','awards','adaptiveCompletions','setMembers']) {
    if(!Array.isArray(data[key]))throw new Error('Incomplete authoritative merit evidence');
  }
  if(data.students.length!==1 || data.students[0].id!==studentId)
    throw new Error('Student scope mismatch');
  coverageByUnit ??= atomicMeritCoverage(catalogue);
  const adaptiveCompletions=filterCurrentVerifiedAdaptiveEvidence(
    data.adaptiveCompletions,data.setMembers);
  const status=buildMeritStatus({
    students:data.students,occurrences:catalogue.occurrences,
    unitMastery:data.mastery,missions:data.missions,awards:data.awards,
    adaptiveCompletions,coverageByUnit
  });
  const student=status[0];
  if(!student||student.studentId!==studentId)
    throw new Error('Authoritative merit result unavailable');
  return {proof:data.proof,student,adaptiveCompletionCount:adaptiveCompletions.length};
}

export function isAtomicMeritAwardEligible(evaluated, number) {
  return Number.isInteger(number) && number>=1 && number<=1000 &&
    evaluated?.student?.pendingNumbers?.includes(number)===true;
}

export function wasAtomicMeritAlreadyRecorded(inputs,studentId,number) {
  return Number.isInteger(number) && number>=1 && number<=1000 &&
    Array.isArray(inputs?.awards) && inputs.awards.some(row=>
      row.student_id===studentId && Number(row.merit_number)===number);
}
