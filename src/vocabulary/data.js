import { filterCurrentVerifiedAdaptiveEvidence } from './adaptive-current-membership.js?v=adaptive-v3-2c-v1';
import { registerPathwayCoverage } from './pathway-coverage-store.js';
import { VOCABULARY_PATHWAYS, PATHWAY_STAGES } from './pathway-model.js';
import { evaluateTargetForPathwayStage } from './pathway-planner.js?v=meaning-recovery-v1';
import { withContentMemo } from './session-targets.js?v=meaning-recovery-v1';
import { PAGE_SIZE, fetchAllRows } from './teacher-paging.js?v=bounded-reporting-pages-v1';

function assertNoError(result, message) {
  if (result?.error) throw new Error(message);
  return result?.data ?? [];
}

// A single request returns at most the Data API's row cap. A result exactly that long may have been cut, so it is read again in
// explicit ordered pages; anything shorter is complete as it stands. Readiness counts rows, so a silently cut list would mislead.
async function completeRows(rows, makePagedQuery, label) {
  if (rows.length < PAGE_SIZE) return rows;
  return fetchAllRows(makePagedQuery, { label });
}

export function plannerContent({ occurrences = [], items = [], contexts = [], activities = [] } = {}) {
  const normalizedOccurrences = occurrences.map(row => ({
    occurrenceId:row.occurrence_id,
    vocabularyId:row.vocabulary_id,
    unitNumber:row.unit_number,
    unitTitle:row.unit_title,
    setNumber:row.set_number,
    positionInUnit:row.position_in_unit,
    senseId:row.sense_id
  }));
  const normalizedItems = items.map(row => ({
    vocabularyId:row.vocabulary_id,
    term:row.term,
    partOfSpeech:row.part_of_speech,
    coreMeaning:row.core_meaning,
    senses:row.senses ?? [],
    wordFamily:row.word_family ?? [],
    collocations:row.collocations ?? []
  }));
  const normalizedContexts = contexts.map(row => ({
    contextId:row.context_id,
    vocabularyId:row.vocabulary_id,
    occurrenceId:row.occurrence_id,
    senseId:row.sense_id,
    type:row.context_type,
    text:row.prompt_text,
    targetRewrite:row.target_rewrite,
    acceptedAnswers:row.accepted_answers ?? [],
    misconceptionCategory:row.misconception_category
  }));
  const normalizedActivities = activities.map(row => ({
    activityContentId:row.activity_content_id,
    unitNumber:row.unit_number,
    contentType:row.content_type,
    activityData:row.activity_data ?? {},
    status:row.status
  }));
  const content = {
    occurrences:normalizedOccurrences,
    items:normalizedItems,
    contexts:normalizedContexts,
    activities:normalizedActivities,
    itemsById:Object.fromEntries(normalizedItems.map(row => [row.vocabularyId,row])),
    contextsByOccurrence:{}
  };
  for (const ctx of normalizedContexts) (content.contextsByOccurrence[ctx.occurrenceId] ??= []).push(ctx);
  return content;
}

import { coverageFromServerSetMembers } from '../../supabase/functions/_shared/vocabulary-pathway-sets.js';
export { coverageFromServerSetMembers };

// Complete published Sets drive the ladder. Serviceable remainder words can still be used in free/Mixed Practice.
// Check those only when practice asks for them, using the canonical per-target rules and seed; never during Unit open.
function withPracticeCoverage(coverage, rawContent) {
  let content = null;
  for (const [pathwayId,row] of Object.entries(coverage)) {
    if (!row.available) continue;
    const checked = new Map();
    row.canServeOccurrence = occurrenceId => {
      if (!checked.has(occurrenceId)) {
        content ??= plannerContent(rawContent);
        const target = content.occurrences.find(candidate => candidate.occurrenceId === occurrenceId);
        checked.set(occurrenceId, Boolean(target) && withContentMemo(content, () => PATHWAY_STAGES.every(stage =>
          evaluateTargetForPathwayStage({ pathwayId, stageId:stage.id, content, target, seed:`coverage:${pathwayId}:${stage.id}:${target.occurrenceId}` }).eligible
        )));
      }
      return checked.get(occurrenceId);
    };
  }
  return coverage;
}

// Read only canonical, RLS-scoped verified adaptive completions.
// Older live deployments have not installed the pilot schema yet.
export async function loadVerifiedAdaptiveCompletions(client) {
  const {data,error}=await client.from('vocabulary_verified_adaptive_evidence')
    .select('student_id,unit_number,pathway_id,set_number,route_version,classification,verified_at,challenge_id,membership_snapshot')
    .eq('unit_number',4).order('pathway_id').order('set_number');
  if(error) {
    if(['PGRST205','42P01'].includes(error.code))return [];
    throw new Error('Unable to load verified adaptive mastery evidence: '+(error.code??'query_failed'));
  }
  if (!(data??[]).length) return [];
  // One bounded, published Set read per dashboard, never per-question calls.
  // A historical completion with changed membership stays recorded but cannot
  // count toward current XP, mastery, homework or progress.
  const {data:members,error:membershipError}=await client.from('vocabulary_set_members')
    .select('unit_number,pathway_id,set_number,occurrence_id')
    .eq('unit_number',4).order('pathway_id').order('set_number');
  if (membershipError) throw new Error('Unable to validate current adaptive Set membership: '+(membershipError.code??'query_failed'));
  return filterCurrentVerifiedAdaptiveEvidence(data??[],members??[]);
}

export async function loadVocabularyDashboard(client, options = {}) {
  const occurrencesResult = await client.from('vocabulary_unit_occurrences').select('occurrence_id, vocabulary_id, unit_number, unit_title, set_number, position_in_unit, sense_id, status').eq('status','live').eq('active',true).order('unit_number').order('position_in_unit');
  const occurrences = assertNoError(occurrencesResult, 'Unable to load vocabulary units.');
  if (options.preview === true) return { occurrences, global:[], unit:[], adaptiveCompletions:[] };
  const [globalResult, unitResult, adaptiveCompletions] = await Promise.all([
    client.from('vocabulary_global_mastery').select('vocabulary_id, status, review_due_at, recent_error_pattern, strand_evidence'),
    client.from('vocabulary_unit_mastery').select('occurrence_id, status, recent_error_pattern, contextual_evidence'),
    loadVerifiedAdaptiveCompletions(client)
  ]);
  return { occurrences, global:assertNoError(globalResult, 'Unable to load vocabulary mastery.'),
    unit:assertNoError(unitResult, 'Unable to load unit mastery.'), adaptiveCompletions };
}

export async function loadVocabularyUnit(client, unitNumber, options = {}) {
  const preloaded = Array.isArray(options.occurrences) ? options.occurrences.filter(row => Number(row.unit_number) === Number(unitNumber)) : null;
  const occurrences = preloaded ?? assertNoError(
    await client.from('vocabulary_unit_occurrences').select('occurrence_id, vocabulary_id, unit_number, unit_title, set_number, position_in_unit, sense_id, status').eq('unit_number', unitNumber).eq('status', 'live').eq('active', true).order('position_in_unit'),
    'Unable to load vocabulary unit.'
  );
  const vocabularyIds = [...new Set(occurrences.map(row => row.vocabulary_id))];
  const occurrenceIds = occurrences.map(row => row.occurrence_id);
  const [itemsResult, contextsResult, activitiesResult, setMembersResult] = await Promise.all([
    client.from('vocabulary_items').select('vocabulary_id, term, part_of_speech, core_meaning, senses, word_family, collocations, status').in('vocabulary_id', vocabularyIds).eq('status', 'live'),
    client.from('vocabulary_contexts').select('context_id, vocabulary_id, occurrence_id, sense_id, context_type, prompt_text, target_rewrite, accepted_answers, misconception_category, status').in('occurrence_id', occurrenceIds).eq('status', 'live'),
    client.from('vocabulary_unit_activities').select('activity_content_id, unit_number, content_type, activity_data, status').eq('unit_number', unitNumber).eq('status', 'live'),
    client.from('vocabulary_set_members').select('pathway_id, set_number, position, occurrence_id').eq('unit_number', unitNumber).order('pathway_id').order('set_number').order('position')
  ]);
  const items = await completeRows(assertNoError(itemsResult, 'Unable to load vocabulary items.'), () => client.from('vocabulary_items').select('vocabulary_id, term, part_of_speech, core_meaning, senses, word_family, collocations, status', { count:'exact' }).in('vocabulary_id', vocabularyIds).eq('status', 'live').order('vocabulary_id'), 'vocabulary items');
  const contexts = await completeRows(assertNoError(contextsResult, 'Unable to load vocabulary contexts.'), () => client.from('vocabulary_contexts').select('context_id, vocabulary_id, occurrence_id, sense_id, context_type, prompt_text, target_rewrite, accepted_answers, misconception_category, status', { count:'exact' }).in('occurrence_id', occurrenceIds).eq('status', 'live').order('context_id'), 'vocabulary contexts');
  const activities = await completeRows(assertNoError(activitiesResult, 'Unable to load vocabulary activities.'), () => client.from('vocabulary_unit_activities').select('activity_content_id, unit_number, content_type, activity_data, status', { count:'exact' }).eq('unit_number', unitNumber).eq('status', 'live').order('activity_content_id'), 'vocabulary activities');
  const setMembers = assertNoError(setMembersResult, 'Unable to load vocabulary pathways.');
  registerPathwayCoverage(unitNumber, withPracticeCoverage(coverageFromServerSetMembers(setMembers, occurrences), { occurrences, items, contexts, activities }));
  return { occurrences, items, contexts, activities };
}

export async function loadStudentMastery(client, unitNumber, options = {}) {
  const preloaded = Array.isArray(options.occurrences) ? options.occurrences.filter(row => Number(row.unit_number) === Number(unitNumber)) : null;
  const occurrences = preloaded ?? assertNoError(
    await client.from('vocabulary_unit_occurrences').select('occurrence_id, vocabulary_id, unit_number').eq('unit_number', unitNumber).eq('status', 'live').eq('active', true),
    'Unable to load vocabulary unit.'
  );
  const vocabularyIds = [...new Set(occurrences.map(row => row.vocabulary_id))];
  const occurrenceIds = occurrences.map(row => row.occurrence_id);
  const [globalResult, unitResult] = await Promise.all([
    client.from('vocabulary_global_mastery').select('*').in('vocabulary_id', vocabularyIds),
    client.from('vocabulary_unit_mastery').select('*').in('occurrence_id', occurrenceIds)
  ]);
  return { global:assertNoError(globalResult, 'Unable to load vocabulary mastery.'), unit:assertNoError(unitResult, 'Unable to load unit mastery.') };
}

export async function submitVocabularyAttempt(client, input = {}, { accessToken } = {}) {
  const contentSource = input.contentSource ?? (input.activityContentId ? 'unit_activity' : 'context');
  const body = {
    attemptId:input.attemptId ?? crypto.randomUUID(),
    ...(input.expectedStudentId ? {expectedStudentId:input.expectedStudentId} : {}),
    ...(input.adaptiveChallengeId ? {adaptiveChallengeId:input.adaptiveChallengeId,adaptiveQuestionId:input.adaptiveQuestionId} : {}),
    occurrenceId:input.occurrenceId,
    contextId:input.contextId ?? null,
    activityContentId:input.activityContentId ?? null,
    activityVariantId:input.activityVariantId ?? null,
    contentSource,
    primaryEvidenceTargetId:input.primaryEvidenceTargetId ?? null,
    questionType:input.questionType,
    rawAnswer:input.rawAnswer,
    ...(input.questionType === 'word_definition_match' && typeof input.matchFirstCheckRawAnswer === 'string' ? {matchFirstCheckRawAnswer:input.matchFirstCheckRawAnswer} : {}),
    strands:Array.isArray(input.strands) ? input.strands : undefined,
    evidenceStrength:input.evidenceStrength ?? null,
    supportLevel:input.supportLevel ?? null,
    productive:input.productive === true,
    repeatedGuess:input.repeatedGuess === true,
    firstAttempt:input.firstAttempt !== false,
    retryUsed:input.retryUsed === true,
    recoveredLater:input.recoveredLater === true,
    review:input.review === true,
    preview:input.preview === true,
    pathwayId:input.pathwayId ?? null,
    pathwayStage:input.pathwayStage ?? null,
    servedPathwayStage:input.servedPathwayStage ?? null,
    // Mission fields ride on the attempt so the SERVER can rebuild the mission from its own graded attempts. They are validated as a group
    // (all four or none) and, since the server issues mission identity, an id the server did not issue for this student is rejected.
    ...(input.missionId ? { missionId:input.missionId, missionSize:input.missionSize ?? null, missionKind:input.missionKind ?? null, practiceFamily:input.practiceFamily ?? null } : {})
  };
  const { data, error } = await client.functions.invoke('vocabulary-attempt-action', { body, ...(accessToken ? {headers:{Authorization:'Bearer '+accessToken}} : {}) });
  if (error || !data?.ok) {
    // A non-2xx reply surfaces as `error` with the Response in error.context; read the JSON body so the typed `code` survives.
    let body = data;
    if (!body && typeof error?.context?.json === 'function') { try { body = await error.context.json(); } catch { body = null; } }
    const failure = new Error(body?.error || error?.message || 'Unable to mark vocabulary attempt.');
    const code = body?.code ?? null;
    if (code) failure.code = code;
    throw failure;
  }
  return data;
}

// Engagement data is optional: a missing table, a network blip or a preview session must never block practice.
// Personal bests compare a mission with everything the student did before it, so the whole history is read: explicit 1,000-row
// pages in a stable order with a count check, never one request that the Data API would silently cut at its row cap.
export async function loadVocabularyMissions(client, options = {}) {
  if (options.preview === true || typeof client?.from !== 'function') return [];
  try {
    return await fetchAllRows(
      () => client.from('vocabulary_missions').select('mission_id, unit_number, mission_kind, pathway_id, pathway_stage, practice_family, mission_size, score, stars, best_streak, completed_at, outcome, set_number', { count:'exact' }).order('completed_at', { ascending:true }).order('mission_id', { ascending:true }),
      { label:'missions' }
    );
  } catch { return []; }
}

// Asks the server to rebuild and record a finished mission. It sends the mission id only; the server derives everything else.
export async function recordVocabularyMission(client, missionId) {
  if (!missionId || typeof client?.rpc !== 'function') return null;
  try {
    let result = await client.rpc('record_vocabulary_mission_with_sets', { p_mission_id:missionId });
    // A frontend release may precede the additive RPC migration. Only a missing function permits the old call;
    // auth, validation and uncertain network failures must not cause a second recording request here.
    if (result?.error?.code === 'PGRST202' || result?.error?.code === '42883') {
      result = await client.rpc('record_vocabulary_mission', { p_mission_id:missionId });
    }
    return result?.error ? null : (result?.data ?? null);
  } catch { return null; }
}

// How many merits the teacher has awarded this student (students can read their own rows). Optional and fail-safe.
export async function loadMeritAwardCount(client, options = {}) {
  if (options.preview === true || typeof client?.from !== 'function') return null;
  try {
    const result = await client.from('vocabulary_merit_awards').select('merit_number');
    return result?.error ? null : (result?.data ?? []).length;
  } catch { return null; }
}

// Server-issued mission identity. The client NEVER invents a mission id or seed: it asks, and the server answers with the open mission for this
// slot (resume: same id + same seed) or a fresh one (new, or after an explicit `forceNew`). Returns { missionId, missionSeed, resumed, startedAt }
// or throws; callers must not paper over a failure by creating a second mission.
export async function startVocabularyMission(client, { unitNumber, kind, pathwayId = null, pathwayStage = null, phase = 'stage', forceNew = false, setProgression = false, setNumber = null } = {}) {
  if (typeof client?.rpc !== 'function') throw Object.assign(new Error('Mission service is unavailable.'), { code:'no_rpc' });
  const args = { p_unit_number:unitNumber, p_mission_kind:kind, p_pathway_id:pathwayId, p_pathway_stage:pathwayStage, p_mission_phase:phase, p_new:forceNew === true };
  // A Set mission: the SERVER decides the Set, stage and phase; whatever stage/phase/Set number is sent is only a hint it may ignore.
  if (setProgression === true) { args.p_set_progression = true; args.p_set_number = setNumber; }
  const result = await client.rpc('start_vocabulary_mission', args);
  if (result?.error || !result?.data) throw Object.assign(new Error(result?.error?.message || 'Unable to start the mission.'), { code:'rpc_error', serverMessage:result?.error?.message ?? null });
  const row = result.data;
  if (typeof row.mission_id !== 'string' || typeof row.mission_seed !== 'string') throw Object.assign(new Error('The server returned an invalid mission.'), { code:'bad_mission' });
  return {
    missionId:row.mission_id, missionSeed:row.mission_seed, resumed:row.resumed === true, startedAt:row.started_at ?? null,
    // What the server says this mission IS (authoritative for Set missions).
    pathwayStage:row.pathway_stage ?? null, setNumber:row.set_number ?? null, setPhase:row.set_phase ?? null,
    weakTargetIds:Array.isArray(row.weak_target_ids) ? row.weak_target_ids.map(String) : []
  };
}


/**
 * Server-authorised homework revision. Only the assignment service chooses the
 * ten words and issues a fresh or resumable mission. The UI cannot nominate a
 * different unit, pathway or set for homework credit.
 */
export async function startHomeworkRevisionMission(client, assignmentId, forceNew = false) {
  if (!assignmentId || typeof client?.rpc !== 'function') throw new Error('Homework revision is unavailable.');
  const { data, error } = await client.rpc('homework_start_revision', {
    p_assignment:assignmentId, p_new:forceNew === true
  });
  if (error || !data || !Array.isArray(data.target_ids) || data.target_ids.length !== 10 ||
    new Set(data.target_ids).size !== 10 || typeof data.mission_id !== 'string' ||
    typeof data.mission_seed !== 'string') {
    throw new Error(error?.message || 'Unable to start assigned revision. Your progress is safe.');
  }
  return {
    missionId:data.mission_id, missionSeed:data.mission_seed, resumed:data.resumed === true,
    startedAt:data.started_at ?? null, pathwayStage:'mastery', setNumber:null, setPhase:null,
    weakTargetIds:[], targetIds:data.target_ids
  };
}

// The student's own server-held Set progression for one unit (public.vocabulary_pathway_sets, read-only for students).
// A failure is NOT hidden: the visible journey must come from the server, so the caller shows an error rather than guessing a stage.
export async function loadPathwaySets(client, unitNumber, options = {}) {
  if (options.preview === true || typeof client?.from !== 'function') return [];
  const result = await client.from('vocabulary_pathway_sets').select('pathway_id, unit_number, set_number, stage, phase, status, completed_stages, weak_target_ids, advanced_with_support, support_flags').eq('unit_number', unitNumber).order('pathway_id').order('set_number');
  if (result?.error) throw new Error('Unable to load your pathway progress. Check your connection and try again.');
  return result?.data ?? [];
}

// The server-held Set membership for one unit (public.vocabulary_set_members, read-only for students). It is the authority for whether a
// Set mission can count, so the client compares its own Sets with it before starting one. A read failure returns null ("unknown"): the
// server still enforces membership, so practice is not blocked by an unreadable table.
export async function loadSetMembers(client, unitNumber, options = {}) {
  if (options.preview === true || typeof client?.from !== 'function') return null;
  try {
    const result = await client.from('vocabulary_set_members').select('pathway_id, set_number, position, occurrence_id').eq('unit_number', unitNumber);
    if (result?.error || !Array.isArray(result?.data)) return null;
    return result.data;
  } catch { return null; }
}
