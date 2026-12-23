import { saveVocabularyMeritSelection } from '../vocabulary/merit-awards.js?v=adaptive-v3-2c-v1-numbered-merits-v2';
import { filterCurrentVerifiedAdaptiveEvidence } from '../vocabulary/adaptive-current-membership.js?v=adaptive-v3-2c-v1';
import { loadFastMeritSnapshot, numberedMeritAlertsWithDates } from './fast-merit-snapshot.js?v=merit-notification-revision-v1-merit-integrity-v1-numbered-merits-v2-merit-dates-v1';
import { buildActivityDashboard } from './activity-model.js?v=adaptive-v3-2c-v1-merit-integrity-v1-reporting-architecture-v1-cold-v1-numbered-merits-v2-last-practice-v1-individual-analytics-v1-merit-dates-v1-server-summary-v1';
import { buildMeritStatus, loadStaffNumberedMerits } from '../vocabulary/merits.js?v=adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2';

import { loadLifetimePractice } from '../reporting/lifetime-practice.js?v=last-practice-v1';
import { fetchClassSummary, validateClassSummary, loadClassSummary, loadClassEvidence, loadReportingCatalogue } from '../reporting/activity-queries.js?v=adaptive-v3-2c-v1-reporting-architecture-v1-cold-v1-server-summary-v1';
import { loadOverviewCoverage, loadOverviewCatalogueRevision, fetchOverviewRowsForIds } from '../reporting/overview-coverage.js?v=cold-v1-mastery-parallel-v1';
import { reportingPeriod } from '../reporting/periods.js';
import { reportUnitPathways, summarizeUnitChecks } from '../reporting/vocabulary.js?v=adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2';
import { loadReportingCoverage } from '../reporting/pathway-coverage.js?v=adaptive-v3-2c-v1';
import { fetchAllRows, fetchAllRowsForIds } from '../vocabulary/teacher-paging.js?v=bounded-reporting-pages-v1';
import { saveVocabularyMerits } from '../vocabulary/merit-awards.js?v=adaptive-v3-2c-v1-numbered-merits-v2';

const previewAwarded = new Set();

function payloads(rows, type) {
  return (rows ?? []).filter(row => row.record_type === type).map(row => row.payload ?? {});
}

export function shouldUsePreviewFixture() {
  if (typeof globalThis.location === 'undefined') return false;
  const host = String(globalThis.location.hostname ?? '');
  const params = new URLSearchParams(String(globalThis.location.search ?? ''));
  return host === 'igcse-self-study-preview.onrender.com' && params.get('activity_preview') === '1';
}

function previewPending(studentId, meritNumber) {
  return previewAwarded.has(`${studentId}:${meritNumber}`) ? [] : [meritNumber];
}

function previewDashboard(now, meritOnly) {
  const students = [{
    studentId:'preview-student', displayName:'Preview student', classId:'preview-class',
    className:'Preview class', pendingMeritNumbers:previewPending('preview-student',1),
    lastPractice:now.toISOString(), lastInteraction:now.toISOString(), activeDays:1,
    practiceState:'recorded', unitChecks:[], unitPathways:[], awardedMerits:0, eligibleMerits:1
  }].map(student => ({ ...student, pendingMerits:student.pendingMeritNumbers.length }));
  return { students:meritOnly ? students.filter(student => student.pendingMerits) : students,
    pendingMerits:students[0].pendingMerits, preview:true };
}

function loadActivityRows(client, meritOnly, requestedTypes = null, assignedActorId = null, studentId = null) {
  const types = requestedTypes ?? ['student','vocabulary_global_mastery','vocabulary_unit_mastery','merit_award'];
  if (!requestedTypes && !meritOnly) types.push('unit_check');
  return fetchAllRows(() => ({
    async range(from, to) {
      let query = client.rpc('teacher_activity_rows',{p_types:types,p_assigned_only:assignedActorId!==null}, { count:'exact' }).in('record_type',types);
      if(studentId!==null)query=query.eq('payload->>student_id',studentId);
      const result=await query.order('record_type').order('payload').range(from,to);
      if (result.error) throw Object.assign(new Error('Unable to load staff activity records.'), {
        code:result.error.code, status:result.status
      });
      return result;
    }
  }), { label:'staff activity records' });
}

// Only numeric school-email usernames are valid identifiers. Preserve internal zeros.
export function studentNumberFromEmail(email) {
  const match = /^(\d+)@[^@\s]+$/.exec(String(email ?? '').trim());
  return match ? match[1].replace(/^0+(?=\d)/, '') : null;
}

async function loadScopedStudentNumbers(client, students) {
  const ids = [...new Set(students.map(s => s.id).filter(Boolean))];
  const numbers = new Map();
  // The activity RPC supplies the authorised roster; profile RLS remains in force.
  const batches = Array.from({length:Math.ceil(ids.length/100)},(_,i)=>ids.slice(i*100,i*100+100));
  // Bounded parallelism avoids a round trip per chunk without an unbounded burst.
  for (let offset=0;offset<batches.length;offset+=3) await Promise.all(batches.slice(offset,offset+3).map(async batch=>{
    const allowed = new Set(batch);
    try {
      const { data, error } = await client.from('profiles').select('id, school_email').in('id', batch);
      if (error) return;
      for (const row of data ?? []) {
        if (allowed.has(row.id)) numbers.set(row.id, studentNumberFromEmail(row.school_email));
      }
    } catch { /* Missing identifiers must never prevent progress or merit access. */ }
  }));
  return numbers;
}

// Personal notifications are narrower than administrator reporting permissions.
export async function loadAssignedClassIds(client, actorId) {
  if (!actorId) throw Object.assign(new Error('Staff identity is required.'),{code:'42501'});
  const rows = await fetchAllRows(() => ({
    async range(from,to) {
      const result=await client.from('teacher_classes').select('class_id',{count:'exact'}).eq('teacher_id',actorId).order('class_id').range(from,to);
      if(result.error) throw Object.assign(new Error('Unable to verify assigned classes.'),{code:result.error.code,status:result.status});
      return result;
    }
  }),{label:'assigned classes'});
  return new Set(rows.map(row=>row.class_id).filter(Boolean));
}

// Optional display metadata; existing assignment and profile RLS remain authoritative.
export async function loadClassTeacherNames(client, classIds) {
  const allowed = new Set(classIds);
  try {
    const assignments = await fetchAllRowsForIds(classIds, ids => client.from('teacher_classes')
      .select('class_id,teacher_id',{count:'exact'}).in('class_id',ids).order('class_id').order('teacher_id'), {label:'class teachers'});
    const scoped = assignments.filter(a => allowed.has(a.class_id) && a.teacher_id);
    const profiles = await fetchAllRowsForIds(scoped.map(a=>a.teacher_id), ids => client.from('profiles')
      .select('id,display_name,role,active',{count:'exact'}).in('id',ids).order('id'), {label:'teacher names'});
    const byId = new Map(profiles.filter(p=>p.active!==false && ['teacher','admin'].includes(p.role) && p.display_name?.trim()).map(p=>[p.id,p.display_name.trim()]));
    const names = new Map();
    for (const a of scoped) {
      if (!byId.has(a.teacher_id)) continue;
      if (!names.has(a.class_id)) names.set(a.class_id,new Set());
      names.get(a.class_id).add(byId.get(a.teacher_id));
    }
    return new Map([...names].map(([id,values])=>[id,[...values].sort((a,b)=>a.localeCompare(b))]));
  } catch { return new Map(); } // Optional names must not block reporting.
}

// The individual overview already has authorised engagement and merit totals.
// Only the Mastery tab requests lifetime detail, for the selected learner.
// Unit checks are staff-only through the existing scoped RPC; other tables
// retain their existing RLS. Confirm the current class before issuing reads.
export async function loadStudentMasteryDetails(client,{studentId,classId,assignedActorId=null,asOf,measure=(_,work)=>work()}={}){
  if(!studentId||!classId||!Number.isFinite(asOf))throw Error('Invalid student mastery scope.');
  const records=await measure('mastery-authorisation',()=>loadActivityRows(client,false,['student','unit_check'],assignedActorId,studentId));
  if(records.some(row=>row.payload?.student_id!==studentId)||
    !payloads(records,'student').some(row=>row.class_id===classId)){
    throw Object.assign(Error('Student is outside the authorised reporting scope.'),{code:'42501'});
  }
  const read=(table,columns,order,extra=q=>q)=>fetchAllRows(()=>extra(client.from(table)
    .select(columns,{count:'exact'}).eq('student_id',studentId)).order(order),{label:table});
  // Catalogue revision, compact published coverage and occurrence metadata
  // are independent reads. Validate the revision before accepting any snapshot.
  // Begin catalogue validation while the selected learner's evidence transfers.
  const catalogueRequest=Promise.all([
    measure('mastery-catalogue-revision',()=>loadOverviewCatalogueRevision(client)),
    measure('mastery-catalogue-occurrences',()=>fetchAllRows(()=>client.from('vocabulary_unit_occurrences')
      .select('occurrence_id,vocabulary_id,unit_number,unit_title,set_number,position_in_unit,sense_id',{count:'exact'})
      .eq('status','live').eq('active',true).order('occurrence_id'),{label:'published vocabulary occurrences'})),
    measure('mastery-coverage-snapshot',()=>client.from('merit_catalogue_snapshot')
      .select('revision,version,coverage').range(0,0))
  ]).then(async ([revision,occurrences,snapshot])=>({
    occurrences,coverage:await loadOverviewCoverage(client,occurrences,revision,measure,snapshot)
  }));
  const adaptiveRequest=measure('mastery-adaptive',()=>read('vocabulary_verified_adaptive_evidence','student_id,unit_number,pathway_id,set_number,route_version,classification,verified_at,challenge_id,membership_snapshot','pathway_id',q=>q.eq('unit_number',4).order('set_number')).catch(e=>{
    if(['PGRST205','42P01'].includes(e?.code))return [];throw e;
  })).then(async adaptive=>{
    if(adaptive.some(r=>r.student_id!==studentId))throw Object.assign(Error('Unexpected student scope.'),{code:'42501'});
    if(!adaptive.length)return [];
    const members=await measure('mastery-adaptive-membership',()=>fetchAllRows(()=>client.from('vocabulary_set_members')
      .select('unit_number,pathway_id,set_number,occurrence_id',{count:'exact'}).eq('unit_number',4)
      .order('pathway_id').order('set_number').order('occurrence_id'),{label:'published adaptive membership'}));
    return filterCurrentVerifiedAdaptiveEvidence(adaptive,members);
  });
  const [globalRows,unitRows,missions,{occurrences,coverage},verified]=await Promise.all([
    measure('mastery-global',()=>read('vocabulary_global_mastery','student_id,vocabulary_id,status,strand_evidence,recent_error_pattern,updated_at','vocabulary_id')),
    measure('mastery-unit',()=>read('vocabulary_unit_mastery','student_id,occurrence_id,status,contextual_evidence,recent_error_pattern,updated_at','occurrence_id')),
    measure('mastery-missions',()=>read('vocabulary_missions','student_id,unit_number,pathway_id,outcome,completed_at,mission_id','mission_id')),
    catalogueRequest,adaptiveRequest
  ]);
  // Reject an unexpected response rather than including another learner.
  if([globalRows,unitRows,missions].some(rows=>rows.some(r=>r.student_id!==studentId)))
    throw Object.assign(Error('Unexpected student scope.'),{code:'42501'});
  return {
    unitPathways:reportUnitPathways(occurrences.map(r=>({occurrenceId:r.occurrence_id,vocabularyId:r.vocabulary_id,unitNumber:Number(r.unit_number),unitTitle:r.unit_title})),
      unitRows.map(r=>({occurrenceId:r.occurrence_id,status:r.status,contextualEvidence:r.contextual_evidence??{},recentErrorPattern:r.recent_error_pattern,updatedAt:r.updated_at})),
      globalRows.map(r=>({vocabularyId:r.vocabulary_id,status:r.status,strandEvidence:r.strand_evidence??{},recentErrorPattern:r.recent_error_pattern,updatedAt:r.updated_at})),coverage,verified),
    unitChecks:summarizeUnitChecks(payloads(records,'unit_check').map(r=>({unitNumber:Number(r.unit_number),formId:r.form_id,attemptNumber:Number(r.attempt_number),score:Number(r.score),maxScore:Number(r.max_score),completedAt:r.completed_at})),asOf),
    missionHistory:missions.map(m=>({unitNumber:Number(m.unit_number),pathwayId:m.pathway_id,outcome:m.outcome,completedAt:m.completed_at}))
  };
}

export async function loadTeacherActivityData(client, { now = new Date(), meritOnly = false, selectedPeriod = null, onUsageReady = null, onRosterReady = null, assignedActorId = null, loadSharedDetails = (_,fetch) => fetch(), useEvidenceRpc = false, deferMastery = false, measure = (_,work) => work() } = {}) {
  if (shouldUsePreviewFixture()) return previewDashboard(now,meritOnly);

  // Student Progress only: fetch the small authorised roster, check and award payload first.
  // Keep the original full-data path for Staff Administration and the merit notifier.
  const numberedRequest=loadStaffNumberedMerits(client,assignedActorId===null).then(value=>({value}),error=>({error}));
  if (meritOnly) {
    const {value,error}=await numberedRequest;
    if(error)throw error;
    if(value)return numberedMeritAlertsWithDates(value);
  }
  const progressive = !meritOnly && selectedPeriod && typeof onUsageReady === 'function';
  // Fast overview: one scoped compact report plus the existing numbered merit
  // read, launched together. Lifetime practice is part of the compact response. Never load mastery/catalogue rows here.
  if(progressive && useEvidenceRpc && deferMastery){
    const assignedOnly=assignedActorId!==null;
    const [compact,numbered]=await Promise.all([
      measure('compact-overview',()=>fetchClassSummary(client,selectedPeriod,assignedOnly)),
      numberedRequest
    ]);
    if(numbered.error)throw numbered.error;
    if(compact&&numbered.value){
      if(!Array.isArray(compact.roster)||!Array.isArray(compact.classes)||!Array.isArray(compact.vocabUnits)||!Array.isArray(numbered.value.students))throw Error('Invalid compact overview response.');
      const students=compact.roster;
      const validClasses=new Set(compact.classes.map(c=>c.classId));
      if(students.some(s=>!s.id||!validClasses.has(s.classId)))throw Error('Invalid compact roster.');
      const balances=new Set(numbered.value.students.map(s=>s.studentId));
      // Do not represent an absent balance as zero. The legacy route remains
      // available if the numbered service is missing or incomplete.
      if(students.every(s=>balances.has(s.id))){
        const ids=new Set(students.map(s=>s.id));
        const lifetimePractice=new Map((Array.isArray(compact.lifetimePractice)?compact.lifetimePractice:[]).filter(r=>ids.has(r.student_id)).map(r=>[r.student_id,r.last_practice]));
        const summaryByMembership=validateClassSummary(compact,students);
        const dashboard=buildActivityDashboard({summaryByMembership,lifetimePractice,students,numberedMerits:numbered.value,masteryDeferred:true,now,selectedPeriod,measure});
        return {...dashboard,classes:compact.classes,vocabUnits:compact.vocabUnits,masteryDeferred:true};
      }
    }
  }
  const rosterFirst=progressive && typeof onRosterReady==='function';
  const batched = progressive && useEvidenceRpc;
  const revisionRequest = batched ? measure('catalogue-revision', () => loadOverviewCatalogueRevision(client)) : null;
  const [occurrencesRequest, classesRequest] = loadReportingCatalogue(client,{split:true,readiness:batched,beforeOccurrences:revisionRequest});
  const timedOccurrences = measure('catalogue-occurrences', () => occurrencesRequest);
  const catalogue = timedOccurrences.then(value=>({value}),error=>({error}));
  const [records, classes, assigned] = await Promise.all([
    measure('roster', () => loadActivityRows(client, meritOnly, rosterFirst?['student']:progressive?['student','unit_check','merit_award']:null,assignedActorId)),
    classesRequest,
    assignedActorId === null ? null : measure('scope', () => loadAssignedClassIds(client,assignedActorId))
  ]);
  const thresholdByClass = new Map(classes.map(row => [row.id, Number(row.merit_pathways_required) || 2]));
  let rows = records ?? [];
  const scopedClasses=classes.filter(c=>assigned===null||assigned.has(c.id));
  const teacherNamesRequest = progressive ? loadClassTeacherNames(client,scopedClasses.map(c=>c.id)) : Promise.resolve(new Map());
  const students = payloads(rows,'student').filter(row => assigned === null || assigned.has(row.class_id)).map(row => ({
    id:row.student_id,
    displayName:row.display_name,
    classId:row.class_id,
    className:row.class_name,
    meritPathwaysRequired:thresholdByClass.get(row.class_id) ?? 2
  }));
  if(rosterFirst){
    const roster={students:students.map(s=>({studentId:s.id,displayName:s.displayName,classId:s.classId,className:s.className,practiceState:'insufficient-evidence'})),classes:scopedClasses.map(c=>({classId:c.id,className:c.class_name})),vocabUnits:[],detailsPending:true,rosterPendingAnalytics:true};
    if(onRosterReady(roster)===false)return null;
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  const fetchDetailRows=batched?fetchOverviewRowsForIds:fetchAllRowsForIds;
  const loadMissions=()=>fetchDetailRows(students.map(s=>s.id),ids=>client.from('vocabulary_missions').select('mission_id,student_id,unit_number,mission_kind,pathway_id,pathway_stage,set_number,outcome,completed_at',{count:'exact'}).in('student_id',ids).order('mission_id'),{label:'merit missions'}).then(value=>({value}),error=>({error}));
  const loadAdaptive=async()=>{
    const evidence=await fetchDetailRows(students.map(s=>s.id),ids=>client.from('vocabulary_verified_adaptive_evidence')
      .select('student_id,unit_number,pathway_id,set_number,route_version,classification,verified_at,challenge_id,membership_snapshot',{count:'exact'})
      .in('student_id',ids).eq('unit_number',4).order('student_id').order('pathway_id').order('set_number'),
      {label:'scoped verified accelerated completions'}).catch(error=>{
        if(['PGRST205','42P01'].includes(error?.code))return [];
        throw error;
      });
    if(!evidence.length)return [];
    // Never let a current merit notification or teacher report count a retired
    // Set. One bounded shared catalogue query, not one query per learner.
    const members=await fetchAllRows(()=>client.from('vocabulary_set_members')
      .select('unit_number,pathway_id,set_number,occurrence_id',{count:'exact'})
      .eq('unit_number',4).order('pathway_id').order('set_number').order('occurrence_id'),
      {label:'published adaptive membership'});
    return filterCurrentVerifiedAdaptiveEvidence(evidence,members);
  };
  const adaptiveRequest=progressive?null:loadAdaptive().then(value=>({value}),error=>({error}));
  const missionsRequest=progressive?null:loadMissions();
  const lifetimeRequest = progressive && useEvidenceRpc ? measure('lifetime-practice', () => loadLifetimePractice(client,students,assignedActorId!==null)) : Promise.resolve(new Map());
  const numbersRequest = meritOnly ? Promise.resolve(new Map()) : measure('student-numbers', () => loadScopedStudentNumbers(client, students));
  const evidenceRequest = meritOnly ? Promise.resolve(null) : measure('class-evidence', async () => { const period=selectedPeriod ?? reportingPeriod('last30',{now}); const assignedOnly=progressive&&useEvidenceRpc?assignedActorId!==null:null; if(assignedOnly!==null){const summary=await loadClassSummary(client,students,period,assignedOnly);if(summary)return {summary};} return loadClassEvidence(client,students,period,{assignedOnly}); }).then(value=>({value}),error=>({error}));
  if(rosterFirst){
    const extra=await loadActivityRows(client,false,['unit_check','merit_award'],assignedActorId);
    rows=[...rows,...extra];
  }
  const {value:occurrences,error:catalogueError}=await catalogue;
  if(catalogueError)throw catalogueError;
  const scopedIds=new Set(students.map(s=>s.id));
  const normalizeGlobal = source => payloads(source,'vocabulary_global_mastery').filter(row=>scopedIds.has(row.student_id)).map(row => ({
    studentId:row.student_id,
    vocabularyId:row.vocabulary_id,
    status:row.status,
    strandEvidence:row.strand_evidence ?? {},
    recentErrorPattern:row.recent_error_pattern ?? null,
    updatedAt:row.updated_at ?? null
  }));
  const normalizeUnit = source => payloads(source,'vocabulary_unit_mastery').filter(row=>scopedIds.has(row.student_id)).map(row => ({
    studentId:row.student_id,
    occurrenceId:row.occurrence_id,
    status:row.status,
    contextualEvidence:row.contextual_evidence ?? {},
    recentErrorPattern:row.recent_error_pattern ?? null,
    updatedAt:row.updated_at ?? null
  }));
  const unitChecks = payloads(rows,'unit_check').filter(row=>scopedIds.has(row.student_id)).map(row => ({
    studentId:row.student_id,
    unitNumber:Number(row.unit_number),
    formId:row.form_id,
    attemptNumber:Number(row.attempt_number),
    score:Number(row.score),
    maxScore:Number(row.max_score),
    completedAt:row.completed_at
  }));
  const awards = payloads(rows,'merit_award').filter(row=>scopedIds.has(row.student_id)).map(row => ({
    studentId:row.student_id,
    meritNumber:Number(row.merit_number),
    awardedAt:row.awarded_at
  }));
  const normalizedOccurrences = occurrences.map(row => ({
    occurrenceId:row.occurrence_id,
    vocabularyId:row.vocabulary_id,
    unitNumber:Number(row.unit_number),
    unitTitle:row.unit_title
  }));

  if (meritOnly) {
    const coverageByUnit = await loadReportingCoverage(client, normalizedOccurrences);
    const globalMastery=normalizeGlobal(rows),unitMastery=normalizeUnit(rows);
    const mr=await missionsRequest;if(mr.error)throw mr.error;
    const {value:adaptiveCompletions,error:adaptiveError}=await adaptiveRequest;
    if(adaptiveError)throw adaptiveError;
    const status = buildMeritStatus({ missions:mr.value,students, occurrences:normalizedOccurrences, globalMastery, unitMastery, awards, coverageByUnit, adaptiveCompletions });
    const byId = new Map(status.map(row => [row.studentId,row.pendingNumbers]));
    // A student enrolled in more than one of my classes still earns each merit only once.
    const uniqueStudents=[...new Map(students.map(s=>[s.id,s])).values()];
    const alerts = uniqueStudents.map(s => {
      const pendingMeritNumbers = byId.get(s.id) ?? [];
      return {studentId:s.id,displayName:s.displayName,className:s.className,pendingMerits:pendingMeritNumbers.length,pendingMeritNumbers};
    }).filter(s => s.pendingMerits);
    return {students:alerts,pendingMerits:alerts.reduce((sum,s)=>sum+s.pendingMerits,0),...(assigned===null?{}:{assignedClassCount:classes.filter(c=>assigned.has(c.id)).length})};
  }
  const vocabUnits=[...new Map(normalizedOccurrences.map(o=>[o.unitNumber,{unitNumber:o.unitNumber,unitTitle:o.unitTitle}])).values()];
  const teacherNames=await teacherNamesRequest;
  const classList=scopedClasses.map(c=>({classId:c.id,className:c.class_name,teacherNames:teacherNames.get(c.id)??[]}));
  // Non-progressive callers overlap coverage computation with the evidence and number requests.
  const coverageRequest=progressive?null:loadReportingCoverage(client, normalizedOccurrences).then(value=>({value}),error=>({error}));
  const [numbers,evidenceResult,lifetimePractice]=await Promise.all([numbersRequest,evidenceRequest,lifetimeRequest]);
  for (const student of students) student.studentNumber = numbers.get(student.id) ?? null;
  let activity = [];
  let summaryByMembership=null;
  let engagementAvailable = true;
  try {
    if(evidenceResult.error)throw evidenceResult.error;
    const { memberships, evidence, summary } = evidenceResult.value;
    if(summary)summaryByMembership=summary;
    else {
    const current = new Map(memberships.map(row => [row.student_id, row]));
    for (const student of students) {
      const membership = current.get(student.id);
      if (membership?.class_id === student.classId) student.startedAt = membership.started_at;
    }
    activity = evidence;
    }
  } catch(error) {
    if(error?.code==='42501')throw error;
    engagementAvailable = false;
  }
  const common={summaryByMembership,lifetimePractice,students,occurrences:normalizedOccurrences,activity,unitChecks,awards,now,engagementAvailable,selectedPeriod};
  if(progressive){
    const usage=await measure('provisional-model', () => buildActivityDashboard({...common,detailsPending:true}));
    // A false return means the requesting view/account is no longer current.
    if(onUsageReady({...usage,classes:classList,vocabUnits,detailsPending:true})===false)return null;
    // Yield so the browser can paint usage before the heavier detail calculations.
    await new Promise(resolve=>setTimeout(resolve,0));
    const revision=await revisionRequest;
    const rosterKey=JSON.stringify([revision,students.map(s=>[s.id,s.classId,s.meritPathwaysRequired])]);
    const fetchDetails=async()=>{
      const types=['vocabulary_global_mastery','vocabulary_unit_mastery'];
      const loadMastery = batched
        ? () => Promise.all(types.map(type => measure(type, () => loadActivityRows(client,false,[type],assignedActorId)))).then(parts=>parts.flat())
        : () => loadActivityRows(client,false,types,assignedActorId);
      const [detailRows,coverageByUnit,mr,adaptiveCompletions]=await Promise.all([
        measure('mastery',loadMastery),
        batched ? loadOverviewCoverage(client,occurrences,revision,measure) : loadReportingCoverage(client,normalizedOccurrences),
        measure('missions',loadMissions),measure('adaptive',loadAdaptive)
      ]);
      if(mr.error)throw mr.error;
      return {missions:mr.value,globalMastery:normalizeGlobal(detailRows),unitMastery:normalizeUnit(detailRows),coverageByUnit,adaptiveCompletions};
    };
    const details=await (batched&&revision===null?fetchDetails():loadSharedDetails(rosterKey,fetchDetails));
    const {value:numberedMerits,error}=await numberedRequest;
    if(error)throw error;
    const dashboard=await measure('final-model', () => buildActivityDashboard({...common,...details,numberedMerits,measure}));
    return {...dashboard,classes:classList,vocabUnits};
  }
  const coverageResult=await coverageRequest;
  if(coverageResult.error)throw coverageResult.error;
  const mr=await missionsRequest;if(mr.error)throw mr.error;
    const {value:adaptiveCompletions,error:adaptiveError}=await adaptiveRequest;
    if(adaptiveError)throw adaptiveError;
    const {value:numberedMerits,error}=await numberedRequest;
    if(error)throw error;
    const dashboard=buildActivityDashboard({...common,numberedMerits,missions:mr.value,globalMastery:normalizeGlobal(rows),unitMastery:normalizeUnit(rows),coverageByUnit:coverageResult.value,adaptiveCompletions});
  return selectedPeriod ? {...dashboard,classes:classList,vocabUnits} : dashboard;
}

export async function markMeritAwarded(client, studentId, meritNumber) {
  if (shouldUsePreviewFixture()) {
    previewAwarded.add(`${studentId}:${Number(meritNumber)}`);
    return;
  }
  const { data:userData, error:userError } = await client.auth.getUser();
  if (userError || !userData?.user?.id) throw userError ?? new Error('Authentication required.');
  const merit=Number(meritNumber);
  if(!Number.isInteger(merit)||merit<1||merit>1000)throw new Error('Invalid merit award');
  const {data:actor,error:actorError}=await client.from('profiles')
    .select('role,active,must_change_password').eq('id',userData.user.id).single();
  if(actorError||!actor?.active||actor.must_change_password||!['teacher','admin'].includes(actor.role))
    throw new Error('Staff award access required');
  const all=actor.role==='admin';
  // Re-read the current authorised progress and catalogue revision rather
  // than trusting the 30-second homepage notification or a cached UI row.
  const snapshot=await loadFastMeritSnapshot(client,{
    all,fallback:()=>loadTeacherActivityData(client,{meritOnly:true,
      assignedActorId:all?null:userData.user.id})
  });
  const pending=snapshot.students?.find(row=>row.studentId===studentId)?.pendingMeritNumbers??[];
  if(!pending.includes(merit))throw new Error('This merit is no longer eligible; refresh the review');
  await saveVocabularyMerits(client,userData.user.id,studentId,[merit]);
}

export async function markMeritsAwardedBatch(client, entries, expectedActorId) {
  if (shouldUsePreviewFixture()) {
    for (const entry of entries) previewAwarded.add(`${entry.studentId}:${entry.number}`);
    return;
  }
  await saveVocabularyMeritSelection(client, expectedActorId, entries);
}
