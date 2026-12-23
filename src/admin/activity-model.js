import { buildMeritStatus } from '../vocabulary/merits.js?v=adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2';
import { summarizeEngagement, classifyEvidence } from '../reporting/engagement.js';
import { reportingPeriod, timestampOf, schoolDay } from '../reporting/periods.js';
import { reportUnitPathways, summarizeUnitChecks } from '../reporting/vocabulary.js?v=adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2';

function indexByStudent(rows, studentId = row => row.studentId) {
  const result = new Map();
  for (const row of rows) {
    const id=studentId(row);
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(row);
  }
  return result;
}

export function buildActivityDashboard({
  masteryDeferred = false, summaryByMembership = null, lifetimePractice = new Map(), students = [], occurrences = [], globalMastery = [], unitMastery = [], activity = [],
  unitChecks = [], awards = [], missions = [], adaptiveCompletions = [], now = new Date(), coverageByUnit, engagementAvailable = true, selectedPeriod = null, detailsPending = false, numberedMerits = null, measure = (_,work) => work()
} = {}) {
  const period = selectedPeriod ?? reportingPeriod('thisWeek', { now });
  const awardedByStudent = indexByStudent(awards);
  const awardedCount = id => new Set((awardedByStudent.get(id)??[])
    .map(a=>Number(a.meritNumber??a.merit_number))).size;
  const merits = detailsPending || numberedMerits ? new Map() : measure('merit-calculation', () => new Map(buildMeritStatus({
    students, occurrences, globalMastery, unitMastery, awards, coverageByUnit, missions, adaptiveCompletions
  }).map(merit => [merit.studentId, merit])));
  if (numberedMerits && !detailsPending) {
    const numberedByStudent = new Map(numberedMerits.students.map(row=>[row.studentId,row]));
    for (const {id} of students) {
      const balance=numberedByStudent.get(id);
      const awarded=balance?.awarded??awardedCount(id);
      const pendingNumbers=balance?.pendingNumbers??[];
      merits.set(id,{awarded,pendingNumbers,pendingEarnings:balance?.pendingEarnings??[],eligibleByProgress:awarded+pendingNumbers.length});
    }
  }
  const events = indexByStudent(activity);
  const checks = indexByStudent(unitChecks);
  const contextual = indexByStudent(unitMastery);
  const global = indexByStudent(globalMastery);
  const missionsByStudent = detailsPending ? null : indexByStudent(missions,row=>row.student_id??row.studentId);
  const adaptive = indexByStudent(adaptiveCompletions.map(a=>({...a,studentId:a.student_id})));

  const rows = students.map(student => {
    const history = summarizeUnitChecks(checks.get(student.id) ?? [], period.asOf);
    const evidence = [...(events.get(student.id) ?? [])];
    for (const check of history) {
      for (const attempt of check.rows) evidence.push({
        id:`${check.unitNumber}:${attempt.attemptNumber}`, appKey:'vocabulary_paraphrase',
        source:'unit-check', occurredAt:attempt.completedAt
      });
    }
    const compact=summaryByMembership?.get(JSON.stringify([student.id,student.classId]));
    const engagement = !compact && engagementAvailable
      ? summarizeEngagement(selectedPeriod ? evidence.filter(row => { const t=timestampOf(row.occurredAt); return t>=period.start && t<period.end; }) : evidence, period, { classId:student.classId, startedAt:student.startedAt })
      : null;
    const merit = merits.get(student.id);
    // Individual analytics reuse scoped, deduplicated reporting evidence.
    let individualUsage;
    function usage(){
      if(compact)return compact.sufficient?compact.individualUsage:null;
      if(!engagement?.sufficient)return null;
      if(individualUsage)return individualUsage;
      const daily=new Map(),areas=new Map();
      let attempts=0;
      for(const row of engagement.visible){
        const at=timestampOf(row.occurredAt);
        if(at<period.start||at>=period.end||at>period.asOf)continue;
        const kind=classifyEvidence(row);
        if(!['answer-attempt','assessment-answer','activity-completion','assessment-completion','writing-submission','time'].includes(kind))continue;
        const day=schoolDay(at);
        if(!daily.has(day))daily.set(day,{day,attempts:0,completed:0,seconds:null});
        const d=daily.get(day);
        if(kind==='time'){d.seconds=(d.seconds??0)+Number(row.activeSeconds);continue;}
        if(!areas.has(row.appKey))areas.set(row.appKey,{appKey:row.appKey,attempts:0,completed:0});
        const area=areas.get(row.appKey);
        if(kind==='answer-attempt'||kind==='assessment-answer'){attempts++;d.attempts++;area.attempts++;}
        else{d.completed++;area.completed++;}
      }
      return individualUsage={attempts,daily:[...daily.values()].sort((a,b)=>a.day.localeCompare(b.day)),areas:[...areas.values()].sort((a,b)=>b.attempts-a.attempts||b.completed-a.completed)};
    }
    let unitPathways;
    return {
      studentId:student.id, displayName:student.displayName, classId:student.classId,
      className:student.className, studentNumber:student.studentNumber,
      lifetimeLastPractice:lifetimePractice.has(student.id)?lifetimePractice.get(student.id):undefined,
      lastPractice:compact?compact.lastPractice??null:engagement?.lastPractice?.occurredAt ?? null,
      lastInteraction:compact?compact.lastInteraction??null:engagement?.lastInteraction?.occurredAt ?? null,
      activeDays:compact?(compact.sufficient?compact.activeDays:null):engagement?.sufficient ? engagement.activeDays : null,
      practiceState:compact?(!compact.sufficient?'insufficient-evidence':compact.activeDays?'recorded':'no-records'):!engagement ? 'retrieval-failure' : !engagement.sufficient ? 'insufficient-evidence'
        : engagement.activeDays ? 'recorded' : 'no-records',
      estimatedSeconds:compact?(compact.sufficient?compact.estimatedSeconds:null):engagement?.sufficient && [...engagement.modules.values()].some(m=>m.estimatedSeconds>0) ? [...engagement.modules.values()].reduce((n,m)=>n+m.estimatedSeconds,0) : null,
      completedActivities:compact?(compact.sufficient?compact.completedActivities:null):engagement?.sufficient ? [...engagement.modules.values()].reduce((n,m)=>n+m.activityCompletions+m.assessmentCompletions+m.writingSubmissions,0) : null,
      learningAreas:compact?compact.learningAreas??[]:engagement?.learningAreas ?? [],
      activeDateKeys:compact?compact.activeDateKeys??[]:engagement ? [...new Set([...engagement.modules.values()].flatMap(m => [...m.activeDays]))].sort() : [],
      recentModule:compact?compact.recentModule??null:engagement?.lastPractice?.appKey ?? null,
      get individualUsage(){return usage();},
      get unitPathways(){
        if(detailsPending||masteryDeferred)return null;
        return unitPathways??=reportUnitPathways(
          occurrences,contextual.get(student.id)??[],global.get(student.id)??[],coverageByUnit,adaptive.get(student.id)??[]
        );
      },
      unitChecks:history, numberedMerits:Boolean(numberedMerits), passedMissions:detailsPending?null:merit.passedMissions, missionHistory:detailsPending||masteryDeferred?null:(missionsByStudent.get(student.id)??[]).map(m=>({unitNumber:Number(m.unit_number??m.unitNumber),pathwayId:m.pathway_id??m.pathwayId,outcome:m.outcome})), awardedMerits:detailsPending?awardedCount(student.id):merit.awarded, eligibleMerits:detailsPending?null:merit.eligibleByProgress,
      pendingMerits:detailsPending?null:merit.pendingNumbers.length, pendingMeritNumbers:detailsPending?null:merit.pendingNumbers,...(!detailsPending&&merit.pendingEarnings?.length?{pendingMeritEarnings:merit.pendingEarnings}:{}),
      recentActivity:compact?compact.recentActivity??[]:engagement?.visible.sort((a,b) => timestampOf(b.occurredAt) - timestampOf(a.occurredAt)).slice(0,12)
        .map(row => ({ occurredAt:row.occurredAt, appKey:row.appKey, label:(row.eventType ?? row.source).replaceAll('_',' ') })) ?? []
    };
  });
  return { students:rows, pendingMerits:detailsPending?null:rows.reduce((sum,row) => sum + row.pendingMerits,0) };
}
