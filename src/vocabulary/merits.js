import { isWordPathwayMastered } from './pathway-view-model.js?v=merit-fast-v1';
import { VOCABULARY_PATHWAYS } from './pathway-model.js';
import { registeredPathwayCoverage } from './pathway-coverage-store.js';

export const DEFAULT_PATHWAYS_PER_MERIT = 2;
export const MIN_PATHWAYS_PER_MERIT = 1;
export const MAX_PATHWAYS_PER_MERIT = 6;
// Compatibility only while the core Vocabulary engagement strip is progressively migrated.
// Merit eligibility is no longer calculated from stage ticks; see buildMeritStatus/meritProgress below.
export const SKILLS_PER_MERIT = 10;

function unitNumberOf(occurrence) { return occurrence.unitNumber ?? occurrence.unit_number ?? null; }

export function normalisePathwaysPerMerit(value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < MIN_PATHWAYS_PER_MERIT || parsed > MAX_PATHWAYS_PER_MERIT) return DEFAULT_PATHWAYS_PER_MERIT;
  return parsed;
}

// Compile once per roster, not once per student. Preserve the canonical view
// model's explicit coverage, registered coverage fallback and empty-path rule.
export function compileMeritTargets(occurrences = [], coverageByUnit) {
  const byUnit = new Map();
  for (const occurrence of occurrences) {
    const unit = unitNumberOf(occurrence);
    if (unit == null) continue;
    if (!byUnit.has(unit)) byUnit.set(unit, []);
    byUnit.get(unit).push(occurrence.occurrenceId ?? occurrence.occurrence_id);
  }
  const targets = [];
  for (const [unit, ids] of byUnit) {
    const coverage = coverageByUnit?.[unit] ?? registeredPathwayCoverage(unit) ?? {};
    for (const {id:pathwayId} of VOCABULARY_PATHWAYS) {
      const row = coverage[pathwayId];
      if (row?.available === false) continue;
      const allowed = Array.isArray(row?.occurrenceIds) ? new Set(row.occurrenceIds.map(String)) : null;
      const served = allowed ? ids.filter(id => allowed.has(String(id))) : ids;
      if (served.length) targets.push({unit:Number(unit),pathwayId,ids:served});
    }
  }
  return targets;
}

// Only server-issued, verified completion rows joined to their immutable
// membership snapshots are accepted. Never infer skipped stages or missions.
export function verifiedAdaptiveTargets(rows=[]) {
  const targets=new Map();
  for(const row of rows){
    if(row.classification!=='verified_accelerated'||row.unit_number!==4||
      !['meaning','context'].includes(row.pathway_id)||row.route_version!==1||
      !Number.isInteger(row.set_number)||row.set_number<1||
      !Array.isArray(row.membership_snapshot)||row.membership_snapshot.length!==10||
      new Set(row.membership_snapshot).size!==10||
      row.membership_snapshot.some(id=>typeof id!=='string'||!id))continue;
    const key=JSON.stringify([row.unit_number,row.pathway_id]);
    if(!targets.has(key))targets.set(key,new Set());
    for(const id of row.membership_snapshot)targets.get(key).add(id);
  }
  return targets;
}

function countCompiledMastery(targets, unitMastery, adaptiveRows=[]) {
  let completed = 0;
  for (const {unit,pathwayId,ids} of targets) {
    // Reject the ENTIRE retired/changed Set rather than partially crediting
    // surviving vocabulary targets against a different current catalogue.
    const available=new Set(ids.map(String));
    const matching=adaptiveRows.filter(row=>row.unit_number===unit &&
      row.pathway_id===pathwayId &&
      Array.isArray(row.membership_snapshot) &&
      row.membership_snapshot.length===10 &&
      row.membership_snapshot.every(id=>available.has(String(id))));
    const verified=verifiedAdaptiveTargets(matching).get(JSON.stringify([unit,pathwayId]));
    if (ids.every(id => isWordPathwayMastered(unitMastery?.[id],pathwayId)||verified?.has(id))) completed++;
  }
  return completed;
}

export function countMasteredPathways({ occurrences = [], unitMastery = {}, coverageByUnit, adaptiveCompletions=[] } = {}) {
  return countCompiledMastery(compileMeritTargets(occurrences,coverageByUnit),unitMastery,adaptiveCompletions);
}

export function meritProgress(completedPathways, pathwaysPerMerit = DEFAULT_PATHWAYS_PER_MERIT, awarded = 0) {
  const completed = Math.max(0, Math.floor(Number(completedPathways) || 0));
  const threshold = normalisePathwaysPerMerit(pathwaysPerMerit);
  const awardedCount = Math.max(0, Math.floor(Number(awarded) || 0));
  const nextMeritNumber = Math.max(Math.floor(completed / threshold), awardedCount) + 1;
  const toNext = Math.max(0, nextMeritNumber * threshold - completed);
  return {
    completedPathways:completed,
    pathwaysPerMerit:threshold,
    toNext,
    copy:`${toNext} more completed ${toNext === 1 ? 'pathway' : 'pathways'} toward your next teacher-awarded merit`,
    awarded:awardedCount,
    nextMeritNumber
  };
}

export function buildMeritStatus({ students = [], occurrences = [], unitMastery = [], globalMastery = [], awards = [], coverageByUnit, missions = [], adaptiveCompletions=[] } = {}) {
  const awardedByStudent = new Map();
  for (const award of awards) {
    const id = award.studentId ?? award.student_id;
    if (!awardedByStudent.has(id)) awardedByStudent.set(id, new Set());
    awardedByStudent.get(id).add(Number(award.meritNumber ?? award.merit_number));
  }

  const targets = compileMeritTargets(occurrences,coverageByUnit);
  const unitByStudent = new Map(), missionsByStudent = new Map();
  for (const row of unitMastery) {
    if (!unitByStudent.has(row.studentId)) unitByStudent.set(row.studentId,Object.create(null));
    unitByStudent.get(row.studentId)[row.occurrenceId] = row;
  }
  for (const row of missions) {
    const id = row.studentId ?? row.student_id;
    if (!missionsByStudent.has(id)) missionsByStudent.set(id,[]);
    missionsByStudent.get(id).push(row);
  }
  const adaptiveByStudent=new Map();
  for(const row of adaptiveCompletions){
    if(!adaptiveByStudent.has(row.student_id))adaptiveByStudent.set(row.student_id,[]);
    adaptiveByStudent.get(row.student_id).push(row);
  }
  return students.map(student => {
    const studentMissions = missionsByStudent.get(student.id) ?? [];
    const completedPathways = countCompiledMastery(targets,unitByStudent.get(student.id),adaptiveByStudent.get(student.id));
    const pathwaysPerMerit = normalisePathwaysPerMerit(student.meritPathwaysRequired ?? student.merit_pathways_required);
    const studentAdaptive=(adaptiveByStudent.get(student.id)??[]).filter(row=>targets.some(t=>t.unit===row.unit_number&&t.pathwayId===row.pathway_id&&Array.isArray(row.membership_snapshot)&&row.membership_snapshot.every(id=>t.ids.includes(id))));
    const missionStatus=missionMeritProgress(studentMissions,completedPathways,0,studentAdaptive);
    const eligibleByProgress = missionStatus.eligibleByProgress;
    const done = awardedByStudent.get(student.id) ?? new Set();
    const highestAwarded = done.size ? Math.max(...done) : 0;
    const earned = Math.max(eligibleByProgress, highestAwarded);
    const pendingNumbers = [];
    // Preserve the historical award high-water mark, including gaps after a class transfer.
    for (let n = highestAwarded + 1; n <= Math.min(1000,eligibleByProgress); n += 1) pendingNumbers.push(n);
    const nextMeritNumber = earned + 1;
    return {
      studentId:student.id,
      displayName:student.displayName ?? student.display_name ?? student.id,
      completedPathways,
      passedMissions:missionStatus.passedMissions,
      equivalentAchievementCredits:missionStatus.equivalentAchievementCredits,
      pathwaysPerMerit,
      earned,
      eligibleByProgress,
      awarded:done.size,
      pendingNumbers,
      nextMeritNumber,
      pathwaysToNext:Math.max(1,FIRST_MERIT_MISSIONS+(Math.max(1,earned+1-completedPathways)-1)*MISSIONS_PER_MERIT-missionStatus.passedMissions-missionStatus.equivalentAchievementCredits)
    };
  });
}

export const FIRST_MERIT_MISSIONS=3;
export const MISSIONS_PER_MERIT=5;
export const missionMeritsForPasses=passed=>passed<FIRST_MERIT_MISSIONS?0:1+Math.floor((passed-FIRST_MERIT_MISSIONS)/MISSIONS_PER_MERIT);
export function qualifyingMissions(rows=[]){
 const unique=new Map();
 for(const r of rows){
  const unit=Number(r.unit_number??r.unitNumber),path=r.pathway_id??r.pathwayId,stage=r.pathway_stage??r.stage,kind=r.mission_kind??r.kind,date=r.completed_at??r.completedAt,set=Number(r.set_number??r.setNumber??0);
  if(r.outcome!=='pass'||kind!=='pathway'||!Number.isInteger(unit)||unit<1||!['meaning','context','word_families','paraphrasing','precision_use','spelling_recall'].includes(path)||!['recognise','match','apply','recall','mastery'].includes(stage)||!Number.isFinite(Date.parse(date))||!Number.isInteger(set)||set<0)continue;
  const key=[unit,path,stage,set].join('|');if(!unique.has(key))unique.set(key,{unit,path,stage,set});
 }
 return [...unique.values()];
}
// Only canonical, current-membership-validated adaptive rows may be supplied here.
// Equivalent credit is separate from actual passed mission records.
export function missionMeritProgress(missions=[],mastered=0,awarded=0,adaptiveCompletions=[]){
 const actual=qualifyingMissions(missions), keys=new Set(actual.map(({unit,path,stage,set})=>[unit,path,stage,set].join('|')));
 const passed=keys.size;
 for(const row of adaptiveCompletions){
  if(!verifiedAdaptiveTargets([row]).size)continue;
  for(const stage of ['recognise','match','apply','recall','mastery'])keys.add([row.unit_number,row.pathway_id,stage,row.set_number].join('|'));
 }
 const equivalentAchievementCredits=keys.size-passed, totalCredits=keys.size,bonus=Math.max(0,Math.floor(mastered||0)),eligible=missionMeritsForPasses(totalCredits)+bonus,already=Math.max(0,Math.floor(awarded||0)),earned=Math.max(eligible,already);
 const nextMissionMerit=Math.max(1,earned+1-bonus);
 const toNext=Math.max(1,FIRST_MERIT_MISSIONS+(nextMissionMerit-1)*MISSIONS_PER_MERIT-totalCredits);
 return {passedMissions:passed,equivalentAchievementCredits,completedPathways:mastered,eligibleByProgress:eligible,earned,awarded:already,toNext,copy:toNext+' more qualifying '+(toNext===1?'achievement':'achievements')+' toward your next merit'};
}

// Before the compatible migration is installed, the server has only legacy merit data.
async function numberedMeritRead(client,name,args) {
  if (typeof client?.rpc !== 'function') return null;
  const {data,error} = await client.rpc(name,args);
  if (error?.code === 'PGRST202') return null;
  if (error) throw error;
  return data ?? null;
}

export function loadStudentNumberedMerits(client) {
  return numberedMeritRead(client,'read_student_numbered_merits');
}

export function loadStaffNumberedMerits(client,all) {
  return numberedMeritRead(client,'read_staff_numbered_merits',{p_all:all});
}

export function numberedStudentMeritCopy(balance) {
  if (balance?.policyVersion===3) {
    const units=Number(balance.creditUnits);
    if (!Number.isInteger(units)||units<0||units>=120) return {copy:'School merit progress is temporarily unavailable.'};
    const progress=units%15===0?`${units/15}/8 new stages`:`${Math.round(units/120*100)}% progress`;
    const pending=balance.pendingNumbers.length;
    return {copy:`School merits: ${progress} towards your next merit · ${pending} awaiting teacher confirmation · ${balance.awarded} confirmed.${balance.mode==='frozen'?' Earning is temporarily paused.':''}`};
  }
  const pending = balance.pendingNumbers.length;
  const counts = `${balance.awarded} awarded · ${pending} awaiting teacher approval.`;
  if (balance.mode === 'frozen') return {copy:`${counts} School merit earning is paused.`};
  const next = Math.max(1,Math.ceil((15-balance.creditFifteenths)/3));
  const progress = balance.earnedToday >= 2
    ? 'Daily limit reached. Further eligible sets carry forward.'
    : `${next} more eligible mastered ${next===1?'set':'sets'} to earn your next merit.`;
  return {copy:`${counts} ${progress} Up to two new merits per day (China time).`};
}

export function numberedMeritAlerts(data) {
  if (!Array.isArray(data?.students) || !Number.isInteger(data.assignedClassCount))
    throw Error('Incomplete numbered merit snapshot');
  const students = data.students.filter(row=>row.pendingNumbers.length).map(row=>({
    studentId:row.studentId,displayName:row.displayName,className:row.className,
    pendingMeritNumbers:row.pendingNumbers,pendingMerits:row.pendingNumbers.length,...(Array.isArray(row.pendingEarnings)?{pendingMeritEarnings:row.pendingEarnings}:{})
  }));
  return {students,assignedClassCount:data.assignedClassCount,
    pendingMerits:students.reduce((sum,row)=>sum+row.pendingMerits,0)};
}
