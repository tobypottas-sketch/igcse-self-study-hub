import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { countMasteredPathways, buildMeritStatus, missionMeritProgress, normalisePathwaysPerMerit } from '../src/vocabulary/merits.js';
import { buildUnitPathwayStates } from '../src/vocabulary/pathway-view-model.js';
import { registerPathwayCoverage, clearPathwayCoverage } from '../src/vocabulary/pathway-coverage-store.js';
const stages=['recognise','match','apply','recall','mastery'];
const paths=['meaning','context','word_families','paraphrasing','precision_use','spelling_recall'];
function oldCount({occurrences,unitMastery={},globalMastery={},coverageByUnit}){
  const units=new Map();
  for(const o of occurrences){const u=o.unitNumber??o.unit_number??null;if(u==null)continue;if(!units.has(u))units.set(u,[]);units.get(u).push(o);}
  let n=0;
  for(const [u,rows] of units)for(const p of Object.values(buildUnitPathwayStates({occurrences:rows,unitMastery,globalMastery,coverageByPathway:coverageByUnit?.[u]})))if(p.available!==false&&p.mastered===true)n++;
  return n;
}
const occurrences=[{occurrenceId:'a',unitNumber:1,vocabularyId:'a'},{occurrence_id:'b',unit_number:1,vocabulary_id:'b'},{occurrenceId:'c',unitNumber:2,vocabularyId:'c'}];
const variants=[undefined,{currentStage:'mastery'},{completedStages:stages},{completed_stages:stages},{stages:Object.fromEntries(stages.map(s=>[s,{completed:true}]))},{completedStages:stages.slice(1)},{completedStages:[],completed_stages:stages},{completedStages:stages,needsPractice:true},{stages:{mastery:{completed:true}}}];
test('fast mastery exactly matches full view model across historical evidence formats and coverage',()=>{
  const coverages=[undefined,{1:{meaning:{available:false}}},{1:{meaning:{occurrenceIds:['a']},context:{occurrenceIds:[]}}},{1:{meaning:{occurrenceIds:['missing']}}}];
  for(const a of variants)for(const b of variants)for(const coverageByUnit of coverages){
    const unitMastery={a:{contextualEvidence:{pathwayProgress:{meaning:a,context:b}}},b:{contextual_evidence:{pathway_progress:{meaning:b,context:a}}},c:{contextualEvidence:{pathwayProgress:{meaning:a}}}};
    const args={occurrences,unitMastery,coverageByUnit,globalMastery:{a:{status:'mastered'}}};
    assert.equal(countMasteredPathways(args),oldCount(args));
  }
  registerPathwayCoverage(1,{meaning:{occurrenceIds:['a']}});
  try{const args={occurrences,unitMastery:{a:{contextualEvidence:{pathwayProgress:{meaning:{completedStages:stages}}}}}};assert.equal(countMasteredPathways(args),oldCount(args));}finally{clearPathwayCoverage();}
});
test('full roster equivalence and synthetic benchmark: 120 students, 500 words, 10 units',()=>{
  const occurrences=Array.from({length:500},(_,i)=>({occurrenceId:'o'+i,vocabularyId:'v'+i,unitNumber:Math.floor(i/50)+1}));
  const students=Array.from({length:120},(_,i)=>({id:'s'+i,meritPathwaysRequired:i%6+1}));
  const coverageByUnit=Object.fromEntries(Array.from({length:10},(_,i)=>[i+1,Object.fromEntries(paths.map((p,j)=>[p,{available:j!==5,occurrenceIds:occurrences.filter(o=>o.unitNumber===i+1).map(o=>o.occurrenceId)}]))]));
  const unitMastery=students.flatMap((s,i)=>occurrences.slice(0,i%3===0?100:5).map(o=>({studentId:s.id,occurrenceId:o.occurrenceId,contextualEvidence:{pathwayProgress:{meaning:{completedStages:stages},context:{completedStages:stages.slice(0,3)}}}})));
  const missions=students.flatMap((s,i)=>Array.from({length:i%25},(_,j)=>({student_id:s.id,unit_number:1,pathway_id:'meaning',pathway_stage:stages[j%5],mission_kind:'pathway',set_number:Math.floor(j/5)+1,outcome:'pass',completed_at:'2026-11-27T01:00:00Z'})));
  missions.push(...missions.slice(0,20));const awards=students.filter((_,i)=>i%3===0).flatMap(s=>[{student_id:s.id,merit_number:1},{student_id:s.id,merit_number:3}]);
  const started=performance.now();
  const expected=students.map(s=>{
    const completedPathways=oldCount({occurrences,coverageByUnit,unitMastery:Object.fromEntries(unitMastery.filter(r=>r.studentId===s.id).map(r=>[r.occurrenceId,r]))});
    const m=missions.filter(r=>r.student_id===s.id), status=missionMeritProgress(m,completedPathways);
    const done=new Set(awards.filter(a=>a.student_id===s.id).map(a=>a.merit_number)),highest=done.size?Math.max(...done):0;
    const earned=Math.max(highest,status.eligibleByProgress);
    return {studentId:s.id,displayName:s.id,completedPathways,passedMissions:status.passedMissions,equivalentAchievementCredits:0,pathwaysPerMerit:normalisePathwaysPerMerit(s.meritPathwaysRequired),earned,eligibleByProgress:status.eligibleByProgress,awarded:done.size,pendingNumbers:Array.from({length:Math.max(0,Math.min(1000,status.eligibleByProgress)-highest)},(_,i)=>highest+i+1),nextMeritNumber:earned+1,pathwaysToNext:missionMeritProgress(m,completedPathways,highest).toNext};
  });
  const baseline=performance.now()-started, begin=performance.now();
  const actual=buildMeritStatus({students,occurrences,coverageByUnit,unitMastery,missions,awards});
  const fast=performance.now()-begin;
  assert.deepEqual(actual,expected);
  console.log('Synthetic CPU benchmark (ms): baseline='+baseline.toFixed(1)+' fast='+fast.toFixed(1));
});
