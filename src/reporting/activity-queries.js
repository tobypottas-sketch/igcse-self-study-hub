import { fetchAllRows, fetchAllRowsForIds } from '../vocabulary/teacher-paging.js?v=bounded-reporting-pages-v1';

// The compact RPC is additive; older backends retain the verified legacy path.
export async function fetchClassSummary(client, period, assignedOnly) {
  const {data,error}=await client.rpc('teacher_progress_summary',{
    p_assigned_only:assignedOnly,p_start:new Date(period.start).toISOString(),
    p_end:new Date(period.end).toISOString(),p_as_of:new Date(period.asOf).toISOString()
  });
  if(error){
    if(['PGRST202','42883'].includes(error.code))return null;
    throw Object.assign(Error('Unable to load class summary.'),{code:error.code});
  }
  if(data?.version!==1||!Array.isArray(data.students))throw Error('Invalid class summary response.');
  return data;
}

export function validateClassSummary(data, students){
  const keys=new Set(students.map(s=>JSON.stringify([s.id,s.classId]))), result=new Map();
  for(const row of data.students){
    const key=JSON.stringify([row.studentId,row.classId]);
    if(!keys.has(key)||result.has(key)||typeof row.sufficient!=='boolean'||!Number.isInteger(row.activeDays)||row.activeDays<0||!Number.isInteger(row.completedActivities)||row.completedActivities<0||!Array.isArray(row.learningAreas)||!Array.isArray(row.activeDateKeys)||!Array.isArray(row.recentActivity)||!Array.isArray(row.individualUsage?.daily)||!Array.isArray(row.individualUsage?.areas))throw Error('Invalid class summary row.');
    result.set(key,row);
  }
  // A second simultaneous membership remains insufficient, as in the old model.
  // Never silently convert missing learners into zero participation.
  for(const student of students){
    const key=JSON.stringify([student.id,student.classId]);
    if(!result.has(key))result.set(key,{sufficient:false});
  }
  return result;
}

export async function loadClassSummary(client,students,period,assignedOnly){
  const data=await fetchClassSummary(client,period,assignedOnly);
  return data?validateClassSummary(data,students):null;
}

export async function loadClassEvidence(client, students, period, {assignedOnly=null}={}) {
  const start = new Date(period.start).toISOString();
  const end = new Date(period.end).toISOString();
  const asOf = new Date(period.asOf).toISOString();
  const ids = students.map(student => student.id);
  if (!ids.length) return { memberships:[], evidence:[] };
  if(assignedOnly!==null&&typeof client.rpc==='function'){
    const {data,error}=await client.rpc('teacher_progress_evidence',{
      p_assigned_only:assignedOnly,p_start:start,p_end:end,p_as_of:asOf
    });
    if(!error&&!data?.requiresPaging){
      if(!['memberships','events','missions','submissions'].every(key=>Array.isArray(data?.[key])))
        throw Error('Invalid class evidence response.');
      const permitted=new Set(ids);
      return normalizeClassEvidence(
        data.memberships.filter(row=>permitted.has(row.student_id)),
        data.events.filter(row=>permitted.has(row.user_id)),
        data.missions.filter(row=>permitted.has(row.student_id)),
        data.submissions.filter(row=>permitted.has(row.student_id))
      );
    }
    if(error&&!['PGRST202','42883'].includes(error.code))
      throw Object.assign(Error('Unable to load class evidence.'),{code:error.code});
  }
  const [memberships, events, missions, submissions] = await Promise.all([
    fetchAllRowsForIds(ids, batch => client.from('student_class_memberships')
      .select('id, student_id, class_id, started_at', { count:'exact' }).in('student_id',batch)
      .is('ended_at',null).order('id'), { label:'current memberships' }),
    fetchAllRowsForIds(ids, batch => client.from('activity_events')
      .select('id, attempt_id, user_id, class_id, app_key, event_type, occurred_at, active_seconds, mode, result_type:metadata->>result_type, preview:metadata->>preview, synthetic:metadata->>synthetic', { count:'exact' })
      .in('user_id',batch).gte('occurred_at',start).lt('occurred_at',end).lte('occurred_at',asOf).order('occurred_at').order('id'), { label:'recent activity', concurrency:4 }),
    fetchAllRowsForIds(ids, batch => client.from('vocabulary_missions')
      .select('mission_id, student_id, completed_at', { count:'exact' }).in('student_id',batch)
      .gte('completed_at',start).lt('completed_at',end).lte('completed_at',asOf).order('completed_at').order('mission_id'), { label:'recent missions' }),
    fetchAllRowsForIds(ids, batch => client.from('student_writing_submissions')
      .select('id, student_id, app_key, submitted_at', { count:'exact' }).in('student_id',batch)
      .gte('submitted_at',start).lt('submitted_at',end).lte('submitted_at',asOf).order('submitted_at').order('id'), { label:'recent writing submissions' })
  ]);
  return normalizeClassEvidence(memberships,events,missions,submissions);
}

function normalizeClassEvidence(memberships,events,missions,submissions){
  return {
    memberships,
    evidence:[
      ...events.map(row => ({
        id:row.id, attemptId:row.attempt_id, studentId:row.user_id, classId:row.class_id,
        appKey:row.app_key, eventType:row.event_type, occurredAt:row.occurred_at,
        mode:row.mode, resultType:row.result_type, activeSeconds:row.active_seconds,
        preview:row.preview === 'true' || row.preview === true,
        synthetic:row.synthetic === 'true' || row.synthetic === true
      })),
      ...missions.map(row => ({
        id:row.mission_id, studentId:row.student_id, source:'mission',
        appKey:'vocabulary_paraphrase', occurredAt:row.completed_at
      })),
      ...submissions.map(row => ({
        id:row.id, studentId:row.student_id, source:'submission',
        appKey:row.app_key, occurredAt:row.submitted_at
      }))
    ]
  };
}

export function loadReportingCatalogue(client,{split=false,readiness=false,beforeOccurrences=null}={}) {
  const loadOccurrences=()=>fetchAllRows(() => client.from('vocabulary_unit_occurrences')
      .select('occurrence_id, vocabulary_id, unit_number, unit_title'+(readiness?', set_number, position_in_unit, sense_id':''), { count:'exact' })
      .eq('status','live').eq('active',true).order('occurrence_id'), { label:'published vocabulary occurrences' });
  const requests=[
    beforeOccurrences?beforeOccurrences.then(loadOccurrences):loadOccurrences(),
    fetchAllRows(() => client.from('classes')
      .select('id, class_name, merit_pathways_required', { count:'exact' }).eq('active',true).order('id'), { label:'class merit thresholds' })
  ];
  return split?requests:Promise.all(requests);
}
