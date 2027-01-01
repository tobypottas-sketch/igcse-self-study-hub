import { createClient } from 'npm:@supabase/supabase-js@2.117.3';
import { applyEvidence, markCuratedAnswer, spotMeaningChangeMarking, successClearsRecentError } from '../_shared/vocabulary-engine.js';
import { completeParaphraseBlank } from '../_shared/vocabulary-phrase-blank.js';
import { glossInContextMarking, typeInPassageMarking, upgradePassageMarking, itemStageMarking } from '../_shared/vocabulary-stage-marking.js';
import { applyPathwayAttempt, freshPathwayProgress, currentPathwayStage } from '../_shared/vocabulary-pathway-progress.js';
import { authoritativeSupportLevel, assertContextQuestionMatchesContextType, assertUnitActivityQuestionMatchesContentType, assertWritingTaskMatchesQuestionType, buildStoredAttemptMetadata, strandForQuestionType, validateVocabularyAttempt } from './validation.js';

const CORS = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS'
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers:CORS });
const MAX_MASTERY_COMMIT_ATTEMPTS = 3;

const ACTIVITY_EVIDENCE: Record<string, { strands:string[]; evidenceStrength:string; productive:boolean }> = {
  meaning_match:{ strands:['meaning'], evidenceStrength:'light', productive:false },
  definition_to_word:{ strands:['meaning','recognition'], evidenceStrength:'light', productive:false },
  word_definition_match:{ strands:['meaning','recognition'], evidenceStrength:'light', productive:false },
  drag_word_definition:{ strands:['meaning','recognition'], evidenceStrength:'light', productive:false },
  drag_definition_word:{ strands:['meaning','recognition'], evidenceStrength:'light', productive:false },
  which_situation_fits:{ strands:['meaning','context'], evidenceStrength:'medium', productive:false },
  type_word_from_definition:{ strands:['meaning','recognition'], evidenceStrength:'medium', productive:false },
  gap_fill_bank:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  drag_word_sentence:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  type_missing_word:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  spell_word:{ strands:['recognition','meaning'], evidenceStrength:'medium', productive:false },
  spell_in_context:{ strands:['recognition','context'], evidenceStrength:'strong', productive:false },
  choose_word_sentence:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  context_sentence_match:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  word_family_choice:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  word_family_match:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  spelling_choice:{ strands:['recognition'], evidenceStrength:'light', productive:false },
  spelling_cue_match:{ strands:['recognition','meaning'], evidenceStrength:'light', productive:false },
  spelling_rebuild:{ strands:['recognition'], evidenceStrength:'medium', productive:false },
  precision_choice:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  precision_match:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  meaning_in_context:{ strands:['context','meaning'], evidenceStrength:'medium', productive:false },
  correct_usage:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  collocation_builder:{ strands:['recognition','production'], evidenceStrength:'strong', productive:true },
  word_family_switch:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  question_text_bridge:{ strands:['context','paraphrasing'], evidenceStrength:'medium', productive:false },
  find_evidence:{ strands:['context'], evidenceStrength:'medium', productive:false },
  phrase_match:{ strands:['paraphrasing'], evidenceStrength:'light', productive:false },
  build_paraphrase:{ strands:['paraphrasing'], evidenceStrength:'medium', productive:false },
  complete_paraphrase:{ strands:['paraphrasing'], evidenceStrength:'medium', productive:false },
  rewrite_phrase:{ strands:['paraphrasing','production'], evidenceStrength:'very_strong', productive:true },
  same_idea:{ strands:['paraphrasing'], evidenceStrength:'medium', productive:false },
  spot_meaning_change:{ strands:['paraphrasing','context'], evidenceStrength:'medium', productive:false },
  build_same_idea:{ strands:['paraphrasing'], evidenceStrength:'medium', productive:false },
  rewrite_idea:{ strands:['paraphrasing','production'], evidenceStrength:'very_strong', productive:true },
  improve_vocabulary:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  explain_another_way:{ strands:['paraphrasing','production'], evidenceStrength:'very_strong', productive:true },
  // Stage Contract v2 (Job 8). Evidence parity: each new task keeps the strands and strength of the task it replaces on the ladder.
  gloss_in_context_type:{ strands:['context','meaning'], evidenceStrength:'medium', productive:false },
  type_in_passage:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  word_family_identify:{ strands:['recognition'], evidenceStrength:'light', productive:false },
  family_multi_form:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  precision_type_cued:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  upgrade_passage:{ strands:['context','recognition'], evidenceStrength:'medium', productive:false },
  spot_the_error:{ strands:['recognition'], evidenceStrength:'light', productive:false }
};
const sentenceAnswerTypes = new Set(['which_situation_fits','correct_usage']);

function firstNamedKey(raw: string | undefined): string {
  if (!raw) throw new Error('Missing Supabase key configuration.');
  const parsed = JSON.parse(raw);
  const value = parsed.default ?? Object.values(parsed)[0];
  if (typeof value !== 'string' || !value) throw new Error('Invalid Supabase key configuration.');
  return value;
}

function globalMasteryFromRow(row: any) {
  return {
    status:row?.status ?? 'new',
    strandEvidence:row?.strand_evidence ?? {},
    successfulProductions:row?.successful_productions ?? 0,
    productionContextIds:row?.production_context_ids ?? [],
    productionActivityTypes:row?.production_activity_types ?? [],
    unscaffoldedProductions:row?.unscaffolded_productions ?? 0,
    recentErrorCount:row?.recent_error_pattern ? 1 : 0,
    recoveryCount:0,
    reviewStage:row?.review_stage ?? 0,
    reviewFailureCount:row?.review_failure_count ?? 0,
    reviewDueAt:row?.review_due_at ?? null
  };
}

function unitDetail(row: any) {
  return row?.contextual_evidence && typeof row.contextual_evidence === 'object' ? row.contextual_evidence : {};
}

function unitMasteryFromRow(row: any) {
  const detail = unitDetail(row);
  return {
    status:row?.status ?? 'new',
    strandEvidence:detail.strandEvidence ?? {},
    successfulProductions:detail.successfulProductions ?? 0,
    productionContextIds:detail.productionContextIds ?? [],
    productionActivityTypes:detail.productionActivityTypes ?? [],
    unscaffoldedProductions:detail.unscaffoldedProductions ?? 0,
    recentErrorCount:detail.recentErrorCount ?? (row?.recent_error_pattern ? 1 : 0),
    recoveryCount:detail.recoveryCount ?? 0,
    reviewStage:0,
    reviewFailureCount:0,
    reviewDueAt:null
  };
}

function nextErrorPattern(previousPattern: unknown, marked: any, evidence: any): string | null {
  if (!marked.correct) return marked.misconceptionCategory ?? 'retrieval_failure';
  return successClearsRecentError(evidence) ? null : (previousPattern ? String(previousPattern) : null);
}
function strings(value: unknown): string[] { return Array.isArray(value) ? value.map(item => String(item ?? '').trim()).filter(Boolean) : []; }
function evidenceContract(questionType: string) {
  const designed = ACTIVITY_EVIDENCE[questionType];
  if (designed) return designed;
  const strand = strandForQuestionType(questionType);
  return { strands:[strand], evidenceStrength:null, productive:strand === 'production' };
}
function pathwayOperation(questionType: string): string {
  if (['word_definition_match','drag_word_definition','drag_definition_word'].includes(questionType)) return 'semantic_match';
  if (['gap_fill_bank','drag_word_sentence'].includes(questionType)) return 'supported_context_gap';
  if (questionType === 'context_sentence_match') return 'context_match';
  if (['definition_to_word','meaning_match'].includes(questionType)) return 'meaning_recognition';
  if (questionType === 'type_word_from_definition') return 'meaning_retrieval';
  if (['phrase_match','same_idea'].includes(questionType)) return 'paraphrase_recognition';
  if (['build_paraphrase','build_same_idea'].includes(questionType)) return 'paraphrase_build';
  if (['word_family_choice','word_family_match'].includes(questionType)) return 'word_family_discrimination';
  if (['precision_choice','precision_match'].includes(questionType)) return 'precision_discrimination';
  if (['spelling_choice','spelling_cue_match'].includes(questionType)) return 'spelling_recognition';
  if (questionType === 'spelling_rebuild') return 'spelling_manipulation';
  if (questionType === 'spell_in_context') return 'spelling_context_retrieval';
  if (['rewrite_phrase','rewrite_idea','explain_another_way'].includes(questionType)) return 'independent_production';
  return questionType;
}
function phraseMarking(data: any, questionType: string) {
  const variants = strings(data?.acceptedVariants);
  if (questionType === 'complete_paraphrase') {
    // Same deterministic blank the client builder shows: the changed language, not the unchanged tail.
    const blank = completeParaphraseBlank(data);
    return { acceptedAnswers:blank ? [blank.answer] : [String(data?.equivalentPhrase ?? '')], distractors:[] };
  }
  return { acceptedAnswers:[String(data?.equivalentPhrase ?? ''), ...variants].filter(Boolean), distractors:strings(data?.commonMeaningDistortions).map(text => ({ text, misconceptionCategory:'meaning_confusion' })) };
}
function ideaMarking(data: any, questionType: string, activityVariantId: string | null) {
  const acceptedAnswers = strings(data?.accurateParaphrases);
  const distractors = Array.isArray(data?.distractors) ? data.distractors : [];
  if (questionType !== 'same_idea') return { acceptedAnswers, distractors };
  if (!activityVariantId) throw new Error('Same Idea activity variant is required.');
  const index = Number(activityVariantId.slice(1));
  if (!Number.isInteger(index) || index < 0 || index >= acceptedAnswers.length) throw new Error('Same Idea activity variant is invalid.');
  return { acceptedAnswers:[acceptedAnswers[index]], distractors };
}
function questionTextMarking(data: any, activityVariantId: string | null, questionType: string) {
  const questions = Array.isArray(data?.questions) ? data.questions : [];
  if (!activityVariantId) throw new Error('Question ↔ Text activity variant is required.');
  const index = Number(activityVariantId.slice(1));
  if (!Number.isInteger(index) || index < 0 || index >= questions.length) throw new Error('Question ↔ Text activity variant is invalid.');
  const selected = questions[index];
  if (questionType === 'question_text_bridge') return { acceptedAnswers:[String(selected?.question ?? '').trim()].filter(Boolean), distractors:[] };
  return { acceptedAnswers:strings(selected?.evidenceSpans), distractors:[] };
}
function unitActivityMarking(activity: any, questionType: string, activityVariantId: string | null) {
  assertUnitActivityQuestionMatchesContentType(activity?.content_type, questionType);
  const data = activity?.activity_data && typeof activity.activity_data === 'object' ? activity.activity_data : {};
  if (activity.content_type === 'phrase_set') return phraseMarking(data, questionType);
  if (activity.content_type === 'idea_set' && questionType === 'spot_meaning_change') return spotMeaningChangeMarking(data, activityVariantId);
  if (activity.content_type === 'idea_set') return ideaMarking(data, questionType, activityVariantId);
  if (activity.content_type === 'question_text') return questionTextMarking(data, activityVariantId, questionType);
  if (activity.content_type === 'writing_set') {
    assertWritingTaskMatchesQuestionType(data.taskType, questionType);
    return { acceptedAnswers:strings(data.acceptedAnswers), distractors:[] };
  }
  throw new Error('Unsupported vocabulary unit activity content type.');
}
function itemMarking(item: any, sense: any, questionType: string, activityVariantId: string | null = null) {
  const term = String(item?.term ?? '').trim();
  if (!term) throw new Error('Vocabulary term is missing.');
  if (['definition_to_word','drag_definition_word','spell_word','type_word_from_definition','spelling_choice','spelling_cue_match'].includes(questionType)) return { acceptedAnswers:[term], distractors:[] };
  if (questionType === 'spelling_rebuild') return { acceptedAnswers:[term, Array.from(term).join(' ')], distractors:[] };
  if (['word_family_identify','spot_the_error','family_multi_form'].includes(questionType)) {
    const marking = itemStageMarking({ item, sense, questionType, activityVariantId });
    if (!marking) throw new Error('Vocabulary stage activity is not available for this word.');
    return marking;
  }
  if (['word_definition_match','drag_word_definition'].includes(questionType)) {
    const meanings = [String(sense?.meaning ?? '').trim(), String(item?.core_meaning ?? '').trim(), ...strings(sense?.acceptedParaphrases)].filter(Boolean);
    if (!meanings.length) throw new Error('Vocabulary meaning is missing.');
    return { acceptedAnswers:[...new Set(meanings)], distractors:[] };
  }
  throw new Error('Unsupported item-backed vocabulary question type.');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status:204, headers:CORS });
  if (req.method !== 'POST') return json({ error:'Method not allowed' }, 405);
  let authenticatedUserId: string | null = null;
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error:'Authentication required' }, 401);
    const url = Deno.env.get('SUPABASE_URL');
    if (!url) throw new Error('Missing SUPABASE_URL.');
    const publishableKey = firstNamedKey(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS'));
    const secretKey = firstNamedKey(Deno.env.get('SUPABASE_SECRET_KEYS'));

    const callerClient = createClient(url, publishableKey, { global:{ headers:{ Authorization:authHeader } }, auth:{ persistSession:false, autoRefreshToken:false } });
    const { data:callerData, error:callerError } = await callerClient.auth.getUser();
    if (callerError || !callerData.user) return json({ error:'Invalid session' }, 401);
    authenticatedUserId = callerData.user.id;

    const adminClient = createClient(url, secretKey, { auth:{ persistSession:false, autoRefreshToken:false } });
    const { data:profile, error:profileError } = await adminClient.from('profiles').select('role, active').eq('id', callerData.user.id).single();
    if (profileError || !profile?.active) return json({ error:'Active account required' }, 403);

    const requestBody = await req.json();
    if (requestBody?.expectedStudentId != null && requestBody.expectedStudentId !== callerData.user.id)
      return json({ ok:false, error:'Pending progress belongs to another account.', code:'account_mismatch' }, 403);
    const input = validateVocabularyAttempt(requestBody);
    const staff = profile.role === 'teacher' || profile.role === 'admin';
    if (input.preview && !staff) return json({ error:'Teacher or admin preview required' }, 403);
    if (!input.preview && profile.role !== 'student') return json({ error:'Student account required for mastery updates' }, 403);

    const { data:occurrence, error:occurrenceError } = await adminClient.from('vocabulary_unit_occurrences').select('occurrence_id, vocabulary_id, unit_number, sense_id, status, active').eq('occurrence_id', input.occurrenceId).eq('status', 'live').eq('active', true).single();
    if (occurrenceError || !occurrence) return json({ error:'Live vocabulary target not found' }, 404);

    // Ordinary content-backed questions can fetch independent catalogue rows in one
    // network round-trip wave. Keep adaptive authorization and mission checks in
    // their existing order; never cache authoritative catalogue or mastery data.
    const readContext = () => adminClient.from('vocabulary_contexts').select('context_id, occurrence_id, sense_id, context_type, prompt_text, accepted_answers, misconception_category, status').eq('context_id', input.contextId).eq('status','live').single();
    const readActivity = () => adminClient.from('vocabulary_unit_activities').select('activity_content_id, unit_number, content_type, activity_data, status').eq('activity_content_id', input.activityContentId).eq('unit_number', occurrence.unit_number).eq('status','live').single();
    const [{ data:item, error:itemError }, prefetchedContext, prefetchedActivity] = await Promise.all([
      adminClient.from('vocabulary_items').select('vocabulary_id, term, core_meaning, senses, word_family, collocations, status').eq('vocabulary_id', occurrence.vocabulary_id).eq('status','live').single(),
      !input.adaptiveChallengeId && input.contentSource === 'context' ? readContext() : Promise.resolve(null),
      !input.adaptiveChallengeId && input.contentSource === 'unit_activity' ? readActivity() : Promise.resolve(null)
    ]);
    if (itemError || !item) return json({ error:'Vocabulary content not found' }, 404);
    const sense = Array.isArray(item.senses) ? item.senses.find((candidate: any) => candidate?.senseId === occurrence.sense_id) : null;
    if (!sense) return json({ error:'Vocabulary sense not found' }, 400);

    // Adaptive questions are not client-authored missions: resolve both immutable
    // identities against server-stored assignments BEFORE accepting an answer.
    // This is in addition to transaction-local validation by the activity-event
    // trigger, which prevents a concurrent settlement from racing the commit.
    let adaptiveAssignment: any = null;
    if (input.adaptiveChallengeId) {
      if (occurrence.unit_number !== 4 || !['meaning','context'].includes(input.pathwayId ?? ''))
        return json({ error:'Adaptive route is outside the pilot scope' }, 403);
      const { data:challenge, error:challengeError } = await adminClient.from('vocabulary_adaptive_challenges')
        .select('challenge_id,student_id,unit_number,pathway_id,stage,status,route_version,expires_at')
        .eq('challenge_id',input.adaptiveChallengeId).maybeSingle();
      if (challengeError || !challenge || challenge.student_id !== callerData.user.id)
        return json({ error:'Adaptive challenge was not issued to you' }, 403);
      if (challenge.status !== (challenge.stage === 'recall' ? 'open' : 'recall_verified')
        || challenge.route_version !== 1 || Date.parse(challenge.expires_at) <= Date.now())
        return json({ error:'Adaptive challenge is not accepting attempts' }, 409);
      if (challenge.pathway_id !== input.pathwayId || challenge.stage !== input.pathwayStage
        || input.servedPathwayStage !== challenge.stage)
        return json({ error:'Adaptive pathway stage mismatch' }, 400);
      const { data:assignment, error:assignmentError } = await adminClient.from('vocabulary_adaptive_assignments')
        .select('question_id,stage,occurrence_id,question_family,content_source,context_id,activity_content_id')
        .eq('challenge_id',input.adaptiveChallengeId).eq('question_id',input.adaptiveQuestionId).maybeSingle();
      if (assignmentError || !assignment || assignment.stage !== challenge.stage
        || assignment.occurrence_id !== input.occurrenceId || assignment.question_family !== input.questionType
        || assignment.content_source !== input.contentSource
        || (assignment.context_id ?? null) !== (input.contextId ?? null)
        || (assignment.activity_content_id ?? null) !== (input.activityContentId ?? null))
        return json({ error:'Unassigned adaptive question or content' }, 400);
      adaptiveAssignment = assignment;
    }

    let markingContext: any;
    let evidenceContentId: string;
    let contextualEvidenceId: string | null = null;
    let primaryEvidenceTargetId: string | null = occurrence.vocabulary_id;

    if (input.contentSource === 'unit_activity') {
      const { data:activity, error:activityError } = prefetchedActivity ?? await readActivity();
      if (activityError || !activity) return json({ error:'Live vocabulary unit activity not found' }, 404);
      const data = activity.activity_data && typeof activity.activity_data === 'object' ? activity.activity_data : {};
      const linkedVocabularyIds = strings(data.linkedVocabularyIds);
      const curatedPrimary = data.primaryEvidenceTargetId ? String(data.primaryEvidenceTargetId) : null;
      if (!linkedVocabularyIds.includes(occurrence.vocabulary_id)) return json({ error:'Vocabulary unit activity is not linked to this target' }, 400);
      if (input.primaryEvidenceTargetId && input.primaryEvidenceTargetId !== curatedPrimary) return json({ error:'Primary evidence target does not match curated activity' }, 400);
      primaryEvidenceTargetId = curatedPrimary;
      if (primaryEvidenceTargetId && primaryEvidenceTargetId !== occurrence.vocabulary_id) return json({ error:'Curated primary evidence target does not match occurrence' }, 400);
      let marking: any;
      if (input.questionType === 'upgrade_passage') {
        assertUnitActivityQuestionMatchesContentType(activity.content_type, input.questionType);
        assertWritingTaskMatchesQuestionType(data.taskType, input.questionType);
        const { data:rows, error:rowsError } = await adminClient.from('vocabulary_unit_activities').select('activity_content_id, content_type, activity_data').eq('unit_number', occurrence.unit_number).eq('content_type', 'writing_set').eq('status', 'live');
        if (rowsError) throw new Error('Unable to read vocabulary unit activities.');
        marking = upgradePassageMarking({ activityContentId:activity.activity_content_id, activityRows:rows ?? [], vocabularyId:occurrence.vocabulary_id, activityVariantId:input.activityVariantId });
        if (!marking) return json({ error:'Precision Mastery pair is invalid' }, 400);
      } else {
        marking = unitActivityMarking(activity, input.questionType, input.activityVariantId);
      }
      markingContext = { contextId:activity.activity_content_id, activityContentId:activity.activity_content_id, ...marking };
      evidenceContentId = activity.activity_content_id;
      if (data.taskType === 'language_bank_context') contextualEvidenceId = activity.activity_content_id;
    } else if (input.contentSource === 'context') {
      const { data:context, error:contextError } = prefetchedContext ?? await readContext();
      if (contextError || !context || context.occurrence_id !== occurrence.occurrence_id || context.sense_id !== occurrence.sense_id) return json({ error:'Vocabulary context does not match target' }, 400);
      assertContextQuestionMatchesContextType(context.context_type, input.questionType);
      let acceptedAnswers: string[];
      let slotAnswers: string[][] | null = null;
      if (input.questionType === 'gloss_in_context_type') {
        const marking = glossInContextMarking({ item, sense, contextRow:context });
        if (!marking) return json({ error:'Vocabulary mastery sentence is not available for this activity' }, 400);
        acceptedAnswers = marking.acceptedAnswers;
      } else if (input.questionType === 'type_in_passage') {
        const marking = typeInPassageMarking({ item, sense, contextRow:context });
        if (!marking) return json({ error:'The curated passage for this activity is not available' }, 400);
        acceptedAnswers = marking.acceptedAnswers;
        slotAnswers = marking.slotAnswers;
      } else if (input.questionType === 'meaning_in_context') {
        const masteryContext = (Array.isArray(sense.masteryContexts) ? sense.masteryContexts : [])
          .find((record: any) => String(record?.contextId ?? '') === context.context_id);
        const designated = String(masteryContext?.meaning ?? '').trim();
        acceptedAnswers = designated ? [designated] : [];
      } else {
        acceptedAnswers = sentenceAnswerTypes.has(input.questionType) ? [String(context.prompt_text ?? '').trim()].filter(Boolean) : (context.accepted_answers ?? []);
      }
      markingContext = { contextId:context.context_id, acceptedAnswers, ...(slotAnswers ? { slotAnswers } : {}) };
      evidenceContentId = context.context_id;
      contextualEvidenceId = context.context_id;
    } else {
      const marking = itemMarking(item, sense, input.questionType, input.activityVariantId);
      markingContext = { ...marking };
      evidenceContentId = `item:${item.vocabulary_id}:${occurrence.sense_id}`;
    }

    const marked = markCuratedAnswer({ item:{ vocabularyId:item.vocabulary_id }, sense, context:markingContext, questionType:input.questionType, rawAnswer:input.rawAnswer });
    const contract = evidenceContract(input.questionType);
    const strand = contract.strands[0] ?? strandForQuestionType(input.questionType);
    const supportLevel = authoritativeSupportLevel(input);
    const evidence = {
      strand, strands:contract.strands, evidenceStrength:contract.evidenceStrength, supportLevel,
      productive:contract.productive, repeatedGuess:input.repeatedGuess, correct:marked.correct,
      firstAttempt:input.firstAttempt, retryUsed:input.retryUsed, recoveredLater:input.recoveredLater,
      contextId:contextualEvidenceId,
      activityContentId:input.contentSource === 'unit_activity' ? evidenceContentId : null,
      questionType:input.questionType, activityType:input.questionType, review:input.review
    };

    // Mission identity is server-issued. An attempt that names a mission must name one this student was issued and that is still open;
    // a forged, client-minted, other-student, closed or abandoned mission id is refused. Attempts with NO mission id (timed and other
    // practice) are unaffected. Neither the mission seed nor anything else about the mission can influence marking.
    if (input.missionId && !input.preview) {
      const { data:start, error:startError } = await adminClient.from('vocabulary_mission_starts').select('mission_id, student_id, status, mission_kind, pathway_id').eq('mission_id', input.missionId).maybeSingle();
      if (startError) throw new Error('Unable to verify the mission.');
      if (!start || start.student_id !== callerData.user.id || start.mission_kind !== input.missionKind || (start.mission_kind === 'pathway' && start.pathway_id !== (input.pathwayId ?? null))) {
        return json({ ok:false, error:'That mission was not issued to you.', code:'mission_not_issued' }, 403);
      }
      if (start.status !== 'open') return json({ ok:false, error:'That mission is closed.', code:'mission_not_open' }, 409);
    }

    if (input.preview) return json({ ok:true, preview:true, correct:marked.correct, misconceptionCategory:marked.misconceptionCategory, strand, strands:contract.strands, supportLevel });

    const shouldUpdateTargetMastery = input.contentSource === 'item' || input.contentSource === 'context' || primaryEvidenceTargetId === occurrence.vocabulary_id;
    const now = new Date();
    const attemptId = input.attemptId ?? crypto.randomUUID();
    const metadata: Record<string, unknown> = buildStoredAttemptMetadata({
      unitNumber:occurrence.unit_number, strand, questionType:input.questionType,
      firstAttempt:input.firstAttempt, retryUsed:input.retryUsed, recoveredLater:input.recoveredLater,
      correct:marked.correct, misconceptionCategory:marked.misconceptionCategory,
      matchFirstCheckCorrect:input.matchFirstCheckRawAnswer===null?null:markCuratedAnswer({item:{vocabularyId:item.vocabulary_id},sense,context:markingContext,questionType:input.questionType,rawAnswer:input.matchFirstCheckRawAnswer}).correct,
      evidenceStrength:contract.evidenceStrength, supportLevel,
      vocabularyId:occurrence.vocabulary_id, occurrenceId:occurrence.occurrence_id,
      pathwayId:input.pathwayId, pathwayStage:input.pathwayStage, servedPathwayStage:input.servedPathwayStage,
      missionId:input.missionId, missionSize:input.missionSize, missionKind:input.missionKind, practiceFamily:input.practiceFamily
    });

    if (adaptiveAssignment) {
      metadata.adaptive_challenge_id = input.adaptiveChallengeId;
      metadata.adaptive_question_id = input.adaptiveQuestionId;
      metadata.adaptive_content_source = input.contentSource;
      metadata.adaptive_content_id = input.contentSource === 'context' ? input.contextId
        : (input.contentSource === 'unit_activity' ? input.activityContentId : evidenceContentId);
      // Stable retry proof: the authoritative server hashes the actual typed
      // response, never a browser-provided digest. Different answers using the
      // same attempt identity must not return a new calculation. The HMAC key is
      // server-only, so staff who can read attempt metadata cannot test guesses.
      const signature=[input.adaptiveChallengeId,input.adaptiveQuestionId,attemptId,
        String(input.rawAnswer??'').trim().toLocaleLowerCase('en')].join(':');
      const hmacKey=await crypto.subtle.importKey('raw',new TextEncoder().encode(secretKey),
        {name:'HMAC',hash:'SHA-256'},false,['sign']);
      const bytes=await crypto.subtle.sign('HMAC',hmacKey,new TextEncoder().encode(signature));
      metadata.adaptive_answer_digest=[...new Uint8Array(bytes)]
        .map(value=>value.toString(16).padStart(2,'0')).join('');
    }

    let nextGlobal: any = null;
    let nextUnit: any = null;
    let nextPathwayProgress: any = null;
    let globalRecentErrorPattern: string | null = null;
    let unitRecentErrorPattern: string | null = null;

    for (let commitAttempt = 0; commitAttempt < MAX_MASTERY_COMMIT_ATTEMPTS; commitAttempt += 1) {
      let globalRow: any = null;
      let unitRow: any = null;
      let unitContextualEvidence: any = null;

      if (shouldUpdateTargetMastery) {
        const [globalResult, unitResult] = await Promise.all([
          adminClient.from('vocabulary_global_mastery').select('*').eq('student_id', callerData.user.id).eq('vocabulary_id', occurrence.vocabulary_id).maybeSingle(),
          adminClient.from('vocabulary_unit_mastery').select('*').eq('student_id', callerData.user.id).eq('occurrence_id', occurrence.occurrence_id).maybeSingle()
        ]);
        if (globalResult.error || unitResult.error) throw new Error('Unable to read vocabulary mastery.');
        globalRow = globalResult.data;
        unitRow = unitResult.data;

        nextGlobal = applyEvidence(globalMasteryFromRow(globalRow), evidence, now);
        nextUnit = applyEvidence(unitMasteryFromRow(unitRow), { ...evidence, review:false }, now);
        globalRecentErrorPattern = nextErrorPattern(globalRow?.recent_error_pattern, marked, evidence);
        unitRecentErrorPattern = nextErrorPattern(unitRow?.recent_error_pattern, marked, evidence);
        const previousDetail = unitDetail(unitRow);
        const pathwayProgress = previousDetail.pathwayProgress && typeof previousDetail.pathwayProgress === 'object' ? previousDetail.pathwayProgress : {};
        // Challenge evidence is recorded separately and must not manufacture
        // standard stage credit or premature reward/reporting eligibility.
        if (input.pathwayId && !input.adaptiveChallengeId) {
          const previousPathway = pathwayProgress[input.pathwayId] ?? freshPathwayProgress();
          const questionIdentity = input.contentSource === 'item'
            ? attemptId
            : `${evidenceContentId}:${input.questionType}:${input.activityVariantId ?? ''}`;
          nextPathwayProgress = applyPathwayAttempt(previousPathway, {
            stageId:input.pathwayStage,
            servedStageId:input.servedPathwayStage,
            correct:marked.correct,
            firstAttempt:input.firstAttempt,
            retryUsed:input.retryUsed,
            supportLevel,
            contentId:questionIdentity,
            contextId:contextualEvidenceId,
            promptKey:`${evidenceContentId}:${input.activityVariantId ?? input.questionType}`,
            activityType:input.questionType,
            operation:pathwayOperation(input.questionType),
            contextSensitive:input.pathwayId === 'context' && input.pathwayStage === 'apply'
          });
        }
        unitContextualEvidence = {
          strandEvidence:nextUnit.strandEvidence,
          successfulProductions:nextUnit.successfulProductions,
          productionContextIds:nextUnit.productionContextIds,
          productionActivityTypes:nextUnit.productionActivityTypes,
          unscaffoldedProductions:nextUnit.unscaffoldedProductions,
          recentErrorCount:nextUnit.recentErrorCount,
          recoveryCount:nextUnit.recoveryCount,
          pathwayProgress:input.pathwayId && !input.adaptiveChallengeId ? { ...pathwayProgress, [input.pathwayId]:nextPathwayProgress } : pathwayProgress
        };
      }

      const commitPayload: Record<string, unknown> = {
        student_id:callerData.user.id,
        attempt_id:attemptId,
        update_mastery:shouldUpdateTargetMastery,
        seen_at:now.toISOString(),
        app_key:'vocabulary_paraphrase',
        event_type:'question_attempt',
        activity_id:`${occurrence.occurrence_id}:${evidenceContentId}:${input.questionType}${input.activityVariantId ? `:${input.activityVariantId}` : ''}`,
        skill:strand,
        set_id:`unit-${occurrence.unit_number}`,
        mode:'practice',
        strong:marked.correct && input.firstAttempt && supportLevel === 'none',
        score:marked.correct ? 1 : 0,
        max_score:1,
        metadata
      };

      if (shouldUpdateTargetMastery) Object.assign(commitPayload, {
        vocabulary_id:occurrence.vocabulary_id,
        occurrence_id:occurrence.occurrence_id,
        expected_global_exists:Boolean(globalRow),
        expected_unit_exists:Boolean(unitRow),
        expected_global_updated_at:globalRow?.updated_at ?? null,
        expected_unit_updated_at:unitRow?.updated_at ?? null,
        global_status:nextGlobal.status,
        global_strand_evidence:nextGlobal.strandEvidence,
        successful_productions:nextGlobal.successfulProductions,
        production_context_ids:nextGlobal.productionContextIds,
        production_activity_types:nextGlobal.productionActivityTypes,
        unscaffolded_productions:nextGlobal.unscaffoldedProductions,
        review_stage:nextGlobal.reviewStage,
        review_due_at:nextGlobal.reviewDueAt,
        review_failure_count:nextGlobal.reviewFailureCount,
        global_error_pattern:globalRecentErrorPattern,
        unit_status:nextUnit.status,
        unit_contextual_evidence:unitContextualEvidence,
        unit_error_pattern:unitRecentErrorPattern
      });

      const { data:commitResult, error:commitError } = await adminClient.rpc('commit_vocabulary_attempt', { p_payload:commitPayload });
      if (commitError || !commitResult) {
        // Log only the server/database failure and account ID, never the student's answer or credentials.
        console.error('vocabulary-attempt-action commit rejected', { userId:authenticatedUserId, code:commitError?.code ?? null, reason:commitError?.message ?? 'No commit result' });
        throw new Error('Unable to save vocabulary attempt.');
      }

      if (commitResult.duplicate === true) {
        const [actualGlobalResult, actualUnitResult] = shouldUpdateTargetMastery ? await Promise.all([
          adminClient.from('vocabulary_global_mastery').select('status, review_due_at, recent_error_pattern').eq('student_id', callerData.user.id).eq('vocabulary_id', occurrence.vocabulary_id).maybeSingle(),
          adminClient.from('vocabulary_unit_mastery').select('status, recent_error_pattern, contextual_evidence').eq('student_id', callerData.user.id).eq('occurrence_id', occurrence.occurrence_id).maybeSingle()
        ]) : [{ data:null, error:null }, { data:null, error:null }];
        if (actualGlobalResult.error || actualUnitResult.error) throw new Error('Unable to read saved vocabulary mastery.');
        const actualGlobal = actualGlobalResult.data;
        const actualUnit = actualUnitResult.data;
        const actualPathway = input.pathwayId ? actualUnit?.contextual_evidence?.pathwayProgress?.[input.pathwayId] ?? null : null;
        return json({
          ok:true, duplicate:true, correct:marked.correct, misconceptionCategory:marked.misconceptionCategory,
          strand, strands:contract.strands, supportLevel, masteryUpdated:shouldUpdateTargetMastery,
          globalStatus:actualGlobal?.status ?? null, unitStatus:actualUnit?.status ?? null,
          globalRecentErrorPattern:actualGlobal?.recent_error_pattern ?? null,
          unitRecentErrorPattern:actualUnit?.recent_error_pattern ?? null,
          reviewDueAt:actualGlobal?.review_due_at ?? null, recovery:input.recoveredLater && marked.correct,
          pathwayId:input.pathwayId, pathwayProgress:actualPathway, pathwayStage:actualPathway ? currentPathwayStage(actualPathway) : null
        });
      }

      if (commitResult.conflict === true) {
        if (commitAttempt + 1 >= MAX_MASTERY_COMMIT_ATTEMPTS) throw new Error('Vocabulary mastery changed while saving. Please retry.');
        continue;
      }

      return json({
        ok:true, duplicate:false, correct:marked.correct, misconceptionCategory:marked.misconceptionCategory,
        strand, strands:contract.strands, supportLevel, masteryUpdated:shouldUpdateTargetMastery,
        globalStatus:nextGlobal?.status ?? null, unitStatus:nextUnit?.status ?? null,
        globalRecentErrorPattern, unitRecentErrorPattern,
        reviewDueAt:nextGlobal?.reviewDueAt ?? null, recovery:input.recoveredLater && marked.correct,
        pathwayId:input.pathwayId, pathwayProgress:nextPathwayProgress,
        pathwayStage:nextPathwayProgress ? currentPathwayStage(nextPathwayProgress) : null
      });
    }

    throw new Error('Unable to save vocabulary attempt after concurrent mastery changes.');
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Unexpected error';
    // Errors were previously returned only to the browser; retain a server-side diagnostic
    // for support cases where students cannot access developer tools.
    console.error('vocabulary-attempt-action rejected', { userId:authenticatedUserId, reason });
    return json({ error:reason }, 400);
  }
});
