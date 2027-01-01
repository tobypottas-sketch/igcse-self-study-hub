import { startGatedVocabularyTiming, VOCABULARY_ACTIVE_TIME_V2_ENABLED } from './active-learning-browser.js?v=active-learning-v2-r3';
import { createAdaptiveJourney, readAdaptiveJourneyRoute } from './adaptive-journey.js?v=adaptive-v3-2c-v1-init-r1-adaptive-visual-r1-exam-v1-skills-v2-pathway-alignment-v1-durable-p0-v1';
import { missionMeritProgress, loadStudentNumberedMerits, numberedStudentMeritCopy } from './merits.js?v=adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2';
import {renderMeritV3Home,simulatedMeritV3Balance} from './merit-v3-ui.js?v=merit-v3-intro-v1';
import {updateLeaderboardModal,markLeaderboardTabPending} from './rewards-leaderboard-modal.js?v=player-avatars-v1';
import {ensureRewardsDashboard} from './rewards-home-layout.js';
import { getSupabaseClient } from '../supabase.js';
import { loadStudentVocabularyProgress, summariseVocabularyProgress, sampleVocabularyProgress, renderStudentVocabularyProgress } from './student-progress.js?v=adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2';
import { loadVocabularyDashboard, loadVerifiedAdaptiveCompletions, loadMeritAwardCount, loadVocabularyMissions, loadVocabularyUnit, loadStudentMastery, loadPathwaySets, loadSetMembers, recordVocabularyMission, startVocabularyMission, startHomeworkRevisionMission, submitVocabularyAttempt } from './data.js?v=homework-revision-p0-r1-durable-p0-v1';
import { achievements as buildAchievements, bestAndAim, computeXp, describeEngagement, evaluateMission, levelFor, meritProgress, nextChallenge, progressSnapshot, weeklyGoal } from './engagement-model.js?v=adaptive-v3-2c-v1-unit4-xp-merit-integrity-v1-numbered-merits-v2';
import { markAchievementsSeen, newAchievements } from './achievements-seen.js';
import { trackVocabularyEvent } from './tracking.js';
import { buildSupportStep } from './scaffolding.js';
import { streakMomentum } from './engagement-copy.js';
import { completeAttempt, createSession, expireSession, isSessionComplete, missionProgress } from './session.js?v=targeted-round-v1';
import { buildTargetPracticeQuestion, buildTimedMixedQuestion, selectEligiblePriorityTargets } from './session-targets.js?v=meaning-recovery-v1';
import { planMixedReviewQuestion } from './mixed-review.js?v=meaning-recovery-v1';
import { planPathwayQuestion } from './pathway-planner.js?v=meaning-recovery-v1';
import { buildUnitPathwayStates } from './pathway-view-model.js';
import { setsFromCoverage, compareSetMembership, MEMBERSHIP } from './pathway-sets.js';
import { activeSetStep, buildSetPathwayStates, buildWordSetStates, describeNext, groupSetRows, missionTargetIds, projectSettlement } from './set-progress.js';
import { MISSION_SIZE } from './stage-progression.js';
import { VOCABULARY_PATHWAYS } from './pathway-model.js';
import { registeredPathwayCoverage, servedByAnyLivePathway } from './pathway-coverage-store.js';
import { buildSessionFinishModel } from './session-finish-model.js';
import { mountGames } from './games/games-controller.js';
import { buildUnitProgress, renderAchievementsSheet, renderEngagementStrip, renderSessionSummary, renderVocabularyError, renderPracticeSheet, renderVocabularyHome, renderVocabularyQuestion, renderVocabularyUnit, renderVocabularyWords, supportiveFeedback } from './views.js?v=unit10-bank-count-v1-adaptive-visual-r1-exam-v1-skills-v2-pathway-alignment-v1-durable-p0-v1';
import { deriveLearningStage } from './learning-stage.js';
import { createAttemptPersistence, createAttemptJournal, progressRecoveryMessage } from './attempt-persistence.js?v=durable-p0-v1';
import { buildMatchSet, checkMatchSet, finishedMatchState, newMatchState, revealMatchSet, tapMatchItem, pairMatchItems } from './match-set.js';
import { installMatchDrag, matchDragJustEnded } from './match-drag.js';
import { activityFamily } from './activity-families.js';
import { MIN_SHORT_MISSION, familyTargets, loadLastChoice, pathwayPracticeOptions, restrictOptionsToStep, saveLastChoice } from './pathway-choice.js?v=meaning-recovery-v1';
import { loadSeenContent, saveSeenContent } from './seen-content.js';
import { derivePresentationNonce, orderMissionTargets } from './mission-seed.js';
import { clearMission, loadMission, saveMission, createMissionSettlementJournal, usedFromObject, usedToObject } from './mission-cache.js?v=durable-p0-v1';
import { acquireMission } from './mission-lifecycle.js';
import { playCompletionSequence } from './completion-sequence.js';
import { playCue, setSoundEnabled, soundEnabled } from './sound.js';
import { matchKeyTarget, renderMatchSet, repaintMatchSet } from './match-set-view.js';
import { applyEvidence, markCuratedAnswer, encodeSlotAnswer } from '../../supabase/functions/_shared/vocabulary-engine.js';

const root = document.getElementById('vocabularyApp');
const state = {
  client:null, profile:null, preview:false, dashboard:null, units:[], currentUnitNumber:null, currentUnitTitle:null, content:null,
  globalMastery:{}, unitMastery:{}, session:null, queue:[], current:null, practiceFocus:null, pathwayId:null, pathwayStage:null, pathwayChoice:null, mixedReview:false, homeworkAssignmentId:null, homeworkRevision:false, homeworkTargetRound:null, missions:[], meritAwarded:null, engagementSnapshot:null,
  recentActivities:new Map(), usedContentIds:new Map(), recoveryNeeded:new Set(), clock:null, activeSeconds:0, lastInteractionAt:Date.now(), activeTimer:null, timedPreviousActivityType:null,
  setRows:[], setStep:null, missionCorrect:new Set(), userKey:null, finishPending:false, handoffPending:false, unitCache:new Map(), setMemberCache:new Map(), attempts:null, unitRequest:0, loadingUnit:null
};

function occurrence(row) { return { occurrenceId:row.occurrence_id, vocabularyId:row.vocabulary_id, unitNumber:row.unit_number, unitTitle:row.unit_title, setNumber:row.set_number, positionInUnit:row.position_in_unit, senseId:row.sense_id }; }
function item(row) { return { vocabularyId:row.vocabulary_id, term:row.term, partOfSpeech:row.part_of_speech, coreMeaning:row.core_meaning, senses:row.senses ?? [], wordFamily:row.word_family ?? [], collocations:row.collocations ?? [] }; }
function context(row) { return { contextId:row.context_id, vocabularyId:row.vocabulary_id, occurrenceId:row.occurrence_id, senseId:row.sense_id, type:row.context_type, text:row.prompt_text, targetRewrite:row.target_rewrite, acceptedAnswers:row.accepted_answers ?? [], misconceptionCategory:row.misconception_category }; }
function unitActivity(row) { return { activityContentId:row.activity_content_id, unitNumber:row.unit_number, contentType:row.content_type, activityData:row.activity_data ?? {}, status:row.status }; }
function mastery(row) {
  return {
    status:row?.status ?? 'new', strandEvidence:row?.strand_evidence ?? {}, recentErrorCount:row?.recent_error_pattern ? 1 : 0,
    recentErrorPattern:row?.recent_error_pattern ?? null, reviewDueAt:row?.review_due_at ?? null,
    successfulProductions:row?.successful_productions ?? 0, productionContextIds:row?.production_context_ids ?? [],
    productionActivityTypes:row?.production_activity_types ?? [], unscaffoldedProductions:row?.unscaffolded_productions ?? 0,
    recoveryCount:0, reviewStage:row?.review_stage ?? 0, reviewFailureCount:row?.review_failure_count ?? 0
  };
}
function freshMastery() {
  return {
    status:'new', strandEvidence:{ meaning:0, recognition:0, context:0, paraphrasing:0, production:0 }, recentErrorCount:0,
    recentErrorPattern:null, reviewDueAt:null, successfulProductions:0, productionContextIds:[], productionActivityTypes:[],
    unscaffoldedProductions:0, recoveryCount:0, reviewStage:0, reviewFailureCount:0
  };
}
function mapBy(rows, key, transform = value => value) { return Object.fromEntries(rows.map(row => [row[key], transform(row)])); }
// ---- Server-held Sets-of-10 progression -------------------------------------------------------------------------------------------
// The VISIBLE journey (which Set, which stage, which kind of mission comes next) is read from public.vocabulary_pathway_sets and nowhere
// else. Per-word evidence (globalMastery / unitMastery) keeps being updated and recorded exactly as before, but never picks a stage.
function unitCoverage() { return registeredPathwayCoverage(state.currentUnitNumber) ?? {}; }
function setPathwayStates(occurrences = state.content?.occurrences ?? []) { return buildSetPathwayStates({ occurrences, coverageByPathway:unitCoverage(), setRows:visibleSetRows() }); }
function pathwaySets(pathwayId) {
  const authored = (state.content?.occurrences ?? []).map(row => row.occurrenceId);
  return setsFromCoverage(pathwayId, unitCoverage()[pathwayId] ?? { available:true, occurrenceIds:authored }, authored);
}
function visibleSetRows() {
  const verified = (state.dashboard?.adaptiveCompletions ?? []).filter(row => Number(row.unit_number) === state.currentUnitNumber);
  return [...state.setRows, ...verified.map(row => ({ ...row, stage:'mastery', phase:'stage', status:'maintain', completed_stages:[] }))];
}
function pathwayStep(pathwayId) { return activeSetStep({ sets:pathwaySets(pathwayId), rowsForPathway:groupSetRows(visibleSetRows())[pathwayId] ?? {} }); }
function occurrencesByIds(ids) { const byId = new Map((state.content?.occurrences ?? []).map(row => [row.occurrenceId, row])); return ids.map(id => byId.get(id)).filter(Boolean); }
async function refreshSetRows() {
  if (state.preview || !state.currentUnitNumber) return;
  state.setRows = await loadPathwaySets(state.client, state.currentUnitNumber);
  markSetRowsFresh(state.currentUnitNumber);
  const cached = state.unitCache.get(state.currentUnitNumber); if (cached) cached.setRows = state.setRows;
}
// Set rows read from the server a moment ago are as good as a re-read for DISPLAY (the pathway popup). Anything that can change a Set
// (an answer, a finished mission) clears this, and the launch guard always re-reads, so a launch never trusts it.
const SET_ROWS_FRESH_MS = 20000;
function markSetRowsFresh(unitNumber) { state.setRowsFresh = { unitNumber, at:Date.now() }; }
function setRowsAreFresh() { const fresh = state.setRowsFresh; return Boolean(fresh && fresh.unitNumber === state.currentUnitNumber && Date.now() - fresh.at < SET_ROWS_FRESH_MS); }
function wordSetStatesFor(pathwayId) { return buildWordSetStates({ occurrences:state.content?.occurrences ?? [], coverageByPathway:unitCoverage(), setRows:visibleSetRows() })[pathwayId] ?? {}; }

function decoratePreview() {
  if (!state.preview || !root) return;
  const shell = root.querySelector?.('.vocab-shell');
  if (!shell || shell.querySelector?.('[data-staff-preview-banner]')) return;
  const topbar = shell.querySelector?.('.vocab-topbar');
  const banner = document.createElement('aside');
  banner.className = 'vocab-preview-banner'; banner.dataset.staffPreviewBanner = 'true';
  banner.innerHTML = '<div><strong>STAFF PREVIEW</strong><span>Results are not recorded and will not affect student analytics.</span></div><a class="vocab-button" href="'+(new URLSearchParams(window.location.search).get('sandbox')==='1'?'./admin-sandbox.html':'./vocabulary.html')+'">'+(new URLSearchParams(window.location.search).get('sandbox')==='1'?'Back to Student Sandbox':'Back to teacher analytics')+'</a>';
  if (topbar?.after) topbar.after(banner); else shell.prepend(banner);
}
function showSyncWarning(error) {
  state.saveError = progressRecoveryMessage(error);
  console.error('Vocabulary progress sync failed', state.saveError.reference);
  renderSyncWarning();
}
// Every screen render replaces the root, so while a save is blocked the warning is put back on each new question.
function renderSyncWarning() {
  const shell = root?.querySelector?.('.vocab-shell');
  if (!shell || shell.querySelector?.('[data-vocab-sync-warning]')) return;
  const warning = document.createElement('aside'); warning.className = 'vocab-sync-warning'; warning.dataset.vocabSyncWarning = 'true'; warning.setAttribute('role', 'status');
  const text = state.saveError ?? progressRecoveryMessage(null);
  warning.innerHTML = '<strong>Progress not yet confirmed</strong><span data-save-message></span><small class="vocab-sync-warning__reason"></small><button type="button" class="vocab-link" data-action="retry-save">Try saving again</button>';
  warning.querySelector('[data-save-message]').textContent = text.message;
  warning.querySelector('small').textContent = 'Reference: '+text.reference;
  shell.prepend(warning);
}
async function recoverSettlements() {
  if (state.preview || !state.userKey) return;
  try {
    const journal=createMissionSettlementJournal(state.userKey);
    const pendingRecords=journal.read();
    if(!pendingRecords.length){state.pendingSettlements=0;return;}
    const {data,error}=await state.client.auth.getSession();
    if (error || data?.session?.user?.id!==state.userKey) return;
    for(const pending of pendingRecords) {
      const result=await recordVocabularyMission(state.client,pending.missionId);
      if(!result) continue; // Keep unresolved evidence; never fabricate a settlement or award.
      if(loadMission(state.userKey,pending.slot)?.missionId===pending.missionId) clearMission(state.userKey,pending.slot);
      journal.remove(pending.missionId);
    }
    state.pendingSettlements=journal.read().length;
  } catch { state.pendingSettlements=null; }
}
function renderSettlementWarning() {
  if(!state.pendingSettlements) return;
  const shell=root?.querySelector?.('.vocab-shell');
  if(!shell||shell.querySelector('[data-pending-settlement]'))return;
  const note=document.createElement('aside');note.dataset.pendingSettlement='true';note.className='vocab-sync-warning';note.setAttribute('role','status');
  note.textContent='One or more missions are awaiting server confirmation. If this continues, tell your teacher.';
  shell.prepend(note);
}
function clearSyncWarning() { state.saveError = null; root?.querySelectorAll?.('[data-vocab-sync-warning]')?.forEach?.(node => node.remove()); }
// Apply only what the server reports. Progression is never advanced client-side for an unsaved answer.
function applyServerAttemptResult(entry, result) {
  const { occurrenceId, vocabularyId, missionSlot, completeTarget, nextAsk, completionCandidate } = entry.context;
  // The final pending answer may be acknowledged after the 12-hour layout cache expires.
  // Preserve the settlement intention independently; the server still verifies all ten targets.
  if (completionCandidate && missionSlot && entry.payload.missionId && !result.missionDetached && result.correct === entry.localCorrect) createMissionSettlementJournal(state.userKey).write(entry.payload.missionId,missionSlot);
  if (missionSlot && entry.payload.missionId && !result.missionDetached && result.correct === entry.localCorrect) {
    const cached = loadMission(state.userKey, missionSlot);
    if (cached?.missionId === entry.payload.missionId) {
      const done = completeTarget ? [...new Set([...cached.completedTargetIds, occurrenceId])] : cached.completedTargetIds;
      const correct = completeTarget && result.correct ? [...new Set([...(cached.correctTargetIds ?? []), occurrenceId])] : cached.correctTargetIds;
      const asks = nextAsk == null ? cached.asks : {...cached.asks, [occurrenceId]:Math.max(nextAsk, cached.asks?.[occurrenceId] ?? 0)};
      if (!saveMission(state.userKey, missionSlot, {...cached, completedTargetIds:done, correctTargetIds:correct, asks})) throw new Error('Unable to confirm progress on this device.');
      if(cached.targetIds.length===10 && cached.targetIds.every(id=>done.includes(id))) createMissionSettlementJournal(state.userKey).write(entry.payload.missionId,missionSlot);
    }
  }
  if (result.globalStatus) {
    const currentGlobal = state.globalMastery[vocabularyId] ?? freshMastery();
    state.globalMastery[vocabularyId] = { ...currentGlobal, status:result.globalStatus, reviewDueAt:result.reviewDueAt, recentErrorCount:result.globalRecentErrorPattern ? 1 : 0, recentErrorPattern:result.globalRecentErrorPattern ?? null };
  }
  const previousUnit = state.unitMastery[occurrenceId] ?? { contextualEvidence:{} };
  if (result.unitStatus) state.unitMastery[occurrenceId] = { ...previousUnit, status:result.unitStatus, recentErrorPattern:result.unitRecentErrorPattern ?? null };
  if (result.pathwayProgress && result.pathwayId) {
    const latestUnit = state.unitMastery[occurrenceId] ?? previousUnit;
    const previousDetail = latestUnit.contextualEvidence ?? {};
    state.unitMastery[occurrenceId] = { ...latestUnit, contextualEvidence:{ ...previousDetail, pathwayProgress:{ ...(previousDetail.pathwayProgress ?? {}), [result.pathwayId]:result.pathwayProgress } } };
  }
}
// The server refuses attempts that name a mission it did not issue to this student or that is no longer open (another device started a new
// one, the mission went stale, ...). The student's answer is still real evidence, so the SAME attempt id is re-sent as ordinary practice with no
// mission fields: it is saved, the queue is not blocked, and it simply cannot count towards that mission.
async function submitAttempt(payload) {
  const owner = state.userKey;
  const send = async answer => {
    if (!owner) return submitVocabularyAttempt(state.client, answer); // isolated controller tests
    const { data, error } = await state.client.auth.getSession();
    const session = data?.session;
    if (error || !session?.access_token || session.user?.id !== owner) throw new Error('Sign in to the original account to recover progress.');
    return submitVocabularyAttempt(state.client, { ...answer, expectedStudentId:owner }, { accessToken:session.access_token });
  };
  try { return await send(payload); }
  catch (error) {
    if (payload.missionId && (error?.code === 'mission_not_open' || error?.code === 'mission_not_issued')) {
      state.missionLost = payload.missionId;
      const { missionId, missionSize, missionKind, practiceFamily, ...ordinary } = payload;
      const result = await send(ordinary);
      return {...result, missionDetached:result.duplicate !== true};
    }
    throw error;
  }
}
function attempts() {
  return state.attempts ??= createAttemptPersistence({
    submit:submitAttempt,
    journal:state.userKey && !state.preview ? createAttemptJournal(state.userKey) : null,
    apply:applyServerAttemptResult,
    onBlocked:showSyncWarning,
    onRecovered:clearSyncWarning,
    onMismatch:(entry, result) => console.warn('Vocabulary marking differed from the local check; the server result was kept.', { local:entry.localCorrect, server:result?.correct })
  });
}
function buildUnits(dashboard) {
  const grouped = new Map(); const global = mapBy(dashboard.global, 'vocabulary_id'); const unit = mapBy(dashboard.unit, 'occurrence_id');
  for (const row of dashboard.occurrences) { if (!grouped.has(row.unit_number)) grouped.set(row.unit_number, { unitNumber:row.unit_number, unitTitle:row.unit_title, occurrences:[] }); grouped.get(row.unit_number).occurrences.push(row); }
  return [...grouped.values()].sort((a,b) => a.unitNumber - b.unitNumber).map(group => ({ unitNumber:group.unitNumber, unitTitle:group.unitTitle, ...buildUnitProgress({ occurrences:group.occurrences, unitMastery:unit, globalMastery:global }) }));
}
// Level, weekly goal, merit progress and achievements, all derived from mission rows plus the pathway progress already loaded.
function engagementData(missions = state.missions ?? []) {
  const dashboard = state.dashboard;
  const snapshot = dashboard ? progressSnapshot({ occurrences:dashboard.occurrences ?? [], unitMastery:mapBy(dashboard.unit ?? [], 'occurrence_id'), globalMastery:mapBy(dashboard.global ?? [], 'vocabulary_id'), adaptiveCompletions:dashboard.adaptiveCompletions ?? [], preserveStandardRewards:true }) : null;
  state.engagementSnapshot = snapshot;
  return { snapshot, xp:computeXp({ missions, snapshot }), list:buildAchievements({ missions, snapshot }) };
}
function homeEngagement() {
  if (state.preview || !state.dashboard) return null;
  const { snapshot, xp, list } = engagementData();
  const level = state.studentLedgerXp === null ? xp :
    Number.isSafeInteger(state.studentLedgerXp?.earned) ? levelFor(state.studentLedgerXp.earned) : null;
  if (!level) return null;
  return { level, weekly:weeklyGoal(state.missions ?? []), merit:state.meritUnavailable ? {copy:'School merit progress is temporarily unavailable.'} : state.numberedMerits ? numberedStudentMeritCopy(state.numberedMerits) : missionMeritProgress(state.missions ?? [],snapshot?.masteredPathwayCount ?? 0,state.meritAwarded,state.dashboard.adaptiveCompletions ?? []), achievementsUnlocked:list.filter(item => item.unlocked).length, achievementsTotal:list.length, newCount:newAchievements(list, state.userKey).length };
}
function openAchievements() {
  if (root?.querySelector?.('[data-achievements-backdrop]')) return;
  const { list } = engagementData();
  state.achievementsReturn = root.querySelector?.('[data-action="open-achievements"]') ?? null;
  root.insertAdjacentHTML('beforeend', renderAchievementsSheet(list));
  markAchievementsSeen(list, state.userKey);
  root.querySelector?.('[data-achievements-badge], .vocab-engage-home__new')?.remove?.();
  root.querySelector?.('[data-achievements-sheet] [data-autofocus]')?.focus?.();
}
// Reward-shop Phase 1 lives only in staff preview; never expose mock balances to students.
async function showRewardsPreview(category='all') {
  if (!state.preview) return;
  const { renderRewardsPreview } = await import('./rewards-view.js');
  renderRewardsPreview(root, { category });
}
function closeAchievements() {
  const sheet = root?.querySelector?.('[data-achievements-backdrop]'); if (!sheet) return;
  sheet.remove(); state.achievementsReturn?.focus?.();
}
// Unit Mastery needs to know that all six pathways are live. Only a unit that already looks fully mastered needs its readiness
// evaluated before the home screen computes rewards; every other unit cannot be fully mastered whatever its readiness is.
async function evaluateUnitsThatLookMastered(dashboard) {
  if (state.preview || !dashboard) return;
  const unitMastery = mapBy(dashboard.unit ?? [], 'occurrence_id'); const globalMastery = mapBy(dashboard.global ?? [], 'vocabulary_id');
  const byUnit = new Map();
  for (const row of dashboard.occurrences ?? []) { if (!byUnit.has(row.unit_number)) byUnit.set(row.unit_number, []); byUnit.get(row.unit_number).push(row); }
  for (const [unitNumber, rows] of byUnit.entries()) {
    if (registeredPathwayCoverage(unitNumber)) continue;
    const unitProgress=progressSnapshot({occurrences:rows,unitMastery,globalMastery,
      adaptiveCompletions:dashboard.adaptiveCompletions ?? []}).units[unitNumber];
    // Verified accelerated Sets need the published pathway coverage to count, matching the server XP calculation.
    const adaptive=(dashboard.adaptiveCompletions ?? []).some(row=>Number(row.unit_number)===Number(unitNumber));
    if (!(unitProgress?.releasedComplete || unitProgress?.unitMastered || adaptive)) continue;
    try { await loadVocabularyUnit(state.client, unitNumber, { occurrences:dashboard.occurrences }); } catch { /* readiness unknown: Unit Mastery simply waits */ }
  }
}
function showStudentLoading(message) {
  state.activeLearningV2?.stop();
  const current=root?.querySelector?.('[data-vocab-loading-status]');
  if(current){current.textContent=message;return;}
  if(!root)return;
  root.innerHTML='<section class="vocab-startup" aria-label="Loading Vocabulary Builder"><div class="vocab-startup__content"><span class="vocab-startup__symbol" aria-hidden="true">V</span><p class="vocab-startup__title">Vocabulary Builder</p><p class="vocab-startup__status" data-vocab-loading-status role="status"></p><div class="vocab-startup__track" aria-hidden="true"></div></div></section>';
  root.querySelector('[data-vocab-loading-status]').textContent=message;
}
// Explicit opt-in diagnostic only; leaves all XP, progress and wallet state unchanged.
// Intended for side-by-side testing after the read-only Edge audit is deployed.
async function runRewardsXpParityDiagnostic() {
  if (state.preview || new URLSearchParams(window.location.search).get('xp-audit') !== '1') return;
  const home = root?.querySelector?.('.vocab-shell--home');
  if (!home || !state.client) return;
  const output=document.createElement('aside');
  output.className='vocab-xp-audit';
  output.setAttribute('aria-label','Read-only XP consistency diagnostic');
  output.setAttribute('aria-live','polite');
  output.textContent='Checking XP consistency (read-only)…';
  const progress=home.querySelector('.vocab-engage-home');
  if(progress)progress.insertAdjacentElement('afterend',output);
  else home.prepend(output);
  try {
    const [{compareRewardsXp},{renderXpParityReport,buildXpParityReportText}]=await Promise.all([
      import('./rewards-xp-parity.js?v=xp-student-ledger-v1'), import('./rewards-xp-report.js?v=xp-student-ledger-v1')
    ]);
    const local=engagementData().xp;
    const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const result=await state.client.functions.invoke('vocabulary-reward-xp-audit',{body:{action:'audit',timeZone}});
    if(!output.isConnected)return;
    const server=result.error?null:result.data;
    const report=compareRewardsXp(local,server);
    output.innerHTML=renderXpParityReport(report,local,server);
    state.xpAuditReportText=['match','mismatch'].includes(report.status)
      ?buildXpParityReportText(report,local,server,timeZone):null;
  }catch{
    if(output.isConnected)output.textContent='XP comparison unavailable. No XP or rewards were changed.';
    state.xpAuditReportText=null;
  }
}
// Sandbox shop is enabled only by a server-side allowance for a designated
// test account. It never modifies student learning XP or real reward ownership.
let sandboxShop=null;
let sandboxCategory='themes',sandboxOwnership='all';
let sandboxBusy=false;
let sandboxLeaderboard=null;
let sandboxLeaderboardView={scope:'class',period:'weekly',expanded:false};
async function refreshSandboxLeaderboard(){
 if(!state.client||state.preview||!sandboxShop?.sandboxEnabled)return;
 const requested={...sandboxLeaderboardView};
 try{
  const response=await state.client.functions.invoke('vocabulary-practice-leaderboard',{body:requested});
  sandboxLeaderboard=response.error||response.data?.ok!==true?null:response.data;
 }catch{sandboxLeaderboard=null;}
 // A late network response must not navigate the student back to the shop.
 if(!root?.querySelector?.('.vocab-shop-redesign')||!sandboxShop?.sandboxEnabled)return;
 if(requested.scope!==sandboxLeaderboardView.scope||requested.period!==sandboxLeaderboardView.period||requested.expanded!==sandboxLeaderboardView.expanded)return;
 if(sandboxLeaderboardView.expanded && root?.querySelector('[data-leaderboard-overlay]')){
  updateLeaderboardModal(root,sandboxLeaderboard,sandboxLeaderboardView);
 }else if(!sandboxBusy)void renderCurrentSandboxShop();
}
// SPA navigation does not reset the browser's previous scroll position.
// Reset to the page top on initial shop entry only.
// Ordinary tabs, leaderboard, purchase and equip rerenders retain their place.
function scrollToShopTop(){
 const reset=()=>{
  window.scrollTo(0,0);
  if(document.scrollingElement)document.scrollingElement.scrollTop=0;
  if(root)root.scrollTop=0;
 };
 reset();
 requestAnimationFrame(reset);
}
// Change/Choose opens the catalogue at its tabs, not the shop hero.
function scrollToShopCategory(){
 const tabs=root?.querySelector('.vocab-shop-main .vocab-shop-filter-line');
 if(!tabs)return;
 // Wait for the new category layout, then initiate one uninterrupted scroll.
 requestAnimationFrame(()=>{
  if(!tabs.isConnected)return;
  const behavior=window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
  tabs.scrollIntoView({block:'start',inline:'nearest',behavior});
 });
}
async function renderCurrentSandboxShop(message='',busy=sandboxBusy,galleryOnly=false){
 if(!sandboxShop?.sandboxEnabled)return;
 const {renderSandboxShop}=await import('./rewards-sandbox-view.js?v=effect-preview-layout-v2-toolbar-gallery-v1-click-v1-portrait-effects-v1');
 renderSandboxShop(root,sandboxShop,{category:sandboxCategory,ownership:sandboxOwnership,busy,message,galleryOnly,progress:homeEngagement(),studentName:state.profile?.display_name??'Student',leaderboard:sandboxLeaderboard,leaderboardView:sandboxLeaderboardView});
}
async function loadSandboxShop() {
  if(state.preview||!state.client)return null;
  const response=await state.client.functions.invoke('vocabulary-reward-sandbox',{body:{action:'status'}});
  if(response.error||response.data?.ok!==true||!response.data?.sandboxEnabled)return null;
  return response.data;
}
async function showSandboxShop(message='') {
  if(state.preview||sandboxBusy)return;
  const shop=await loadSandboxShop();
  if(!shop)return;
  sandboxShop=shop;
  await renderCurrentSandboxShop(message);
  await updateSandboxCosmetics(shop);
  scrollToShopTop();
  void refreshSandboxLeaderboard();
}
function markShopMutationPending(button,message){
 const shell=button?.closest('.vocab-shop-redesign');
 if(!shell)return;
 const status=shell.querySelector('.vocab-sandbox-feedback');
 if(status)status.textContent=message;
 for(const control of shell.querySelectorAll('[data-action$="-buy"],[data-action$="-equip"],[data-action$="-unequip"]'))control.disabled=true;
 button.textContent='Saving…';button.setAttribute('aria-busy','true');
}
async function applySandboxReward(action,rewardId,clickedButton){
  if(state.preview||sandboxBusy||!sandboxShop?.sandboxEnabled)return;
  if(!['buy','equip'].includes(action)||!sandboxShop.rewards.some(x=>x.reward_id===rewardId))return;
  sandboxBusy=true;
  let feedback='';
  try {
    markShopMutationPending(clickedButton,'Saving sandbox reward…');
    const response=await state.client.functions.invoke('vocabulary-reward-sandbox',{body:{action,rewardId}});
    if(response.error||response.data?.ok!==true)throw Error(response.data?.error||'Could not save reward.');
    sandboxShop=response.data;
    const free=sandboxShop.rewards.some(r=>r.reward_id===rewardId&&r.xp_price===0);
    feedback=action==='buy'?(free?'Avatar claimed! Select Equip to use it.':'Reward purchased using test XP.'):'Reward equipped.';
    // Automatically equip test themes for an instant, honest sandbox preview.
    const themeBought=action==='buy'&&sandboxShop.rewards.some(x=>x.reward_id===rewardId&&x.category==='themes');
    if(themeBought){
      const equipped=await state.client.functions.invoke('vocabulary-reward-sandbox',{body:{action:'equip',rewardId}});
      if(equipped.error||equipped.data?.ok!==true)feedback='Test theme purchased; select Equip to preview it.';
      else{sandboxShop=equipped.data;feedback='Test theme purchased and previewed!';}
    }
    await updateSandboxCosmetics(sandboxShop);
  }catch(error){
    feedback=error instanceof Error?error.message:'Unable to save reward.';
  }finally{
    sandboxBusy=false;
    if(sandboxShop?.sandboxEnabled){
      try{await renderCurrentSandboxShop(feedback,false);}
      catch(error){console.error('Unable to refresh the test shop after saving.',error);}
    }
  }
}
// One responsive strip: the real shop is primary, while the test-only card
// stays compact. Either asynchronous request can finish first without creating
// duplicate cards or reversing their display order.
function ensureRewardsHomeStrip(home){
 const layout=ensureRewardsDashboard(home);
 return layout?.querySelector('[data-rewards-dashboard-main]')??null;
}
/* A shop link must never vanish just because wallet-sync/status is delayed or
   temporarily unavailable. The verified response upgrades this entry with the
   true XP amount; the fallback never guesses a balance or enables purchases. */
function ensureVisibleRewardsEntry(home){
 if(!home?.isConnected||state.preview||state.profile?.role!=='student')return;
 const strip=ensureRewardsHomeStrip(home);
 if(!strip||strip.querySelector('[data-real-entry]'))return;
 const entry=document.createElement('section');
 entry.className='vocab-rewards-preview-entry vocab-rewards-home-card vocab-rewards-home-card--real';
 entry.dataset.realEntry='true';
 entry.setAttribute('aria-label','XP Rewards Shop');
 entry.innerHTML='<img class="vocab-rewards-home-card__art" src="assets/vocabulary/rewards/word-explorer.png" alt="" loading="lazy">'+
   '<div class="vocab-rewards-home-card__body"><span class="vocab-rewards-home-card__eyebrow">YOUR REWARDS</span>'+
   '<strong>XP Rewards Shop</strong><small>Explore themes, frames, badges, titles, effects and avatars</small></div>'+
   '<button type="button" data-action="open-real-shop">Explore shop</button>';
 strip.append(entry);
}
async function revealSandboxEntry(){
  const home=root?.querySelector?.('.vocab-shell--home');
  if(!home||state.preview)return;
  const result=await loadSandboxShop().catch(()=>null);
  if(!result?.sandboxEnabled||!home.isConnected)return;
  await updateSandboxCosmetics(result);
  const layout=ensureRewardsDashboard(home);
  const strip=layout?.querySelector('[data-rewards-dashboard-side]');
  if(!strip)return;
  strip.querySelector('[data-sandbox-entry]')?.remove();
  const entry=document.createElement('section');
  entry.className='vocab-rewards-preview-entry vocab-rewards-home-card vocab-rewards-home-card--sandbox';
  entry.dataset.sandboxEntry='true';
  entry.setAttribute('aria-label','Sandbox Rewards Shop — test only');
  entry.innerHTML='<img class="vocab-rewards-home-card__art vocab-rewards-home-card__art--test" src="assets/vocabulary/rewards/pixel-badge.png" alt="" loading="lazy">'+
    '<div class="vocab-rewards-home-card__body"><span class="vocab-rewards-home-card__eyebrow">TEST ACCOUNT ONLY</span>'+
    '<strong>Sandbox shop</strong><small><b>'+Number(result.wallet?.available??0).toLocaleString('en')+'</b> test XP</small>'+
    '<span class="vocab-rewards-home-card__test-note">No real XP spent</span></div>'+
    '<button type="button" data-action="open-sandbox-shop">Open test shop</button>';
  strip.append(entry);
}
// Student identity remains visible through home, unit, pathways, practice and
// the shop. Root-scoped theme classes survive screen rerenders.
let liveCosmeticShop=null,productionCosmeticShop=null,sandboxCosmeticShop=null,cosmeticModule=null,identityObserver=null;
function effectiveCosmeticShop(){
 if(root?.querySelector('.vocab-shell--production'))return productionCosmeticShop;
 if(root?.querySelector('.vocab-shell--sandbox'))return sandboxCosmeticShop;
 // On the specially enabled test account, preview sandbox equipment throughout
 // the app when it has anything equipped. Production rewards and XP remain separate.
 const sandboxEquipped=sandboxCosmeticShop?.owned?.some(item=>item.equipped===true);
 return sandboxEquipped?sandboxCosmeticShop:productionCosmeticShop;
}
async function refreshStudentCosmetics(){
 const shop=effectiveCosmeticShop();
 if(!shop||state.preview||state.profile?.role!=='student')return;
 liveCosmeticShop=shop;
 cosmeticModule??=await import('./rewards-equipped-home.js?v=player-avatars-v1-portrait-effects-v1');
 cosmeticModule.applyRewardTheme(root,shop);
 if(root?.querySelector('.vocab-shell--home'))
   cosmeticModule.renderEquippedCosmetics(root,shop,state.profile?.display_name??'Student',homeEngagement());
 else
   cosmeticModule.decorateStudentIdentity(root,shop,state.profile?.display_name??'Student');
}
async function updateLiveCosmetics(shop){
 if(state.preview||state.profile?.role!=='student'||shop?.shopMode!=='production')return;
 productionCosmeticShop=shop;
 await refreshStudentCosmetics();
}
async function updateSandboxCosmetics(shop){
 if(state.preview||state.profile?.role!=='student'||shop?.shopMode!=='sandbox'||shop.sandboxEnabled!==true)return;
 sandboxCosmeticShop=shop;
 await refreshStudentCosmetics();
}
function installStudentIdentityObserver(){
 if(identityObserver||!root||state.preview)return;
 identityObserver=new MutationObserver(()=>{
   // Only observe replacement of root's immediate screen. Inserting a chip
   // inside a topbar cannot cause an observer loop.
   if(liveCosmeticShop&&cosmeticModule&&root.querySelector('.vocab-topbar'))
     cosmeticModule.decorateStudentIdentity(root,liveCosmeticShop,state.profile?.display_name??'Student');
 });
 identityObserver.observe(root,{childList:true});
}
function focusShopReward(rewardId){
 if(!rewardId)return;
 const card=[...root.querySelectorAll('.vocab-shop-card[data-reward-id]')]
  .find(item=>item.dataset.rewardId===rewardId);
 if(!card)return;
 card.classList.add('is-featured-reward');
 // Scrolling AFTER the shop rerender matters: it prevents the old sidebar
 // scroll position from hiding the selected product.
 requestAnimationFrame(()=>{
  if(!card.isConnected)return;
  card.scrollIntoView?.({behavior:'smooth',block:'center'});
  const buy=card.querySelector('[data-action="real-buy"],[data-action="sandbox-buy"],[data-action="real-equip"],[data-action="sandbox-equip"]');
  if(buy&&!buy.disabled)buy.focus?.({preventScroll:true});
  else {card.setAttribute('tabindex','-1');card.focus?.({preventScroll:true});}
 });
}
// Production reward controls are deliberately isolated from the test shop.
let realShop=null,realCategory='themes',realOwnership='all',realBusy=false,realLeaderboard=null;
let realLeaderboardView={scope:'class',period:'weekly',expanded:false};
async function fetchRealShop(){
 if(state.preview||state.profile?.role!=='student'||!state.client)return null;
 const {data,error}=await state.client.functions.invoke('vocabulary-reward-production',{body:{action:'status'}});
 if(error||data?.ok!==true||data.shopMode!=='production'||data.purchasesEnabled!==true||
    data.walletStatus!=='ready'||!data.wallet)return null;
 return data;
}
async function renderRealShop(message='',busy=realBusy,galleryOnly=false){
 if(!realShop)return;
 const {renderProductionShop}=await import('./rewards-sandbox-view.js?v=effect-preview-layout-v2-toolbar-gallery-v1-click-v1-portrait-effects-v1');
 renderProductionShop(root,realShop,{category:realCategory,ownership:realOwnership,busy,message,galleryOnly,progress:galleryOnly?null:homeEngagement(),
  studentName:state.profile?.display_name??'Student',leaderboard:realLeaderboard,leaderboardView:realLeaderboardView});
 if(!galleryOnly)await updateLiveCosmetics(realShop);
}
async function refreshRealLeaderboard(){
 if(state.preview||!state.client||!realShop)return;
 const requested={...realLeaderboardView};
 const {data,error}=await state.client.functions.invoke('vocabulary-practice-leaderboard',{body:requested}).catch(()=>({data:null,error:true}));
 if(!realShop||!root?.querySelector('.vocab-shell--production'))return;
 if(JSON.stringify(requested)!==JSON.stringify(realLeaderboardView))return;
 realLeaderboard=error||data?.ok!==true?null:data;
 if(realLeaderboardView.expanded && root?.querySelector('[data-leaderboard-overlay]')){
  updateLeaderboardModal(root,realLeaderboard,realLeaderboardView);
 }else if(!realBusy)void renderRealShop();
}
async function showRealShop(){
 if(state.preview||realBusy)return;
 void import('./rewards-sandbox-view.js?v=effect-preview-layout-v2-toolbar-gallery-v1-click-v1-portrait-effects-v1').catch(()=>{});
 try{
  const {data:sync,error}=await state.client.functions.invoke('vocabulary-reward-wallet-sync',{body:{action:'sync'}});
  if(error||sync?.ok!==true)throw Error('Could not verify your current earned XP. Please try again.');
  const shop=await fetchRealShop();
  if(!shop)throw Error('The Rewards Shop is temporarily unavailable.');
  realShop=shop;
  realCategory='themes';realOwnership='all';realLeaderboard=null;
  realLeaderboardView={scope:'class',period:'weekly',expanded:false};
  await renderRealShop();
  scrollToShopTop();
  void refreshRealLeaderboard();
 }catch(error){
  const entry=root?.querySelector('[data-real-entry] small');
  if(entry)entry.textContent=error instanceof Error?error.message:'Unable to open shop.';
 }
}
async function applyRealReward(action,rewardId,clickedButton){
 if(state.preview||realBusy||!realShop||!['buy','equip'].includes(action)||
    !realShop.rewards.some(r=>r.reward_id===rewardId))return;
 realBusy=true;
 let feedback='';
 try{
  markShopMutationPending(clickedButton,'Saving your reward…');
  const {data,error}=await state.client.functions.invoke('vocabulary-reward-production',{body:{action,rewardId}});
  if(error||data?.ok!==true||data.shopMode!=='production')throw Error(data?.error||'Reward could not be saved.');
  realShop=data;
  const free=realShop.rewards.some(r=>r.reward_id===rewardId&&r.xp_price===0);
  feedback=action==='buy'?(free?'Avatar claimed! Select Equip to use it.':'Reward purchased! Select Equip to use it.'):'Reward equipped!';
  // Themes should immediately transform the workspace after purchase. Buying is
  // still the only XP deduction; equip is a separate, free server-authorized RPC.
  const purchasedTheme=action==='buy'&&realShop.rewards.some(r=>r.reward_id===rewardId&&r.category==='themes');
  if(purchasedTheme){
    const equipped=await state.client.functions.invoke('vocabulary-reward-production',{body:{action:'equip',rewardId}});
    if(equipped.error||equipped.data?.ok!==true||equipped.data?.shopMode!=='production'){
      feedback='Theme purchased, but not equipped. Please select Equip to activate it.';
    }else{
      realShop=equipped.data;
      feedback='Theme purchased and equipped! Your Vocabulary Builder now uses this theme.';
    }
  }
 }catch(error){
  feedback=error instanceof Error?error.message:'Unable to save reward.';
 }finally{
  // Previously the last render happened with busy=true, permanently leaving
  // Buy/Equip buttons greyed out even though the request had finished.
  realBusy=false;
  try{await renderRealShop(feedback,false);}catch(error){
    console.error('Unable to refresh the Rewards Shop after saving.',error);
  }
 }
}
async function removeEquippedReward(category,production,clickedButton=null){
 if(state.preview||!['themes','frames','badges','titles','effects','avatars'].includes(category))return;
 const shop=production?realShop:sandboxShop;
 if(!shop||(production?realBusy:sandboxBusy))return;
 if(!shop.owned?.some(item=>item.category===category&&item.equipped===true))return;
 if(production)realBusy=true;else sandboxBusy=true;
 // Do not replace the entire shop before sending the removal request: this
 // used to destroy the clicked control while the request was still pending.
 if(clickedButton?.isConnected){
  clickedButton.disabled=true;
  clickedButton.textContent='Removing…';
  clickedButton.setAttribute('aria-busy','true');
 }
 let message='';
 try{
  const {persistUnequippedReward}=await import('./rewards-unequip-flow.js?v=player-avatars-v1');
  const data=await persistUnequippedReward({
   invoke:(name,args)=>state.client.functions.invoke(name,args),category,production
  });
  if(production){realShop=data;await updateLiveCosmetics(data);}
  else{sandboxShop=data;await updateSandboxCosmetics(data);}
  message=category==='themes'?'Default theme restored! You still own the theme.':'Reward unequipped. You still own it.';
 }catch(error){
  message=error instanceof Error?error.message:'Unable to remove equipped reward.';
 }finally{
  if(production){
   realBusy=false;
   try{await renderRealShop(message,false);}catch(error){console.error('Unable to refresh Rewards Shop after removal.',error);}
  }else{
   sandboxBusy=false;
   try{await renderCurrentSandboxShop(message,false);}catch(error){console.error('Unable to refresh test shop after removal.',error);}
  }
 }
}
async function revealRealShopEntry(){
 const home=root?.querySelector('.vocab-shell--home');
 if(!home||state.preview||state.profile?.role!=='student')return;
 const shop=await fetchRealShop().catch(()=>null);
 if(!shop||!home.isConnected)return;
 await updateLiveCosmetics(shop);
 const strip=ensureRewardsHomeStrip(home);
 if(!strip)return;
 strip.querySelector('[data-real-entry]')?.remove();
 const entry=document.createElement('section');
 entry.className='vocab-rewards-preview-entry vocab-rewards-home-card vocab-rewards-home-card--real';
 entry.dataset.realEntry='true';
 entry.setAttribute('aria-label','XP Rewards Shop');
 entry.innerHTML='<img class="vocab-rewards-home-card__art" src="assets/vocabulary/rewards/word-explorer.png" alt="" loading="lazy">'+
  '<div class="vocab-rewards-home-card__body"><span class="vocab-rewards-home-card__eyebrow">YOUR REWARDS</span>'+
  '<strong>XP Rewards Shop</strong><small><b>'+Number(shop.wallet.available).toLocaleString('en')+
  ' XP</b> ready to spend · Learning XP stays yours</small></div>'+
  '<button type="button" data-action="open-real-shop">Explore shop</button>';
 strip.append(entry);
}

// Wallet sync is deliberately separate from the UI's locally displayed XP.
// Only the authenticated server calculates and writes verified earnings.
let verifiedWalletSyncBusy=false;
async function refreshVerifiedRewardWallet(){
  if(verifiedWalletSyncBusy||state.preview||state.profile?.role!=='student'||!state.client)return;
  verifiedWalletSyncBusy=true;
  try{
    const {data,error}=await state.client.functions.invoke('vocabulary-reward-wallet-sync',{body:{action:'sync'}});
    if(error||data?.ok!==true||data?.synchronised!==true)
      throw new Error('Verified rewards wallet unavailable');
    // Never overwrite the student's academic XP or progress using shop balances.
  }catch(error){
    console.warn('Verified rewards XP will be retried on next home load.');
  }finally{verifiedWalletSyncBusy=false;}
}
async function showHome() {
  state.xpAuditReportText=null;
  state.unitRequest += 1; state.loadingUnit = null;
  showStudentLoading('Loading your vocabulary progress…');
  clearClock(); state.currentUnitNumber = null; state.currentUnitTitle = null; state.content = null; state.practiceFocus = null; state.pathwayId = null; state.pathwayStage = null; state.pathwayChoice = null; state.mixedReview = false; state.setStep = null;
  const [dashboard, missions, ledger, meritBalance] = await Promise.all([
    loadVocabularyDashboard(state.client, { preview:state.preview }),
    loadVocabularyMissions(state.client, { preview:state.preview }),
    state.preview || !state.client ? Promise.resolve({data:null}) :
      Promise.resolve().then(()=>state.client.rpc('vocabulary_xp_student_activity')).catch(()=>({error:true})),
    (state.preview ? Promise.resolve(null) : loadStudentNumberedMerits(state.client))
      .then(async data=>({data,legacyAwardCount:data ? null :
        await loadMeritAwardCount(state.client,{preview:state.preview})}))
      .catch(()=>({error:true}))
  ]);
  state.studentLedgerXp = ledger.error ? undefined : ledger.data;
  state.meritUnavailable=Boolean(meritBalance.error);
  state.numberedMerits=meritBalance.data ?? null;
  state.dashboard = dashboard; state.missions = missions; state.meritAwarded = meritBalance.legacyAwardCount ?? null; state.units = buildUnits(state.dashboard);
  await evaluateUnitsThatLookMastered(dashboard);
  renderVocabularyHome(root, { displayName:state.profile.display_name, units:state.units, engagement:homeEngagement(), soundOn:soundEnabled(), preview:state.preview }); decoratePreview();
  const meritV3=state.preview ? simulatedMeritV3Balance : state.numberedMerits;
  if(meritV3?.policyVersion===3){
    renderMeritV3Home({root,balance:meritV3,studentId:state.userKey,
      preview:state.preview,autoOpen:true,
      acknowledge:async()=>{const {error}=await state.client.rpc('acknowledge_vocabulary_merit_v3');if(error)throw error;}});
  }
  ensureVisibleRewardsEntry(root.querySelector('.vocab-shell--home'));
  void runRewardsXpParityDiagnostic();
  void revealSandboxEntry();
  void refreshVerifiedRewardWallet().then(()=>revealRealShopEntry());
  if (state.attempts?.blocked) renderSyncWarning();
  renderSettlementWarning();
}
async function openMyProgress() {
  // This view is read-only and is allowed in staff preview (no personal tracking queries).
  const home = root?.querySelector?.('.vocab-shell--home');
  const button = root?.querySelector?.('[data-action="open-my-progress"]');
  const status = root?.querySelector?.('[data-my-progress-error]');
  if (!home || !state.dashboard) {
    if (status) status.textContent = 'Progress is not ready. Return to All units and try again.';
    return;
  }
  if (button) { button.disabled = true; button.textContent = 'Opening progress…'; button.setAttribute('aria-busy','true'); button.insertAdjacentHTML('afterend','<span class="vocab-pending-track" data-progress-loading aria-hidden="true"></span>'); }
  if (status) status.textContent = '';
  try {
    // A staff preview is always a fictional example. It never asks for student activity
    // and never mixes example figures into a real student's dashboard.
    const summary = state.preview
      ? sampleVocabularyProgress()
      : summariseVocabularyProgress({
          dashboard:state.dashboard, missions:state.missions,
          engagement:homeEngagement(),
          recorded:await loadStudentVocabularyProgress(state.client,state.userKey)
        });
    if (!root?.querySelector?.('.vocab-shell--home')) return;
    renderStudentVocabularyProgress(root, {
      summary, displayName:state.profile?.display_name, preview:state.preview
    });
    decoratePreview();
    window.scrollTo({top:0,behavior:'instant'});
  } catch (error) {
    // A rejected read or render must never result in a seemingly dead button.
    if (status) status.textContent = 'Unable to open My Progress right now. Please try again.';
    console.error('Vocabulary My Progress could not open', error);
  } finally {
    const remaining = root?.querySelector?.('[data-action="open-my-progress"]');
    root?.querySelector?.('[data-progress-loading]')?.remove?.();
    if (remaining) {
      remaining.removeAttribute('aria-busy');
      remaining.disabled = false;
      remaining.textContent = state.preview ? 'View sample progress →' : 'View my progress →';
    }
  }
}
function resetUnitEntryScroll() {
  const documentScroller = root.ownerDocument.scrollingElement;
  // The Vocabulary page scrolls its own document, including inside Student Sandbox.
  // Reset any local scroll container as well, without scrolling the Sandbox host.
  for (let scroller = root; scroller && scroller !== documentScroller; scroller = scroller.parentElement) {
    if (scroller.scrollTop !== 0) scroller.scrollTo({ top:0, behavior:'instant' });
  }
  documentScroller?.scrollTo({ top:0, behavior:'instant' });
}
function renderCurrentUnit({ entering = false } = {}) {
  state.activeLearningV2?.stop();
  if (!state.currentUnitNumber) return;
  const cachedOccurrences = (state.dashboard?.occurrences ?? []).filter(row => Number(row.unit_number) === Number(state.currentUnitNumber));
  const occurrences = state.content?.occurrences ?? cachedOccurrences;
  const summary = state.units.find(unit => Number(unit.unitNumber) === Number(state.currentUnitNumber));
  const progress = occurrences.length
    ? buildUnitProgress({ occurrences, unitMastery:state.unitMastery, globalMastery:state.globalMastery })
    : { mastered:summary?.mastered ?? 0, total:summary?.total ?? 50, needsAnotherLook:summary?.needsAnotherLook ?? 0, reviewDue:summary?.reviewDue ?? 0, stages:summary?.stages ?? {} };
  const pathwayStates = setPathwayStates(occurrences);
  // Only meaningful once the unit's readiness is known (its content has loaded); until then no completion claim is made.
  const completion = state.content ? progressSnapshot({ occurrences, unitMastery:state.unitMastery, globalMastery:state.globalMastery, adaptiveCompletions:state.dashboard?.adaptiveCompletions ?? [] }).units?.[state.currentUnitNumber] ?? null : null;
  renderVocabularyUnit(root, { unitNumber:state.currentUnitNumber, unitTitle:state.currentUnitTitle, progress, pathwayStates, contentReady:Boolean(state.content), completion }); decoratePreview();
  // Replace the old screen before resetting its scroll offset, in the same paint.
  if (entering) resetUnitEntryScroll();
}
// A cold unit open renders the unit screen exactly once, after its content and mastery have loaded. While it
// loads, the Home screen stays mounted (no placeholder unit DOM, no second render) and only the clicked card is
// marked busy. `state.unitRequest` is a request token: a load that is no longer the latest navigation never renders.
function setUnitLoading(unitNumber, loading) {
  const card = root?.querySelector?.(`.vocab-unit-card[data-unit="${unitNumber}"]`);
  if (!card) return;
  if (loading) { card.dataset.loading = 'true'; card.setAttribute('aria-busy', 'true'); }
  else { delete card.dataset.loading; card.removeAttribute('aria-busy'); }
}
async function openUnit(unitNumber) {
  if (state.loadingUnit === unitNumber) return;
  clearClock();
  const request = state.unitRequest += 1;
  if (state.loadingUnit != null) setUnitLoading(state.loadingUnit, false);
  state.loadingUnit = null;
  state.practiceFocus = null; state.pathwayId = null; state.pathwayStage = null; state.pathwayChoice = null; state.mixedReview = false; state.setStep = null;
  const cached = state.unitCache.get(unitNumber);
  if (cached) {
    state.currentUnitNumber = unitNumber;
    state.currentUnitTitle = cached.currentUnitTitle;
    state.content = cached.content;
    state.globalMastery = cached.globalMastery;
    state.unitMastery = cached.unitMastery;
    state.setRows = cached.setRows ?? [];
    state.finishPending = false;
    renderCurrentUnit({ entering:true });
    // A cached unit paints at once from the Set progression this browser last read; the server's current state replaces it as soon as it arrives.
    const shown = JSON.stringify(state.setRows);
    refreshSetRows().then(() => {
      if (request === state.unitRequest && state.currentUnitNumber === unitNumber && !state.session && !state.adaptiveJourney && JSON.stringify(state.setRows) !== shown) renderCurrentUnit();
    }).catch(() => { /* keep the last server rows this browser read; the next start re-reads them */ });
    if (attempts().blocked) showSyncWarning(new Error('Vocabulary progress is still unsaved.'));
    return;
  }
  state.loadingUnit = unitNumber;
  setUnitLoading(unitNumber, true);
  try {
    const preloadedOccurrences = (state.dashboard?.occurrences ?? []).filter(row => Number(row.unit_number) === Number(unitNumber));
    const loadOptions = preloadedOccurrences.length ? { occurrences:preloadedOccurrences } : {};
    const occurrenceIds = new Set(preloadedOccurrences.map(row => row.occurrence_id));
    const vocabularyIds = new Set(preloadedOccurrences.map(row => row.vocabulary_id));
    const dashboardMastery = preloadedOccurrences.length && state.dashboard
      ? { global:state.dashboard.global.filter(row => vocabularyIds.has(row.vocabulary_id)), unit:state.dashboard.unit.filter(row => occurrenceIds.has(row.occurrence_id)) }
      : null;
    if (attempts().blocked) await attempts().retry();
    const contentPromise = loadVocabularyUnit(state.client, unitNumber, loadOptions);
    const masteryPromise = state.preview
      ? Promise.resolve({ global:[], unit:[] })
      : dashboardMastery
        ? Promise.resolve(dashboardMastery)
        : loadStudentMastery(state.client, unitNumber, loadOptions);
    const [contentRaw, masteryRaw, setRowsRaw] = await Promise.all([contentPromise, masteryPromise, loadPathwaySets(state.client, unitNumber, { preview:state.preview })]);
    state.setRows = setRowsRaw;
    if (request === state.unitRequest) markSetRowsFresh(unitNumber);
    if (request !== state.unitRequest) return;
    // Never reset the attempt queue here: an unsaved answer must survive opening or reloading a unit.
    state.finishPending = false;
    const occurrences = contentRaw.occurrences.map(occurrence); const items = contentRaw.items.map(item); const contexts = contentRaw.contexts.map(context); const activities = (contentRaw.activities ?? []).map(unitActivity);
    state.content = { occurrences, items, contexts, activities, itemsById:mapBy(items,'vocabularyId'), contextsByOccurrence:{}, activitiesById:mapBy(activities,'activityContentId') };
    for (const ctx of contexts) (state.content.contextsByOccurrence[ctx.occurrenceId] ??= []).push(ctx);
    state.globalMastery = mapBy(masteryRaw.global, 'vocabulary_id', mastery); state.unitMastery = mapBy(masteryRaw.unit, 'occurrence_id', row => ({ status:row.status, recentErrorPattern:row.recent_error_pattern, contextualEvidence:row.contextual_evidence ?? {} }));
    state.currentUnitNumber = unitNumber;
    state.currentUnitTitle = occurrences[0]?.unitTitle ?? preloadedOccurrences[0]?.unit_title ?? state.units.find(unit => Number(unit.unitNumber) === Number(unitNumber))?.unitTitle ?? `Unit ${unitNumber}`;
    state.unitCache.set(unitNumber, { content:state.content, globalMastery:state.globalMastery, unitMastery:state.unitMastery, currentUnitTitle:state.currentUnitTitle, setRows:state.setRows });
    state.loadingUnit = null;
    renderCurrentUnit({ entering:true });
    if (attempts().blocked) showSyncWarning(new Error('Vocabulary progress is still unsaved.'));
  } catch (error) {
    // A superseded request must not paint an error over the screen the student moved on to.
    if (request === state.unitRequest) throw error;
  } finally {
    if (state.loadingUnit === unitNumber && request === state.unitRequest) state.loadingUnit = null;
    setUnitLoading(unitNumber, false);
  }
}
function strandLabel(value, status) { const score = Number(value ?? 0); if (status === 'mastered' && score >= 3) return 'Secure'; if (score >= 6) return 'Secure'; if (score >= 3) return 'Developing'; return 'Keep practising'; }
function showAllWords() {
  if (!state.content || !state.currentUnitNumber) return;
  const setWordStates = buildWordSetStates({ occurrences:state.content.occurrences, coverageByPathway:unitCoverage(), setRows:state.setRows });
  const words = state.content.occurrences.slice().sort((a,b) => a.positionInUnit - b.positionInUnit).map(occ => {
    const target = state.content.itemsById[occ.vocabularyId]; const global = state.globalMastery[occ.vocabularyId] ?? freshMastery();
    const linkedContexts = state.content.contextsByOccurrence[occ.occurrenceId] ?? [];
    const dictionaryContext = linkedContexts.find(ctx => ctx.type === 'meaning_context') ?? linkedContexts.find(ctx => ctx.type === 'production_context') ?? linkedContexts.find(ctx => ctx.type === 'paraphrase_context') ?? linkedContexts[0] ?? null;
    return { term:target?.term ?? occ.vocabularyId, partOfSpeech:target?.partOfSpeech ?? '', definition:target?.coreMeaning ?? '', contextSentence:dictionaryContext?.text ?? '', status:global.status ?? 'new', learningStage:deriveLearningStage(global), mastery:global, pathways:Object.fromEntries(VOCABULARY_PATHWAYS.map(pathway => [pathway.id, setWordStates[pathway.id]?.[occ.occurrenceId] ?? { currentStage:'recognise', needsPractice:false, mastered:false }])), strands:{ meaning:strandLabel(global.strandEvidence?.meaning, global.status), recognition:strandLabel(global.strandEvidence?.recognition, global.status), context:strandLabel(global.strandEvidence?.context, global.status), paraphrasing:strandLabel(global.strandEvidence?.paraphrasing, global.status), production:strandLabel(global.strandEvidence?.production, global.status) } };
  });
  renderVocabularyWords(root, { unitNumber:state.currentUnitNumber, unitTitle:state.currentUnitTitle, words }); decoratePreview();
  // The page was scrolled down on the unit screen: the dictionary always opens at its top (instant, overriding smooth scrolling).
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo({ top:0, left:0, behavior:'instant' });
}
// Mixed Practice only uses words that at least one live pathway can carry; a locked pathway never contributes a word.
function liveMixedTargets(targets) {
  const ids = VOCABULARY_PATHWAYS.map(pathway => pathway.id);
  return targets.filter(target => servedByAnyLivePathway(target.unitNumber ?? target.unit_number, target.occurrenceId, ids));
}
function rankedTargets(limit, practiceMode = state.practiceFocus) {
  return selectEligiblePriorityTargets({ content:state.content, masteryByVocabularyId:state.globalMastery, unitMastery:state.unitMastery, practiceMode, now:new Date(), limit });
}
function resetSessionState(continueHistory = false) {
  state.streak = 0;
  // Continue stays in the same unit; explicit activity starts get fresh selection history.
  if (!continueHistory) { state.recentActivities = new Map(); state.usedContentIds = loadSeenContent(state.userKey); }
  state.current = null; state.recoveryNeeded = new Set(); state.timedPreviousActivityType = null; state.finishPending = false;
}
// A pathway session. The server owns the journey: it says which Set, which stage and which kind of mission (stage / Consolidate /
// Recovery / fresh) comes next, and the browser reads that, asks the server to start exactly that mission, and builds its ten questions.
// The student-chosen activity ("How do you want to practise?") is FREE practice: it is recorded as evidence but never moves a Set.
// One read of the server-held Set membership per unit, shared by every launch (and started early when the practice sheet opens).
function setMembersFor(unitNumber) {
  state.setMemberCache ??= new Map();
  if (!state.setMemberCache.has(unitNumber)) state.setMemberCache.set(unitNumber, loadSetMembers(state.client, unitNumber));
  const members = state.setMemberCache.get(unitNumber);
  if (state.activeLearningV2) members.then(rows => {
    if (state.currentUnitNumber !== unitNumber || state.setMemberCache.get(unitNumber) !== members) return;
    state.timingSetMembers = rows ? { unit:unitNumber, rows } : null;
    if (!rows) state.setMemberCache.delete(unitNumber);
  });
  return members;
}
async function startPathwaySession(pathwayId, continueHistory = false, choice = null, forceNew = false, standardOnly = false) {
  if (state.adaptiveJourney) return;
  state.homeworkRevision = false;
  state.homeworkTargetRound = null;
  if (!state.content) throw new Error('Vocabulary activities are still loading. Please try again.');
  // A mission that has just finished is settled on the server before the next step is read, so Continue can never start the old step again.
  // Set membership does not depend on the settling mission or the Set rows, so its read runs alongside them (and is usually already cached).
  const membersPromise = state.preview ? null : setMembersFor(state.currentUnitNumber);
  const settled = await state.settling;
  // A waiting Continue can use the read settlement just completed. Failed reads and later launches still refresh.
  if (!state.preview && (settled?.unitNumber !== state.currentUnitNumber || settled?.setRows !== state.setRows)) await refreshSetRows();
  // A locked pathway (no Sets) can never start a session, whatever asked for it.
  const step = pathwayStep(pathwayId);
  if (!step.available) throw new Error('That pathway is coming soon for this unit.');
  let selected; let pathwayChoice = null;
  // Continue studying after the Set moved on (a new stage) follows the Set: the earlier chosen activity belongs to the stage just finished.
  if (continueHistory && choice?.familyId) {
    const carried = activityFamily(pathwayId, choice.familyId);
    if (!carried || (step.phase === 'stage' && !carried.stageIds.includes(step.stage))) choice = null;
  }
  if (choice?.familyId) {
    // A student-chosen activity is NOT a separate, Set-less journey: it is the Set's CURRENT step (the server-held Set, stage and phase), with
    // the ten questions limited to the chosen activity type. It therefore carries Set identity, settles through the Set trigger, and Continue
    // follows the Set. A chosen activity this stage cannot serve for all ten words is refused, never swapped for another format.
    const family = activityFamily(pathwayId, choice.familyId);
    if (!family) throw new Error('That activity is not available in this pathway.');
    if (step.firstPassComplete) throw new Error('Every Set in this pathway is in Maintain. Mixed Practice keeps them sharp.');
    const notOffered = new Error('That activity is not part of this stage of your Set yet. Choose Recommended or another activity.');
    if (step.phase === 'stage' && !family.stageIds.includes(step.stage)) throw notOffered;
    const members = occurrencesByIds(missionTargetIds({ step }));
    if (members.length !== MISSION_SIZE) throw new Error('No suitable curated activity is available for this pathway stage yet.');
    for (const target of members) {
      try { planPathwayQuestion({ pathwayId, stageId:step.stage, content:state.content, target, mastery:state.globalMastery[target.vocabularyId] ?? {}, allowedTypes:[...family.types], seed:`unit-${state.currentUnitNumber}:${family.id}:${target.occurrenceId}` }); }
      catch { throw notOffered; }
    }
    pathwayChoice = { familyId:family.id, types:[...family.types], stageByOccurrence:null };
  }
  if (step.firstPassComplete) throw new Error('Every Set in this pathway is in Maintain. Mixed Practice keeps them sharp.');
  // Fail safe on membership drift: never start a mission the server would not count for this Set.
  if (!state.preview) {
    const drift = compareSetMembership({ pathwayId, setNumber:step.setNumber, clientMembers:step.members, serverRows:await membersPromise });
    if (drift.status === MEMBERSHIP.MISMATCH) {
      state.setMemberCache.delete(state.currentUnitNumber);
      if (state.activeLearningV2) state.timingSetMembers = null;
      throw new Error('This Set is being updated and cannot be started right now. Your progress is safe. Please tell your teacher.');
    }
  }
  // Another Recommended click may have opened the challenge during the membership read.
  if (state.adaptiveJourney) return;
  if (!standardOnly && !state.preview && state.currentUnitNumber === 4 &&
      ['meaning','context'].includes(pathwayId) && !choice && step.stage === 'recognise' && step.phase === 'stage') {
    const journey = createAdaptiveJourney({
      root, client:state.client, userId:state.userKey, pathway:pathwayId, setNumber:step.setNumber,
      unitTitle:state.currentUnitTitle, storage:globalThis.localStorage, submit:submitAttempt,
      onExit:() => { state.adaptiveJourney = null; renderCurrentUnit(); },
      onComplete:async outcome => {
        if (outcome === 'standard') {
          state.adaptiveJourney = null;
          return runAfterSaves(() => startPathwaySession(pathwayId,continueHistory,choice,forceNew,true));
        }
        state.dashboard.adaptiveCompletions = await loadVerifiedAdaptiveCompletions(state.client);
      }
    });
    state.adaptiveJourney = journey;
    return journey.start();
  }
  // A Set is exactly ten words, so a normal mission is exactly those ten: no tail, no padding, no duplicates.
  selected = occurrencesByIds(missionTargetIds({ step }));
  if (selected.length !== MISSION_SIZE) throw new Error('No suitable curated activity is available for this pathway stage yet.');
  return beginSession(pathwayRequest({ pathwayId, stageId:step.stage, pathwayChoice, selected, setStep:step, forceNew, continueHistory }));
}
function pathwayRequest({ pathwayId, stageId, pathwayChoice, selected, setStep, forceNew, continueHistory }) {
  return {
    kind:'pathway', pathwayId, stageId, familyId:pathwayChoice?.familyId ?? null, selected, setStep, forceNew, continueHistory, mode:'adaptive', durationMinutes:null,
    keepOrder:setStep?.missionKind === 'consolidate' || setStep?.missionKind === 'recovery',          // follow-ups ask the words the student missed first
    prepare:req => { state.pathwayId = pathwayId; state.pathwayStage = req.stageId; state.pathwayChoice = pathwayChoice; state.practiceFocus = null; state.mixedReview = false; state.setStep = req.setStep ?? null; },
    announce:req => {
  if (!state.preview) void trackVocabularyEvent(state.client, { event_type:'section_use', activity_id:`pathway:${pathwayId}:${req.stageId}`, skill:'vocabulary_mastery', mode:'practice', set_id:`unit-${state.currentUnitNumber}`, metadata:{ unit_number:state.currentUnitNumber, pathway_id:pathwayId, pathway_stage:req.stageId, ...(pathwayChoice ? { practice_family:pathwayChoice.familyId } : {}) } }).catch(() => {});
    } };
}
// The server's Set / stage / phase for a mission is authoritative. When it differs from what this browser last read (another tab or device
// moved the Set, or an unsettled mission was settled just now), the mission is rebuilt for the server's step instead of the stale one.
function reconcileWithServer(request, acquired) {
  const info = acquired?.server;
  const step = request.setStep;
  if (request.homeworkRevision && Array.isArray(info?.targetIds)) {
    const selected = occurrencesByIds(info.targetIds);
    if (selected.length !== 10) throw new Error('Revision content changed. Reopen this homework.');
    return { ...request, selected };
  }
  if (!step || !info || info.setNumber == null) return request;
  if (info.setNumber === step.setNumber && info.pathwayStage === step.stage && info.setPhase === step.phase) return request;
  const sets = pathwaySets(request.pathwayId);
  const members = sets.sets[info.setNumber - 1];
  if (!members || !info.pathwayStage) throw new Error('Your progress changed somewhere else. Open the pathway again to carry on.');
  const next = { ...step, setNumber:info.setNumber, stage:info.pathwayStage, phase:info.setPhase, missionKind:info.setPhase === 'consolidate' ? 'consolidate' : info.setPhase === 'recovery' ? 'recovery' : 'stage', members, weakTargetIds:info.weakTargetIds ?? [], askNextSet:null, completedStages:step.completedStages };
  const selected = occurrencesByIds(missionTargetIds({ step:next }));
  if (selected.length !== MISSION_SIZE) throw new Error('Your progress changed somewhere else. Open the pathway again to carry on.');
  return { ...request, stageId:info.pathwayStage, setStep:next, selected, keepOrder:next.missionKind !== 'stage' };
}
function missionSlotFor(request) {
  const step = request.setStep;
  return { unitNumber:state.currentUnitNumber, kind:request.kind, pathwayId:request.pathwayId ?? null, stageId:request.stageId ?? null, ...(step ? { setNumber:step.setNumber, phase:step.phase } : {}), ...(request.homeworkRevision ? { assignmentId:state.homeworkAssignmentId } : {}) };
}
// Every mission-backed session starts here. The server issues (or resumes) the mission; the client only ever receives its id and seed.
// A session that cannot have a server mission (preview, no connection object, fewer than ten targets, timed) keeps the legacy
// seeding and sends no mission fields. A mission-eligible session whose RPC fails does NOT start and never makes a second mission:
// the learner sees a plain "try again" message, or resumes the cached open mission with the same id.
function beginSession(request) {
  state.setRowsFresh = null;
  if (state.activeLearningV2) void setMembersFor(state.currentUnitNumber);
  const { kind, familyId = null, selected, forceNew = false, mode } = request;
  // A normal Set-based pathway mission must carry Set identity. Only a student-chosen activity (familyId) is free practice without a Set; a
  // pathway mission with neither can never start, so Continue cannot silently fall back to a null-Set (legacy, evidence-derived) mission.
  if (kind === 'pathway' && !request.setStep && !familyId) throw new Error('This pathway mission has no Set. Open the pathway again to carry on.');
  const eligible = !request.targetedRound && !state.preview && mode === 'adaptive' && selected.length === 10 && typeof state.client?.rpc === 'function';
  if (!eligible) return commitSession(request, null, null);
  const slot = missionSlotFor(request);
  // Fail closed: a Set-based mission whose server answer carries no Set identity (an out-of-date function, a mismatched deploy) must never
  // run as a legacy, evidence-derived mission. It does not start, and the student sees the plain "try again" message.
  let preissued = request.preissued ?? null;
  const startMission = ask => Promise.resolve(request.homeworkRevision
    ? (preissued && !ask.forceNew ? (preissued = null, request.preissued) : startHomeworkRevisionMission(state.client, state.homeworkAssignmentId, ask.forceNew))
    : startVocabularyMission(state.client, { unitNumber:ask.unitNumber, kind:ask.kind, pathwayId:ask.pathwayId, pathwayStage:ask.stageId, phase:'stage', forceNew:ask.forceNew, ...(request.setStep ? { setProgression:true, setNumber:request.setStep.askNextSet ?? null } : {}) }))
    .then(issued => { if (request.setStep && issued?.setNumber == null) throw Object.assign(new Error('The server returned a mission without a Set.'), { code:'no_set_identity' }); return issued; });
  const unavailable = acquired => {
    const message = String(acquired?.error?.serverMessage ?? '');
    if (/No further Set/i.test(message)) return new Error('Every Set in this pathway is in Maintain. Mixed Practice keeps them sharp.');
    return new Error('We could not start this mission just now. Check your connection and try again; nothing has been lost.');
  };
  const finish = (acquired, req, atSlot) => commitSession(req, acquired, atSlot);
  // A mission that has just finished is still open on the server until its settlement returns; starting the next one waits for that, so
  // "Continue" can never resume the mission the student has only just completed.
  // A durable completion intent may outlive the layout cache. Never let a new
  // start abandon that server mission just because its local layout expired.
  const recoverExpiredIntent = async () => {
    if (!state.userKey) return;
    const journal = createMissionSettlementJournal(state.userKey);
    const pending = journal.read().filter(record => record.slot.unitNumber === slot.unitNumber && record.slot.kind === slot.kind && record.slot.pathwayId === slot.pathwayId && (forceNew || loadMission(state.userKey, record.slot)?.missionId !== record.missionId));
    for (const record of pending) {
      const settled = await Promise.resolve(recordVocabularyMission(state.client, record.missionId)).catch(() => null);
      if (!settled) throw new Error('Mission answers are saved, but completion is awaiting server verification. Try again before starting a new mission.');
      if (loadMission(state.userKey, record.slot)?.missionId === record.missionId) clearMission(state.userKey, record.slot);
      journal.remove(record.missionId);
    }
  };
  return Promise.resolve(state.settling).then(recoverExpiredIntent).then(() => acquireMission({ start:startMission, userKey:state.userKey, slot, familyId, forceNew }))
    .then(acquired => {
      if (acquired.status !== 'ready') throw unavailable(acquired);
      // A cached mission whose ten targets are all finished was never settled (the page closed or the request failed). It is settled once
      // here and then replaced, so a settlement that can never succeed cannot trap the student on a finished mission.
      const cached = acquired.extras && acquired.extras.missionId === acquired.missionId ? acquired.extras : null;
      // Version drift: an open mission cached by an older release holds ten words that are no longer this Set's ten (the Set's membership
      // changed in between). Resuming it would play a mission the server cannot count, so it is replaced by a mission for the current Set.
      if (cached && request.setStep && request.setStep.missionKind === 'stage' && !request.forceNew && !request.familyId) {
        const wanted = new Set(selected.map(row => row.occurrenceId));
        if (cached.targetIds.length !== wanted.size || !cached.targetIds.every(id => wanted.has(id))) {
          clearMission(state.userKey, slot);
          return acquireMission({ start:startMission, userKey:state.userKey, slot, familyId, forceNew:true }).then(next => {
            if (next.status !== 'ready') throw unavailable(next);
            const req = reconcileWithServer(request, next);
            return finish(next, req, missionSlotFor(req));
          });
        }
      }
      if (cached && cached.targetIds.length === 10 && cached.targetIds.every(id => cached.completedTargetIds.includes(id))) {
        return Promise.resolve(recordVocabularyMission(state.client, acquired.missionId)).catch(() => null).then(settled => {
          // Homework cannot silently discard completed evidence during a failed
          // settlement or offline retry; leave the cached mission recoverable.
          if (!settled) throw new Error('Mission answers are saved, but completion is awaiting server verification. Try again before starting a new mission.');
          clearMission(state.userKey, slot);
          return Promise.resolve(request.setStep ? refreshSetRows().catch(() => {}) : null).then(() => acquireMission({ start:startMission, userKey:state.userKey, slot, familyId, forceNew:true }));
        }).then(next => {
          if (next.status !== 'ready') throw unavailable(next);
          const req = reconcileWithServer(request, next);
          return finish(next, req, missionSlotFor(req));
        });
      }
      const req = reconcileWithServer(request, acquired);
      return finish(acquired, req, req === request ? slot : missionSlotFor(req));
    });
}
function commitSession(request, acquired, slot) {
  const { familyId = null, selected, continueHistory = false, mode, durationMinutes, prepare, announce, keepOrder = false } = request;
  prepare(request);
  const resumed = acquired?.extras && acquired.extras.missionId === acquired.missionId ? acquired.extras : null;
  let ordered = selected;
  if (acquired) {
    const byId = new Map([...selected, ...(state.content?.occurrences ?? [])].map(row => [row.occurrenceId, row]));
    const seeded = () => orderMissionTargets(selected.map(row => row.occurrenceId), acquired.missionSeed);
    const ids = resumed ? resumed.targetIds : keepOrder ? selected.map(row => row.occurrenceId) : seeded();
    ordered = ids.map(id => byId.get(id)).filter(Boolean);
    if (ordered.length !== ids.length) ordered = (keepOrder ? selected.map(row => row.occurrenceId) : seeded()).map(id => byId.get(id));
  }
  const orderedIds = ordered.map(row => row.occurrenceId);
  const nonceSeed = acquired?.missionSeed ?? null;
  state.session = createSession({ unitNumber:state.currentUnitNumber, mode, durationMinutes, targetIds:orderedIds, targetedRound:Boolean(request.targetedRound), practiceMode:'adaptive', now:new Date(), ...(nonceSeed ? { optionNonce:derivePresentationNonce({ missionSeed:nonceSeed, occurrenceId:'session', slot:0 }) } : {}) });
  if (acquired) state.session = { ...state.session, missionId:acquired.missionId, missionSeed:acquired.missionSeed };
  state.queue = [...ordered]; resetSessionState(continueHistory);
  state.asks = new Map(); state.lastTiles = new Map(); state.missionLost = null; state.missionSlot = acquired ? slot : null; state.missionCorrect = new Set();
  if (acquired) {
    if (resumed) {
      state.usedContentIds = usedFromObject(resumed.usedAtStart);
      state.asks = new Map(Object.entries(resumed.asks ?? {}).map(([id, count]) => [id, Number(count) || 0]));
      state.missionCorrect = new Set((resumed.correctTargetIds ?? []).filter(id => orderedIds.includes(id)));
      const done = (resumed.completedTargetIds ?? []).filter(id => orderedIds.includes(id));
      state.session = { ...state.session, completedTargetIds:done };
      state.queue = state.queue.filter(row => !done.includes(row.occurrenceId));
    } else {
      saveMission(state.userKey, slot, { missionId:acquired.missionId, missionSeed:acquired.missionSeed, familyId, targetIds:orderedIds, completedTargetIds:[], correctTargetIds:[], usedAtStart:usedToObject(state.usedContentIds), asks:{} });
    }
  }
  announce(request);
  nextQuestion();
}
// Practice-type sheet: a short "How do you want to practise?" choice opened from a pathway card or the finish screen.
function closePracticeSheet(returnFocus = true) {
  const sheet = root?.querySelector?.('[data-practice-sheet-backdrop]'); if (!sheet) return;
  const pathwayId = sheet.dataset.pathway; sheet.remove();
  if (returnFocus) root.querySelector?.(`.vocab-pathway-card[data-pathway="${pathwayId}"]`)?.focus?.();
}
function openPracticeSheet(pathwayId, { known = true } = {}) {
  if (!state.content) throw new Error('Vocabulary activities are still loading. Please try again.');
  closePracticeSheet(false);
  if (!known) { root.insertAdjacentHTML('beforeend', renderPracticeSheet({ pathwayId, offline:true })); root.querySelector?.('[data-practice-sheet] [data-autofocus]')?.focus?.(); return; }
  const wordStates = wordSetStatesFor(pathwayId);
  const step = pathwayStep(pathwayId);
  // What the sheet offers must be what the launch accepts: only activities of the Set's current stage (see startPathwaySession).
  const options = restrictOptionsToStep(pathwayPracticeOptions({ pathwayId, content:state.content, unitMastery:state.unitMastery, globalMastery:state.globalMastery, seed:`unit-${state.currentUnitNumber}:${pathwayId}`, wordStateFor:target => wordStates[target.occurrenceId] ?? null }), step);
  const currentStage = step.stage ?? 'recognise';
  const recommended = bestAndAim(state.missions ?? [], { unitNumber:state.currentUnitNumber, kind:'pathway', pathwayId, stage:currentStage, family:'recommended' });
  root.insertAdjacentHTML('beforeend', renderPracticeSheet({ pathwayId, options, lastFamilyId:loadLastChoice(pathwayId), bestAim:recommended.best ? recommended.copy : null }));
  root.querySelector?.('[data-practice-sheet] [data-autofocus]')?.focus?.();
}
// Entry point for every control that opens the practice sheet. The launcher settles any pending mission and re-reads the
// server's Set rows before it validates, so the sheet must be built from those same rows: cached rows can be a stage behind
// (unit opened from cache, or Choose practice tapped before the finished mission is recorded) and would offer an activity the launch then rejects.
async function openFreshPracticeSheet(pathwayId) {
  if (!state.preview && state.content) void setMembersFor(state.currentUnitNumber);
  await state.settling;
  // If the Set rows cannot be refreshed we do NOT know the Set's current stage, so we do not guess from the cache: the sheet shows a retry state instead.
  let known = true;
  if (!setRowsAreFresh()) { try { await refreshSetRows(); } catch { known = false; } }
  openPracticeSheet(pathwayId, { known });
}
function timerMinutes(button) { const minutes = Number(button?.dataset?.minutes); return Number.isFinite(minutes) && minutes > 0 ? minutes : null; }
function startMixedReview(continueHistory = false, durationMinutes = null, forceNew = false) {
  if (!state.content) throw new Error('Vocabulary activities are still loading. Please try again.');
  state.pathwayId = null; state.pathwayStage = null; state.pathwayChoice = null; state.mixedReview = true; state.practiceFocus = 'adaptive'; state.setStep = null;
  const timed = Number.isFinite(Number(durationMinutes)) && Number(durationMinutes) > 0;
  const selected = liveMixedTargets(rankedTargets(timed ? Math.max(10, state.content.occurrences.length) : 10,'adaptive'));
  if (!selected.length) throw new Error('No unlocked vocabulary is ready for Mixed Practice yet.');
  const announce = () => {
    if (timed) startClock();
    if (!state.preview) void trackVocabularyEvent(state.client, { event_type:'section_use', activity_id:'session:mixed-review', skill:'vocabulary_mastery', mode:'practice', set_id:`unit-${state.currentUnitNumber}`, metadata:{ unit_number:state.currentUnitNumber, review_only:true, timed_minutes:timed ? Number(durationMinutes) : null } }).catch(() => {});
  };
  return beginSession({ kind:'mixed', selected, forceNew, continueHistory, mode:timed ? 'timed' : 'adaptive', durationMinutes:timed ? Number(durationMinutes) : null, prepare:() => {}, announce });
}
function startSession(mode, durationMinutes = null, continueHistory = false) {
  if (!state.content) throw new Error('Vocabulary activities are still loading. Please try again.');
  const timed = mode === 'timed';
  if (!timed && !state.practiceFocus) throw new Error('Choose a 0511 skill before starting.');
  const selected = rankedTargets(timed ? Math.max(10, state.content.occurrences.length) : 10, timed ? 'adaptive' : state.practiceFocus); if (!selected.length) throw new Error('No suitable curated activity is available for this practice mode yet.');
  state.session = createSession({ unitNumber:state.currentUnitNumber, mode, durationMinutes, targetIds:selected.map(row => row.occurrenceId), practiceMode:timed ? 'adaptive' : state.practiceFocus, now:new Date() });
  state.queue = [...selected]; resetSessionState(continueHistory); if (timed) startClock();
  if (!state.preview) void trackVocabularyEvent(state.client, { event_type:'section_use', activity_id:`session:${mode}:${state.session.practiceMode}`, skill:'vocabulary_mastery', mode:'practice', set_id:`unit-${state.currentUnitNumber}`, metadata:{ unit_number:state.currentUnitNumber, practice_focus:state.session.practiceMode } }).catch(() => {});
  nextQuestion();
}

async function readAssignedHomework() {
  if (!state.homeworkAssignmentId) return null;
  const { data, error } = await state.client.rpc('homework_read', { p_assignment:state.homeworkAssignmentId });
  const assignment = Array.isArray(data) ? data.find(a => a.id === state.homeworkAssignmentId) : null;
  if (error || !assignment || Number(assignment.unit_number) !== state.currentUnitNumber ||
    !VOCABULARY_PATHWAYS.some(p => p.id === assignment.pathway_id) ||
    assignment.cancelled_at || assignment.archived_at || assignment.students?.[0]?.transferred_at) {
    throw new Error('This homework assignment is not available. Return to My Homework.');
  }
  return assignment;
}
async function startHomeworkActivity(continueHistory = false) {
  await state.settling;
  const assignment = await readAssignedHomework();
  if (Number(assignment.students?.[0]?.mission_count ?? 0) >= Number(assignment.mission_target)) {
    window.location.assign('./');
    return;
  }
  if (Number(assignment.target_count)>0) return startExactHomeworkRound(assignment, continueHistory);
  state.homeworkTargetRound=null;
  await refreshSetRows();
  const step = pathwayStep(assignment.pathway_id);
  if (!step.available) throw new Error('This assigned pathway is not published yet.');
  if (!step.firstPassComplete) return runAfterSaves(() => startPathwaySession(assignment.pathway_id, continueHistory, null, false, true));
  return startAssignedRevision(assignment.pathway_id, continueHistory);
}
async function startExactHomeworkRound(assignment,continueHistory) {
  const {data,error}=await state.client.rpc('homework_start_target_round',{p_assignment:assignment.id});
  if(error||!data)throw new Error('Unable to open targeted homework. Your progress is safe.');
  if(data.complete===true){window.location.assign('./');return;}
  const remaining=data.remaining;
  if(!Array.isArray(remaining)||!remaining.length||remaining.length>20||new Set(remaining.map(x=>x.occurrenceId)).size!==remaining.length||
     remaining.some(x=>typeof x.attemptId!=='string'||typeof x.occurrenceId!=='string')||new Set(remaining.map(x=>x.attemptId)).size!==remaining.length)
    throw new Error('Assigned vocabulary is unavailable. Reopen My Homework.');
  const selected=occurrencesByIds(remaining.map(x=>x.occurrenceId));
  if(selected.length!==remaining.length)throw new Error('Assigned vocabulary is no longer available.');
  const pathwayId=assignment.pathway_id;
  // Short supported practice: no server mission, Set credit, XP or assessment claim.
  const choice={familyId:'targeted_homework',types:null};
  return beginSession({kind:'pathway',pathwayId,stageId:'apply',familyId:choice.familyId,selected,
    targetedRound:true,mode:'adaptive',durationMinutes:null,continueHistory,
    prepare:()=>{state.homeworkTargetRound={id:data.roundId,attemptIds:new Map(remaining.map(x=>[x.occurrenceId,x.attemptId]))};
      state.pathwayId=pathwayId;state.pathwayStage='apply';state.pathwayChoice=choice;state.practiceFocus=null;
      state.mixedReview=false;state.homeworkRevision=false;state.setStep=null;},
    announce:()=>{}
  });
}
async function startAssignedRevision(pathwayId, continueHistory = false) {
  const issued = await startHomeworkRevisionMission(state.client, state.homeworkAssignmentId);
  const selected = occurrencesByIds(issued.targetIds);
  if (selected.length !== 10) throw new Error('Assigned revision vocabulary is unavailable. Your progress is safe.');
  const choice = { familyId:'homework_revision', types:null };
  return beginSession({
    kind:'pathway', pathwayId, stageId:'mastery', familyId:'homework_revision', selected,
    setStep:null, homeworkRevision:true, preissued:issued, forceNew:false,
    continueHistory, mode:'adaptive', durationMinutes:null,
    prepare:() => {
      state.pathwayId=pathwayId; state.pathwayStage='mastery'; state.pathwayChoice=choice;
      state.practiceFocus=null; state.mixedReview=false; state.homeworkRevision=true; state.setStep=null;
    },
    announce:() => {}
  });
}
async function showHomeworkSettlement() {
  if (!state.homeworkAssignmentId) return;
  const assignment = await readAssignedHomework();
  const count = Number(assignment.students?.[0]?.mission_count ?? 0);
  const target = Number(assignment.mission_target);
  const noun=Number(assignment.target_count)>0?'practice rounds':'missions';
  const heading = root.querySelector('[data-session-finish-heading]');
  if (!heading) return;
  root.querySelector('[data-homework-settlement]')?.remove();
  const notice = document.createElement('p');
  notice.dataset.homeworkSettlement = '';
  notice.setAttribute('role','status');
  notice.textContent = count >= target
    ? `Homework completed — ${target} of ${target} ${noun}!`
    : `Homework: ${count} of ${target} ${noun} completed. ${Math.max(0,target-count)} remaining.`;
  heading.insertAdjacentElement('afterend',notice);
}

function continuePractice() {
  if (state.homeworkAssignmentId) return startHomeworkActivity(true);
  if (state.pathwayId) return startPathwaySession(state.pathwayId, true, state.pathwayChoice);
  if (state.mixedReview) return startMixedReview(true, state.session?.mode === 'timed' ? state.session.durationMinutes : null);
  if (state.session?.mode === 'timed') { startSession('timed', state.session.durationMinutes, true); return; }
  if (state.practiceFocus) { startSession('adaptive', null, true); return; }
  throw new Error('No practice route is available to continue.');
}
function remainingLabel() { if (!state.session) return ''; if (state.session.mode === 'adaptive') { const { done, total } = missionProgress(state.session); return `${done} / ${total} activities`; } const ms = Math.max(0, new Date(state.session.expiresAt).getTime() - Date.now()); const seconds = Math.ceil(ms / 1000); const minutes = Math.floor(seconds / 60); return `${minutes}:${String(seconds % 60).padStart(2,'0')} remaining`; }
function startClock() { clearClock(); state.clock = window.setInterval(() => { const label = root.querySelector?.('.vocab-topbar > span'); if (label) label.textContent = remainingLabel(); if (state.session && isSessionComplete(state.session, new Date())) void finishSessionWhenSaved(); }, 1000); }
function clearClock() { if (state.clock) { window.clearInterval(state.clock); state.clock = null; } }
function buildNextForTarget(target) {
  const masteryState = state.globalMastery[target.vocabularyId] ?? freshMastery();
  const recent = state.recentActivities.get(target.occurrenceId) ?? []; const recovery = state.recoveryNeeded.has(target.occurrenceId);
  const usedContentIds = state.usedContentIds.get(target.occurrenceId) ?? [];
  // A Recovery mission rebuilds the words the student missed with the planner's existing temporary one-stage support (Locked: scaffolded, same stage).
  const recoveryMissionWord = state.setStep?.missionKind === 'recovery' && (state.setStep.weakTargetIds ?? []).includes(target.occurrenceId);
  const reviewDue = Boolean(masteryState.reviewDueAt && new Date(masteryState.reviewDueAt).getTime() <= Date.now());
  const common = {
    content:state.content,
    target,
    mastery:masteryState,
    recentActivities:recent,
    supportState:{ recycle:recovery || recoveryMissionWord, struggling:recovery || recoveryMissionWord },
    reviewDue,
    usedContentIds,
    seed:`${target.occurrenceId}:${state.session.completedAttempts.length}:${state.session.mode}`,
    optionNonce:state.session.optionNonce
  };
  // Server-issued mission: content comes from H(missionSeed, occurrence, slot, activity type) and presentation from a separate nonce.
  // slot = the target's place in the mission + 10 per earlier finished ask of it, so recovery re-asks differ and a resume repeats exactly.
  const missionSeed = state.session.missionSeed ?? null;
  const placed = state.session.targetIds.indexOf(target.occurrenceId);
  const slot = Math.max(0, placed) + 10 * (state.asks?.get(target.occurrenceId) ?? 0);
  const avoidTileOrders = state.lastTiles?.get(target.occurrenceId) ?? [];
  if (missionSeed) common.optionNonce = derivePresentationNonce({ missionSeed, occurrenceId:target.occurrenceId, slot });
  let built;
  if (state.mixedReview) {
    built = planMixedReviewQuestion({ content:state.content, target, unitMastery:state.unitMastery, globalMastery:state.globalMastery, recentActivities:recent.map(entry => entry.type), usedContentIds, seed:common.seed, missionSeed, slot, optionNonce:common.optionNonce, avoidTileOrders });
  } else if (state.pathwayId) {
    built = planPathwayQuestion({ pathwayId:state.pathwayId, stageId:state.pathwayChoice?.stageByOccurrence?.get(target.occurrenceId) ?? state.pathwayStage, allowedTypes:state.pathwayChoice?.types ?? null, content:state.content, target, mastery:masteryState, recentActivities:recent.map(entry => entry.type), usedContentIds, supportState:common.supportState, seed:common.seed, optionNonce:common.optionNonce, missionSeed, slot, avoidTileOrders });
  } else {
    built = state.session.mode === 'timed'
      ? buildTimedMixedQuestion({ ...common, previousActivityType:state.timedPreviousActivityType })
      : buildTargetPracticeQuestion({ ...common, practiceMode:state.session.practiceMode ?? state.practiceFocus });
  }
  const targetItem = built.item; const targetContexts = built.contexts; const question = built.question;
  if (Array.isArray(question.tiles)) state.lastTiles?.set(target.occurrenceId, [...(state.lastTiles.get(target.occurrenceId) ?? []).slice(-3), question.tiles.join('')]);
  if (state.session.mode === 'timed') state.timedPreviousActivityType = question.type;
  if (question.contentId) {
    // Keep record and operation-specific variant identities in the existing target history.
    const variant = question.activityVariantId == null ? [] : [JSON.stringify([question.contentId, question.type, question.activityVariantId])];
    state.usedContentIds.set(target.occurrenceId, [...new Set([...usedContentIds, question.contentId, ...variant])]);
    saveSeenContent(state.userKey, target.occurrenceId, [question.contentId, ...variant]);
  }
  const contextRecord = targetContexts.find(ctx => ctx.contextId === question.contentId) ?? null; const activityRecord = state.content.activitiesById[question.contentId] ?? null;
  const primaryEvidenceTargetId = question.primaryEvidenceTargetId ?? activityRecord?.activityData?.primaryEvidenceTargetId ?? (question.contentSource === 'item' ? target.vocabularyId : null);
  // Meaning → Match: one visible set of pairs is still ONE activity (one primary evidence target, one answer payload).
  const matchSet = buildMatchSet({ ...question, primaryEvidenceTargetId });
  if (question.type === 'word_definition_match' && !matchSet) throw new Error('Meaning Match needs at least three curated pairs.');
  return { target, item:targetItem, context:contextRecord, activityRecord, question, pathwayPlan:built.plan ?? null, recovery, retry:false, support:null, initialError:false, primaryEvidenceTargetId, matchSet, matchState:matchSet ? newMatchState() : null };
}
function nextQuestion() {
  if (!state.session) return; if (isSessionComplete(state.session, new Date())) { void finishSessionWhenSaved(); return; }
  if (!state.queue.length) { if (state.session.mode === 'timed') { const refill = rankedTargets(Math.min(20, state.content.occurrences.length), 'adaptive'); state.queue = state.mixedReview ? liveMixedTargets(refill) : refill; } else { void finishSessionWhenSaved(); return; } }
  let current = null; let guard = state.queue.length;
  while (!current && guard > 0) { const target = state.queue.shift(); guard -= 1; if (!target) break; if (state.session.mode === 'adaptive' && state.session.completedTargetIds.includes(target.occurrenceId) && !state.recoveryNeeded.has(target.occurrenceId)) continue; try { current = buildNextForTarget(target); } catch { state.queue.push(target); } }
  if (!current) { if (state.session.mode === 'timed') { void finishSessionWhenSaved(); return; } if (Number(state.session.summary?.practised) > 0 || state.session.completedTargetIds?.length) { void finishSessionWhenSaved(); return; } throw new Error('No suitable curated activity is available for this practice mode yet.'); }
  state.current = current; renderCurrentQuestion();
}
function renderCurrentQuestion(feedback = null) { if (!state.current) return; const currentMastery = state.globalMastery[state.current.target.vocabularyId] ?? freshMastery(); renderVocabularyQuestion(root, { unitNumber:state.currentUnitNumber, unitTitle:state.current.target.unitTitle, question:state.current.question, term:state.current.item.term, sessionLabel:remainingLabel(), learningStage:deriveLearningStage(currentMastery), feedback, retry:state.current.retry, support:state.current.support, matchSet:state.current.matchSet ?? null, matchState:state.current.matchState ?? null, streak:state.streak ?? 0, sessionScore:state.session?.summary?.strengthened ?? 0, missionSize:state.session?.mode === 'adaptive' ? missionProgress(state.session).total : null }); decoratePreview(); if (state.homeworkRevision || state.homeworkTargetRound) { const note=document.createElement('p'); note.className='vocab-homework-revision-note'; note.textContent=state.homeworkTargetRound?'Targeted practice — these are the vocabulary targets your teacher selected.':'Revision Mission — You have already mastered this pathway. Your practice counts towards homework.'; root.firstElementChild?.prepend(note); } if (state.attempts?.blocked) renderSyncWarning(); state.activeLearningV2?.sync(); }
function markVocabularyAttemptLocally(current, rawAnswer) {
  const sense = Array.isArray(current.item?.senses) ? current.item.senses.find(candidate => candidate?.senseId === current.target.senseId) : null; if (!sense) throw new Error('This vocabulary question is missing its marking data.');
  const reference = current.question.markingReference ?? {}; const markingContext = { contextId:current.context?.contextId ?? current.question.contentId, activityContentId:current.activityRecord?.activityContentId ?? null, acceptedAnswers:reference.acceptedAnswers ?? [], distractors:reference.distractors ?? [], ...(Array.isArray(reference.slotAnswers) ? { slotAnswers:reference.slotAnswers } : {}) };
  const marked = markCuratedAnswer({ item:{ vocabularyId:current.item.vocabularyId }, sense, context:markingContext, questionType:current.question.type, rawAnswer });
  return { ...marked, strand:current.question.strands?.[0], strands:current.question.strands ?? marked.evidence?.strands ?? [] };
}
function updatesTargetMastery(current) { if (current.context) return true; return Boolean(current.primaryEvidenceTargetId && current.primaryEvidenceTargetId === current.target.vocabularyId); }
function evidenceFor(current, result, flags) {
  return { strand:result.strand, strands:current.question.strands, correct:result.correct, evidenceStrength:current.question.evidenceStrength, supportLevel:flags.supportLevel, productive:current.question.productive, repeatedGuess:false, firstAttempt:flags.firstAttempt, retryUsed:flags.retryUsed, recoveredLater:flags.recoveredLater, contextId:current.context?.contextId ?? null, activityContentId:current.activityRecord?.activityContentId ?? null, questionType:current.question.type, activityType:current.question.type, review:state.preview ? false : flags.review };
}
// A mission is an untimed ten-activity pathway or Mixed Practice session. Its id is created once per session and rides on every
// attempt so the server can rebuild the mission from its own graded attempts; it never carries a score, streak or star count.
function missionFields() {
  const id = state.session?.missionId;
  if (!id || state.missionLost === id || state.preview || state.session.mode !== 'adaptive' || state.session.targetIds.length !== 10) return {};
  if (state.mixedReview) return { missionId:id, missionSize:10, missionKind:'mixed', practiceFamily:'mixed' };
  if (state.pathwayId) return { missionId:id, missionSize:10, missionKind:'pathway', practiceFamily:state.pathwayChoice?.familyId ?? 'recommended' };
  return {};
}
function persistVocabularyAttempt(current, rawAnswer, flags, localResult) {
  const contentSource = current.activityRecord ? 'unit_activity' : current.context ? 'context' : 'item';
  const pathwayFields = state.mixedReview && current.pathwayPlan ? { pathwayId:current.pathwayPlan.pathwayId, pathwayStage:current.pathwayPlan.learnerStage, servedPathwayStage:current.pathwayPlan.servedStage ?? current.pathwayPlan.learnerStage } : state.pathwayId ? { pathwayId:state.pathwayId, pathwayStage:current.pathwayPlan?.learnerStage ?? state.pathwayStage, servedPathwayStage:current.pathwayPlan?.servedStage ?? state.pathwayStage } : {};
  const payload = { occurrenceId:current.target.occurrenceId, contextId:current.context?.contextId ?? null, activityContentId:current.activityRecord?.activityContentId ?? null, activityVariantId:current.question.activityVariantId ?? null, contentSource, primaryEvidenceTargetId:current.primaryEvidenceTargetId, questionType:current.question.type, rawAnswer, ...(current.matchSet && typeof current.matchFirstCheckRawAnswer === 'string' ? {matchFirstCheckRawAnswer:current.matchFirstCheckRawAnswer} : {}), strands:current.question.strands, evidenceStrength:current.question.evidenceStrength, supportLevel:flags.declaredSupportLevel ?? flags.supportLevel, productive:current.question.productive, repeatedGuess:false, firstAttempt:flags.firstAttempt, retryUsed:flags.retryUsed, recoveredLater:flags.recoveredLater, review:flags.review, preview:false, ...pathwayFields, ...missionFields() };
  const reserved=flags.firstAttempt?state.homeworkTargetRound?.attemptIds.get(current.target.occurrenceId):null;
  current.pendingAttemptId ??= reserved ?? crypto.randomUUID();
  payload.attemptId = current.pendingAttemptId;
  const queued = attempts().enqueue({ payload, localCorrect:localResult.correct, context:{ occurrenceId:current.target.occurrenceId, vocabularyId:current.target.vocabularyId, missionSlot:state.missionSlot ?? null, completeTarget:current.recovery || !(current.initialError || !localResult.correct), completionCandidate:Boolean(payload.missionId && state.session?.targetIds?.length===10 && (current.recovery || !(current.initialError || !localResult.correct)) && state.session.targetIds.every(id=>id===current.target.occurrenceId || state.session.completedTargetIds?.includes(id))), nextAsk:(current.retry && (current.initialError || !localResult.correct) && !current.recovery) ? (state.asks.get(current.target.occurrenceId) ?? 0) + 1 : null } });
  if(reserved)state.homeworkTargetRound.attemptIds.delete(current.target.occurrenceId);
  current.pendingAttemptId = null;
  return queued;
}
async function returnToCurrentUnit() {
  state.activeLearningV2?.stop();
  // Leaving is independent of saving; keep the queued attempt and its sync guard intact.
  clearClock();
  state.current = null;
  state.session = null;
  state.queue = [];
  state.pathwayId = null; state.pathwayStage = null; state.pathwayChoice = null; state.mixedReview = false; state.setStep = null; state.practiceFocus = null; state.homeworkTargetRound=null;
  renderCurrentUnit();
  if (attempts().blocked) showSyncWarning(new Error('Vocabulary progress is still unsaved.'));
}
// Question-to-question navigation never waits for the network. Everything nextQuestion() reads is local session
// state (queue, recovery set, recent activity, mission progress) plus globalMastery, which handleAnswer has already
// updated with the same shared engine the server runs; server-applied pathway progression is only consumed when a
// session finishes or a new one starts, and both of those wait for the queue. Saving continues in order, in the
// background, with stable attempt ids. Only when a save is blocked AND several answers are already waiting behind
// it does Next try to recover first, so the unsaved backlog stays small.
const MAX_UNSAVED_WHILE_BLOCKED = 3;
async function advanceToNextQuestion() {
  const current = state.current;
  if (!current) return;
  if (attempts().blocked && !await attempts().retry()) { renderSyncWarning(); return; }
  if (state.current !== current) return;
  nextQuestion();
}
// Starting a session reads server-applied pathway progression, so a new pathway / Mixed Practice / Continue session may
// start only once every earlier answer is actually saved. Nothing pending (the common case) starts synchronously.
// Otherwise: wait for the queue; if it ended blocked, try once more; if it is still not clear, do NOT start, keep the
// learner where they are, show the sync warning with its retry control, and leave every queued attempt untouched.
function runAfterSaves(start) {
  const fail = error => renderVocabularyError(root, error instanceof Error ? error.message : 'Unable to start that activity.');
  const go = () => { try { const started = start(); if (started && typeof started.then === 'function') started.catch(fail); } catch (error) { fail(error); } };
  const queue = attempts();
  if (!queue.pending && !queue.blocked) { go(); return; }
  if (state.handoffPending) return;                       // one hand-off at a time: a second click cannot start a second session
  state.handoffPending = true;
  void (async () => {
    try {
      let clear = await queue.settled();
      if (!clear) clear = await queue.retry() && !queue.pending && !queue.blocked;
      if (!clear) { renderSyncWarning(); return; }
    } catch (error) { renderSyncWarning(); return; } finally { state.handoffPending = false; }
    go();
  })();
}
function recordRecentActivity(current, result) { const recent = state.recentActivities.get(current.target.occurrenceId) ?? []; const entry = { type:current.question.type, contentId:current.question.contentId, correct:result.correct }; state.recentActivities.set(current.target.occurrenceId, [...recent, entry].slice(-5)); }
function handleAnswer(form, providedAnswer = null) {
  if (!state.current || !state.session) return;
  // Never accept more answers while a prior server rejection blocks ordered saving.
  if (attempts().blocked) { renderSyncWarning(); return; }
  if (state.session.mode === 'timed' && isSessionComplete(state.session, new Date())) { void finishSessionWhenSaved(); return; }
  const input = form?.querySelector?.('input[name="answer"], select[name="answer"]'); const current = state.current; if (current.answered) return;
  if (current.matchSet && providedAnswer == null) {
    // Whole-set check. Nothing is marked until every word is paired. Correct pairs lock; wrong pairs reopen. The existing
    // single-answer attempt is recorded only when it would be anyway: the primary pair was wrong (first attempt → supported
    // retry → move on), or every pair is right. Primary right but other pairs wrong is formative: no attempt, no counters.
    const checked = checkMatchSet(current.matchSet, current.matchState);
    if (!checked.complete) { paintMatchSet(current, null, 'Pair every word with a definition, then check.'); return; }
    current.matchState = checked.state;
    // Capture the primary answer on the first complete submitted check, before any early return.
    // Other pairs and subsequent corrections are not new evidence.
    current.matchFirstCheckRawAnswer ??= checked.rawAnswer;
    if (checked.primaryCorrect && !checked.allCorrect) { paintMatchSet(current); return; }
    providedAnswer = checked.rawAnswer;
  }
  if (current.question.responseMode === 'slots' && providedAnswer == null) {
    // Multi-slot typed Mastery: every box must be filled, then the boxes travel as ONE answer. No partial credit exists downstream.
    const boxes = [...(form?.querySelectorAll?.('[data-slot-input]') ?? [])].map(box => String(box.value ?? '').trim());
    if (!boxes.length || boxes.some(value => !value)) { const notice = form?.querySelector?.('[data-slot-notice]'); if (notice) notice.textContent = 'Type an answer in every gap before checking.'; return; }
    const canonical = Array.isArray(current.question.slotCanonicalIndex) ? boxes.reduce((out, value, index) => { out[current.question.slotCanonicalIndex[index]] = value; return out; }, []) : boxes;
    providedAnswer = encodeSlotAnswer(canonical);
  }
  const rawAnswer = providedAnswer != null ? String(providedAnswer) : (input?.value ?? '');
  if (current.question.responseMode === 'tiles' && !form?.querySelector?.('[data-tile-answer].is-used')) {
    // Spelling & Recall: validation only. Nothing is marked, saved or counted; the message sits in an alert region that the
    // first tile selection empties again. Other tile activities keep their existing wording.
    const notice = current.question.type === 'spelling_rebuild' ? form?.querySelector?.('[data-tile-validation]') : null;
    if (notice) { notice.textContent = 'Choose at least one letter before checking your answer.'; return; }
    const build = form?.querySelector?.('[data-tile-build]');
    if (build) build.textContent = 'Choose at least one tile before checking.';
    return;
  }
  if (current.question.stageVariant === 'missing-letters' && providedAnswer == null && !String(input?.value ?? '').trim()) { const notice = form?.querySelector?.('[data-tile-validation]'); if (notice) notice.textContent = 'Fill every missing letter before checking your answer.'; return; }
  // Hidden answer controls do not participate in native required validation. Reject invalid wire values before marking, mastery changes or enqueueing.
  if (!rawAnswer.trim() || rawAnswer.length > 500) {
    let notice = form?.querySelector?.('[data-answer-validation]');
    if (!notice && form) {
      notice = document.createElement('p'); notice.className = 'vocab-inline-validation'; notice.dataset.answerValidation = 'true'; notice.setAttribute('role', 'alert'); form.append(notice);
    }
    if (notice) notice.textContent = !rawAnswer.trim() ? 'Choose or enter an answer before checking.' : 'Your answer is too long. Shorten it before checking.';
    return;
  }
  const previousGlobal = state.globalMastery[current.target.vocabularyId] ?? freshMastery(); const previousGlobalStatus = previousGlobal.status ?? 'new'; const review = Boolean(previousGlobal.reviewDueAt && new Date(previousGlobal.reviewDueAt).getTime() <= Date.now());
  // supportLevel feeds evidence exactly as before. declaredSupportLevel is what the browser tells the server about the question it served: a lower-stage recovery question is temporary support, as the pathway planner declared.
  const retrySupport = current.retry ? (current.support?.supportLevel ?? 'light') : 'none';
  const flags = { firstAttempt:!current.retry, retryUsed:current.retry, recoveredLater:current.recovery, review, supportLevel:retrySupport, declaredSupportLevel:current.retry ? retrySupport : (current.pathwayPlan?.supportLevel ?? 'none') };
  const result = markVocabularyAttemptLocally(current, rawAnswer);
  if (!state.preview) {
    try { void persistVocabularyAttempt(current, rawAnswer, flags, result); }
    catch (error) {
      let notice = form?.querySelector?.('[data-answer-validation]');
      if (!notice && form) { notice = document.createElement('p'); notice.dataset.answerValidation = 'true'; notice.className = 'vocab-inline-validation'; notice.setAttribute('role','alert'); form.append(notice); }
      if (notice) notice.textContent = 'Your answer has not been saved. Device storage is unavailable. Please try again.';
      return;
    }
  }
  playCue(result.correct ? 'correct' : 'incorrect'); const shouldUpdate = updatesTargetMastery(current); const nextGlobal = shouldUpdate ? applyEvidence(previousGlobal, evidenceFor(current, result, flags), new Date()) : previousGlobal;
  if (shouldUpdate) {
    const previousPattern = previousGlobal.recentErrorPattern ?? state.unitMastery[current.target.occurrenceId]?.recentErrorPattern ?? null;
    const nextErrorPattern = result.correct ? (nextGlobal.recentErrorCount > 0 ? previousPattern : null) : (result.misconceptionCategory ?? 'retrieval_failure');
    state.globalMastery[current.target.vocabularyId] = { ...nextGlobal, recentErrorPattern:nextErrorPattern };
    const previousUnit = state.unitMastery[current.target.occurrenceId] ?? { contextualEvidence:{} };
    const previousDetail = previousUnit.contextualEvidence ?? {};
    state.unitMastery[current.target.occurrenceId] = { ...previousUnit, status:nextGlobal.status, recentErrorPattern:nextErrorPattern, contextualEvidence:{ ...previousDetail, strandEvidence:nextGlobal.strandEvidence } };
  }
  const recoverySucceeded = current.recovery && result.correct;
  const message = supportiveFeedback({ correct:result.correct, misconceptionCategory:result.misconceptionCategory, recovery:recoverySucceeded, term:current.item.term, meaning:current.item.coreMeaning, questionType:current.question.type, variant:state.session.completedAttempts.length + [...String(current.target.occurrenceId)].reduce((sum, char) => sum + char.charCodeAt(0), 0) });
  if (!result.correct && !current.retry) { current.initialError = true; current.retry = true; current.support = buildSupportStep(current.question, { correct:false, misconceptionCategory:result.misconceptionCategory, attemptNumber:1 }); renderCurrentQuestion({ correct:false, message }); return; }
  current.answered = true;
  recordRecentActivity(current, result); const hadError = current.initialError || !result.correct;
  if (hadError && !current.recovery) { state.recoveryNeeded.add(current.target.occurrenceId); state.queue.push(current.target); } else if (current.recovery) state.recoveryNeeded.delete(current.target.occurrenceId);
  const completeTarget = current.recovery || !hadError;
  if (completeTarget && result.correct) state.missionCorrect.add(current.target.occurrenceId);   // the server scores a mission by the targets that finished correct
  state.session = completeAttempt(state.session, { targetId:current.target.occurrenceId, evidence:{ correct:result.correct, recovery:recoverySucceeded, activityType:current.question.type }, completeTarget, strengthened:result.correct, movedToSecure:shouldUpdate && previousGlobalStatus !== 'secure' && nextGlobal.status === 'secure', mastered:shouldUpdate && previousGlobalStatus !== 'mastered' && nextGlobal.status === 'mastered', needsAnotherLook:completeTarget && !result.correct });
  if (state.missionSlot && state.session.missionId) {
    if (hadError && !current.recovery) state.asks.set(current.target.occurrenceId, (state.asks.get(current.target.occurrenceId) ?? 0) + 1);
  }
  current.support = !result.correct ? buildSupportStep(current.question, { correct:false, misconceptionCategory:result.misconceptionCategory, attemptNumber:2 }) : null;
  if (current.matchSet) current.matchState = result.correct && Object.keys(current.matchState.settled).length === current.matchSet.words.length ? finishedMatchState(current.matchSet, current.matchState) : revealMatchSet(current.matchSet, current.matchState);
  state.streak = result.correct && !hadError ? (state.streak ?? 0) + 1 : 0;
  const { done, total } = missionProgress(state.session);
  const momentum = total >= 6 && done === Math.floor(total / 2) && completeTarget ? `Halfway — ${done} of ${total}` : streakMomentum(state.streak);
  renderCurrentQuestion({ correct:result.correct, message, momentum, filledAnswer:result.correct ? String(rawAnswer ?? '').trim() : '' });
}
// Meaning → Match interaction. Taps only change the pairing state and repaint the set in place (focus is kept), so a tap
// never re-renders the question, never touches the attempt queue, and never changes session counters.
function paintMatchSet(current, focusSelector = null, message = null) {
  if (!current?.matchSet || !root) return;
  repaintMatchSet(root, renderMatchSet(current.matchSet, current.matchState, { retry:current.retry }), focusSelector);
  if (message) { const status = root.querySelector?.('[data-match-status]'); if (status) status.textContent = message; }
}
function handleMatchTap(node) {
  const current = state.current;
  if (!current?.matchSet || current.answered) return;
  const side = node.dataset.matchWord ? 'word' : 'definition'; const id = node.dataset.matchWord ?? node.dataset.matchDefinition;
  current.matchState = tapMatchItem(current.matchSet, current.matchState, side, id);
  paintMatchSet(current, `[data-match-${side}="${id}"]`);
}
function handleMatchDrop(wordId, definitionId, side, id) {
  const current = state.current;
  if (!current?.matchSet || current.answered) return;
  current.matchState = pairMatchItems(current.matchSet, current.matchState, wordId, definitionId);
  paintMatchSet(current, `[data-match-${side}="${id}"]`);
}
if (root) installMatchDrag(root, { canDrag: () => Boolean(state.current?.matchSet && !state.current.answered), onPair: handleMatchDrop });
function toggleSound(button) {
  const on = setSoundEnabled(!soundEnabled());
  button.setAttribute?.('aria-pressed', on ? 'true' : 'false');
  button.textContent = `Sound: ${on ? 'on' : 'off'}`;
  if (on) playCue('correct');
}
// What the completion screen shows. For a mission that belongs to a Set the numbers are the ones the SERVER will derive (targets that
// finished correct) and the next step is the pure progression applied to the Set's server-held state; hidden word evidence is not read.
function setFinishContext(finished) {
  const step = state.setStep;
  if (!step || !state.pathwayId) return null;
  const missed = step.members.filter(id => !state.missionCorrect.has(id));
  const score = step.members.length - missed.length;
  const credited = !state.preview && finished.mode === 'adaptive' && Boolean(finished.missionId) && state.missionLost !== finished.missionId;
  const projection = credited ? projectSettlement({ step, missionId:finished.missionId, score, missedTargetIds:missed }) : null;
  return { step, score, missed, projection };
}
function finishModelForSet(context, finished, projection = context.projection) {
  const { step, score } = context;
  return buildSessionFinishModel({ summary:finished.summary, pathwayId:state.pathwayId, startStage:step.stage, preview:state.preview, fixedMissionSize:10,
    setInfo:{ setNumber:step.setNumber, setCount:step.setCount, score, completedStages:step.completedStages, next:describeNext({ step, projection }) } });
}
function finishSession() {
  state.activeLearningV2?.stop();
  if (!state.session) return;
  state.setRowsFresh = null;
  if (state.session.mode === 'timed') state.session = expireSession(state.session, new Date());
  clearClock();
  const finished = state.session;
  const setContext = setFinishContext(finished);
  // Free practice (a chosen activity) never moves a Set, so its screen makes no stage claim at all.
  const finishModel = state.pathwayId && !state.homeworkTargetRound
    ? (setContext
      ? finishModelForSet(setContext, finished)
      : buildSessionFinishModel({ summary:finished.summary, pathwayId:state.pathwayId, startStage:state.pathwayStage, preview:state.preview, fixedMissionSize:10, setInfo:{ setNumber:null, setCount:null, score:null, completedStages:[], next:null } }))
    : null;
  state.current = null;
  if (!state.preview) void trackVocabularyEvent(state.client, { event_type:'exercise_result', activity_id:`session_complete:${finished.mode}:${state.pathwayId ?? (state.mixedReview ? 'mixed-review' : finished.practiceMode ?? 'adaptive')}`, skill:'vocabulary_mastery', mode:'practice', set_id:`unit-${finished.unitNumber}`, score:finished.summary.strengthened, max_score:Math.max(1, finished.summary.practised), metadata:{ unit_number:finished.unitNumber, pathway_id:state.pathwayId, pathway_stage:state.pathwayStage, review_only:state.mixedReview } }).catch(() => {});
  const missionId = !state.preview && (state.pathwayId || state.mixedReview) && finished.mode === 'adaptive' && state.missionLost !== finished.missionId ? finished.missionId ?? null : null;
  const summaryArgs = { durationMinutes:finished.durationMinutes, summary:finished.summary, practiceMode:finished.practiceMode ?? 'adaptive', pathwayId:state.pathwayId, engagementPending:Boolean(missionId) };
  renderSessionSummary(root, { ...summaryArgs, finishModel });
  decoratePreview();
  if (state.homeworkTargetRound) state.settling=showHomeworkSettlement().catch(()=>{const h=root.querySelector('[data-session-finish-heading]');if(h){const p=document.createElement('p');p.textContent='Answers saved; reopen My Homework to verify completion.';h.after(p);}}).finally(()=>{state.settling=null;});
  if (missionId) state.settling = settleMission(missionId, { finishModel, setContext, finished, summaryArgs })
    .then(async result => { if (state.homeworkAssignmentId) await showHomeworkSettlement(); return result; })
    .catch(() => {}).finally(() => { state.settling = null; });
  root.querySelector?.('[data-session-finish-heading]')?.focus?.();
  playCompletionSequence(root);
  playCue('finish');
}
// The server rebuilds the finished mission from its own graded attempts and returns the facts; everything shown here is derived from those rows.
async function settleMission(missionId, { finishModel = null, setContext = null, finished = null, summaryArgs = null } = {}) {
  // Settlement never depends on the screen: the Set must advance even if the results screen has been left or has no engagement slot.
  let slot = root?.querySelector?.('[data-engagement-slot]') ?? null;
  const unitNumber = state.currentUnitNumber;
  let refreshed = null;
  const settlementSlot = state.missionSlot;
  const row = await recordVocabularyMission(state.client, missionId);
  if (!row) throw new Error('Mission settlement has not yet been confirmed.');
  if (row && settlementSlot && loadMission(state.userKey, settlementSlot)?.missionId === missionId) clearMission(state.userKey, settlementSlot);
  if (row && state.userKey) { try { createMissionSettlementJournal(state.userKey).remove(missionId); } catch { /* confirmed server settlement; any remaining intent is safe to replay */ } }
  // The server has now applied (or refused) the mission to the Set. Read the authoritative state; if it disagrees with the projection the
  // screen was painted from, the screen is repainted from the server's state before anything else is added to it.
  let shownModel = finishModel;
  if (row && setContext) {
    try {
      if (Number(row.unit_number) === unitNumber && unitNumber === state.currentUnitNumber && Array.isArray(row.pathway_sets)) {
        state.setRows = row.pathway_sets;
        markSetRowsFresh(unitNumber);
        const cached = state.unitCache.get(unitNumber); if (cached) cached.setRows = state.setRows;
      } else await refreshSetRows();
      if (unitNumber === state.currentUnitNumber) refreshed = { unitNumber, setRows:state.setRows };
    } catch { /* the next start re-reads the server state */ }
    const settled = serverSetProjection(setContext);
    if (settled && !sameProjection(settled, setContext.projection) && slot && root?.contains?.(slot)) {
      shownModel = finishModelForSet(setContext, finished, settled);
      renderSessionSummary(root, { ...summaryArgs, finishModel:shownModel });
      slot = root.querySelector?.('[data-engagement-slot]');
      root.querySelector?.('[data-session-finish-heading]')?.focus?.();
    }
  }
  if (!slot || !root?.contains?.(slot)) return refreshed;
  if (!row) { slot.remove(); return; }
  state.missions = [...(state.missions ?? []).filter(existing => existing.mission_id !== row.mission_id), row];
  const evaluation = evaluateMission(state.missions, row.mission_id);
  const challenge = nextChallenge({ evaluation, stageId:shownModel?.nextStageId ?? shownModel?.stageId ?? null, answersToClear:null, stageCleared:shownModel?.variant === 'stage-complete' || shownModel?.variant === 'set-complete', mastered:shownModel?.variant === 'mastered' });
  const before = engagementData(state.missions.filter(existing => existing.mission_id !== row.mission_id));
  const after = engagementData(state.missions);
  const unlocked = newAchievements(after.list, state.userKey);
  markAchievementsSeen(after.list, state.userKey);
  // The legacy XP projection may include stage placement or historical
  // milestones that the active ledger cannot award. Avoid promising that delta.
  const info = describeEngagement(evaluation, challenge, state.studentLedgerXp === null
    ? { xpGained:Math.max(0, after.xp.total - before.xp.total), level:after.xp.level, levelUp:after.xp.level > before.xp.level, unlocked }
    : { xpGained:0, unlocked:[] });
  if (!info) { slot.remove(); return refreshed; }
  slot.innerHTML = renderEngagementStrip(info);
  slot.dataset.engagement = 'ready'; slot.dataset.personalBest = String(info.isPersonalBest); slot.removeAttribute('aria-busy');
  return refreshed;
}
// The Set the mission was played in, as the server now holds it, in the same shape projectSettlement() returns.
function serverSetProjection(context) {
  const row = groupSetRows(state.setRows)[state.pathwayId]?.[context.step.setNumber];
  if (!row) return null;
  const maintain = row.status === 'maintain';
  return { stage:row.stage, phase:row.phase, maintain, advanced:maintain || row.stage !== context.step.stage, advancedWithSupport:(row.advancedWithSupport ?? []).length > (context.step.advancedWithSupportCount ?? 0) };
}
function sameProjection(a, b) { return Boolean(a && b) && a.stage === b.stage && a.phase === b.phase && a.maintain === b.maintain; }
// The results screen reads server-applied pathway progression, so finishing is the one place that must wait for the
// save queue. With nothing pending it finishes synchronously; otherwise the button shows a short "Saving progress…".
function showFinishSaving(saving) {
  const button = root?.querySelector?.('[data-action="next-question"]');
  if (!button) return;
  if (saving) {
    if (button.dataset.savingOriginal != null) return;
    button.dataset.savingOriginal = button.firstChild?.nodeValue ?? ''; button.disabled = true; button.setAttribute('aria-busy', 'true');
    if (button.firstChild?.nodeType === 3) button.firstChild.nodeValue = 'Saving progress… ';
  } else if (button.dataset.savingOriginal != null) {
    if (button.firstChild?.nodeType === 3) button.firstChild.nodeValue = button.dataset.savingOriginal;
    delete button.dataset.savingOriginal; button.disabled = false; button.removeAttribute('aria-busy');
  }
}
async function finishSessionWhenSaved() {
  if (!state.session || state.finishPending) return;
  state.finishPending = true;
  state.activeLearningV2?.stop();
  const session = state.session;
  const current = state.current;
  clearClock();
  if (attempts().pending || attempts().blocked) {
    showFinishSaving(true);
    await attempts().settled();
    if (attempts().blocked && !await attempts().retry()) { state.finishPending = false; showFinishSaving(false); return; }
    if (state.session !== session || (current && state.current !== current)) { state.finishPending = false; return; }
  }
  finishSession();
  state.finishPending = false;
}
function startActiveTime() {
  ['pointerdown','keydown','input','touchstart'].forEach(type => document.addEventListener(type, () => { state.lastInteractionAt = Date.now(); }, { passive:true }));
  state.activeTimer = window.setInterval(() => { if (document.visibilityState !== 'visible' || Date.now() - state.lastInteractionAt > 120000) return; state.activeSeconds += 30; if (state.activeSeconds >= 60) { const seconds = state.activeSeconds; state.activeSeconds = 0; if (!state.preview) void trackVocabularyEvent(state.client, { event_type:'active_time', active_seconds:seconds, mode:'practice' }).catch(() => {}); } }, 30000);
}
root?.addEventListener('submit', event => { const form = event.target; if (form?.dataset?.form !== 'vocabulary-answer') return; event.preventDefault(); try { handleAnswer(form); } catch (error) { renderVocabularyError(root, error instanceof Error ? error.message : 'Unable to check that answer.'); } });
root?.addEventListener('keydown', event => {
  const item = event.target?.closest?.('[data-match-word], [data-match-definition]'); const current = state.current;
  if (!item || !current?.matchSet) return;
  const target = matchKeyTarget(current.matchSet, item.dataset.matchWord ? 'word' : 'definition', item.dataset.matchWord ?? item.dataset.matchDefinition, event.key);
  if (!target) return;
  event.preventDefault();
  root.querySelector?.(`[data-match-${target.side}="${target.id}"]`)?.focus?.();
});
root?.addEventListener('keydown', event => {
  if (event.key === 'Escape' && root.querySelector?.('[data-achievements-backdrop]')) { event.preventDefault(); closeAchievements(); return; }
  const sheet = root.querySelector?.('[data-practice-sheet]'); if (!sheet) return;
  if (event.key === 'Escape') { event.preventDefault(); closePracticeSheet(); return; }
  if (event.key !== 'Tab') return;
  const focusable = [...sheet.querySelectorAll('button:not([disabled])')]; if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1], active = document.activeElement;
  if (event.shiftKey && (active === first || !sheet.contains(active))) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (active === last || !sheet.contains(active))) { event.preventDefault(); first.focus(); }
});
root?.addEventListener('click', event => {
  if (event.target?.matches?.('[data-practice-sheet-backdrop]')) { closePracticeSheet(); return; }
  const matchItem = event.target?.closest?.('[data-match-word], [data-match-definition]');
  if (matchItem) { if (!matchDragJustEnded()) handleMatchTap(matchItem); return; }
  const choice = event.target?.closest?.('[data-choice-answer], [data-evidence-answer]');
  if (choice) { const form = choice.closest?.('[data-form="vocabulary-answer"]'); const answer = choice.dataset.choiceAnswer ?? choice.dataset.evidenceAnswer; try { handleAnswer(form, answer); } catch (error) { renderVocabularyError(root, error instanceof Error ? error.message : 'Unable to check that answer.'); } return; }
  const tile = event.target?.closest?.('[data-tile-answer]');
  if (tile) { const form = tile.closest?.('[data-form="vocabulary-answer"]'); const input = form?.querySelector?.('input[name="answer"]'); const build = form?.querySelector?.('[data-tile-build]'); if (!input || tile.disabled) return; if (build?.dataset?.missingTemplate) { const template = JSON.parse(build.dataset.missingTemplate); const filled = JSON.parse(build.dataset.filled || '[]'); if (filled.length >= template.filter(letter => letter == null).length) return; filled.push(tile.dataset.tileAnswer); build.dataset.filled = JSON.stringify(filled); let next = 0; const word = template.map(letter => letter ?? filled[next++] ?? null); input.value = word.every(letter => letter != null) ? word.join(' ') : ''; build.textContent = word.map(letter => letter ?? '_').join(' '); tile.disabled = true; tile.classList.add('is-used'); const notice = form.querySelector?.('[data-tile-validation]'); if (notice) notice.textContent = ''; return; } const parts = String(input.value ?? '').trim().split(/\s+/).filter(Boolean); parts.push(tile.dataset.tileAnswer); input.value = parts.join(' '); tile.disabled = true; tile.classList.add('is-used'); if (build) build.textContent = parts.join(' '); const notice = form.querySelector?.('[data-tile-validation]'); if (notice) notice.textContent = ''; return; }
  const target = event.target?.closest?.('[data-action]'); const action = target?.dataset?.action; if (!action) return;
  if (action === 'open-my-progress') { event.preventDefault(); void openMyProgress(); }
  else if (action === 'progress-back-home') showHome().catch(error => renderVocabularyError(root,error.message));
  else if (action === 'open-unit') openUnit(Number(target.dataset.unit)).catch(error => renderVocabularyError(root, error.message));
  else if (action === 'open-game') { if (!state.content) return; state.games?.destroy?.(); state.games = mountGames(root, { content:state.content, unitNumber:state.currentUnitNumber, game:target.dataset.game, onCue:playCue, onExit:() => { state.games = null; renderCurrentUnit(); } }); } /* PROTOTYPE games: isolated, no state or client passed */
  else if (action === 'back-units') showHome().catch(error => renderVocabularyError(root, error.message)); else if (action === 'view-all-words') showAllWords();
  else if (action === 'open-pathway') {
    if(target.dataset.pathwayOpening==='true')return;
    target.dataset.pathwayOpening='true';
    target.setAttribute('aria-busy','true');
    target.insertAdjacentHTML('beforeend','<span class="vocab-pending-track" data-pathway-loading aria-hidden="true"></span>');
    openFreshPracticeSheet(target.dataset.pathway)
      .catch(error=>renderVocabularyError(root,error.message))
      .finally(()=>{
        delete target.dataset.pathwayOpening;
        target.removeAttribute('aria-busy');
        target.querySelector('[data-pathway-loading]')?.remove?.();
      });
  }
  else if (action === 'start-recommended') { const pathwayId = target.dataset.pathway; saveLastChoice(pathwayId, null); closePracticeSheet(false); runAfterSaves(() => startPathwaySession(pathwayId)); }
  else if (action === 'start-practice-choice') { const pathwayId = target.dataset.pathway; saveLastChoice(pathwayId, target.dataset.family); closePracticeSheet(false); runAfterSaves(() => startPathwaySession(pathwayId, false, { familyId:target.dataset.family })); }
  else if (action === 'close-practice-sheet') closePracticeSheet();
  else if (action === 'copy-xp-audit-report' && state.xpAuditReportText && !state.preview) {
    event.preventDefault();
    const note=target.closest('.vocab-xp-audit')?.querySelector('[data-xp-audit-copy-status]');
    if(!navigator.clipboard?.writeText) { if(note)note.textContent='Copy unavailable. Please capture the results for your teacher.'; return; }
    void navigator.clipboard.writeText(state.xpAuditReportText)
      .then(()=>{if(note?.isConnected)note.textContent='Copied without student identity.';})
      .catch(()=>{if(note?.isConnected)note.textContent='Could not copy. Please capture the results.';});
  }
  else if (action === 'open-real-shop' && !state.preview) { if(target.disabled)return;target.disabled=true;target.textContent='Opening…';target.setAttribute('aria-busy','true');void showRealShop().finally(()=>{if(target.isConnected){target.disabled=false;target.textContent='Explore shop';target.removeAttribute('aria-busy');}}); }
  else if (action === 'real-filter' && !state.preview && realShop && !realBusy) {
    const category=target.dataset.category??target.dataset.shopCategory??'themes';
    if(['themes','frames','badges','titles','effects','avatars'].includes(category)){
      realCategory=category;realOwnership=['all','owned','available'].includes(target.dataset.ownership)?target.dataset.ownership:'all';
      const featured=target.dataset.focusReward;
      const fromEquipment=Boolean(target.closest('.vocab-shop-equipped'));
      void renderRealShop('',realBusy,true).then(()=>{if(featured)focusShopReward(featured);else if(fromEquipment&&root.querySelector('.vocab-shell--production'))scrollToShopCategory();});
    }
  }
  else if (action === 'real-leaderboard' && !state.preview && realShop && !realBusy){
    if(['class','school'].includes(target.dataset.scope))realLeaderboardView.scope=target.dataset.scope;
    if(['weekly','all'].includes(target.dataset.period))realLeaderboardView.period=target.dataset.period;
    realLeaderboard=null; // Preserve the dialog while changing tabs.
    if(realLeaderboardView.expanded && markLeaderboardTabPending(root,realLeaderboardView)) void refreshRealLeaderboard();
    else void renderRealShop().then(refreshRealLeaderboard);
  }
  else if (action === 'real-leaderboard-expand' && !state.preview && realShop && !realBusy){
    realLeaderboardView.expanded=!realLeaderboardView.expanded;
     if(realLeaderboardView.expanded){realLeaderboard=null;void renderRealShop().then(refreshRealLeaderboard);}
     else void renderRealShop().then(()=>root.querySelector('[data-action="real-leaderboard-expand"]')?.focus({preventScroll:true}));
  }
  else if (action === 'real-buy' && !state.preview){void applyRealReward('buy',target.dataset.rewardId,target);}
  else if (action === 'real-equip' && !state.preview){void applyRealReward('equip',target.dataset.rewardId,target);}
  else if (action === 'real-unequip' && !state.preview){void removeEquippedReward(target.dataset.category,true,target);}
  else if (action === 'back-real-home' && !state.preview){
    realShop=null;void showHome().catch(error=>renderVocabularyError(root,error.message));
  }
  else if (action === 'open-sandbox-shop' && !state.preview) { sandboxCategory='themes';sandboxOwnership='all'; sandboxLeaderboard=null; sandboxLeaderboardView={scope:'class',period:'weekly',expanded:false}; void showSandboxShop(); }
  else if ((action === 'sandbox-preview-effect' || action === 'real-preview-effect') && !state.preview) {
    void import('./rewards-sandbox-view.js?v=effect-preview-layout-v2-toolbar-gallery-v1-click-v1-portrait-effects-v1')
      .then(({toggleShopEffectPreview})=>toggleShopEffectPreview(target));
  }
  else if (action === 'sandbox-filter' && !state.preview && sandboxShop?.sandboxEnabled && !sandboxBusy) {
    const category=target.dataset.category??target.dataset.shopCategory??'themes';
    if(!['themes','frames','badges','titles','effects','avatars'].includes(category))return;
    sandboxCategory=category;sandboxOwnership=['all','owned','available'].includes(target.dataset.ownership)?target.dataset.ownership:'all';
    const featured=target.dataset.focusReward;
    const fromEquipment=Boolean(target.closest('.vocab-shop-equipped'));
    void renderCurrentSandboxShop('',sandboxBusy,true).then(()=>{if(featured)focusShopReward(featured);else if(fromEquipment&&root.querySelector('.vocab-shell--sandbox'))scrollToShopCategory();});
  }
  else if (action === 'sandbox-leaderboard' && !state.preview && sandboxShop?.sandboxEnabled) {
    if(target.dataset.scope==='class'||target.dataset.scope==='school')sandboxLeaderboardView.scope=target.dataset.scope;
    if(target.dataset.period==='weekly'||target.dataset.period==='all')sandboxLeaderboardView.period=target.dataset.period;
    sandboxLeaderboard=null; // Preserve the dialog while changing tabs.
    if(sandboxLeaderboardView.expanded && markLeaderboardTabPending(root,sandboxLeaderboardView)) void refreshSandboxLeaderboard();
    else void renderCurrentSandboxShop().then(refreshSandboxLeaderboard);
  }
  else if (action === 'sandbox-leaderboard-expand' && !state.preview && sandboxShop?.sandboxEnabled) {
    sandboxLeaderboardView.expanded=!sandboxLeaderboardView.expanded;
     if(sandboxLeaderboardView.expanded){sandboxLeaderboard=null;void renderCurrentSandboxShop().then(refreshSandboxLeaderboard);}
     else void renderCurrentSandboxShop().then(()=>root.querySelector('[data-action="sandbox-leaderboard-expand"]')?.focus({preventScroll:true}));
  }
  else if (action === 'sandbox-buy' && !state.preview) { void applySandboxReward('buy',target.dataset.rewardId,target); }
  else if (action === 'sandbox-equip' && !state.preview) { void applySandboxReward('equip',target.dataset.rewardId,target); }
  else if (action === 'sandbox-unequip' && !state.preview) { void removeEquippedReward(target.dataset.category,false,target); }
  else if (action === 'back-sandbox-home' && !state.preview) { sandboxShop=null; void showHome().catch(error=>renderVocabularyError(root,error.message)); }
  else if (action === 'open-rewards-preview' && state.preview) { void showRewardsPreview().catch(error => renderVocabularyError(root,error.message)); }
  else if (action === 'filter-rewards' && state.preview) { void showRewardsPreview(target.dataset.category ?? 'all').catch(error => renderVocabularyError(root,error.message)); }
  else if (action === 'back-rewards-home' && state.preview) { void showHome().catch(error => renderVocabularyError(root,error.message)); }
  else if (action === 'open-achievements') openAchievements();
  else if (action === 'toggle-sound') toggleSound(target);
  else if (action === 'close-achievements') closeAchievements();
  else if (action === 'choose-practice') { const pathwayId = target.dataset.pathway; returnToCurrentUnit().then(() => openFreshPracticeSheet(pathwayId)).catch(error => renderVocabularyError(root, error.message)); }
  else if (action === 'start-mixed-review') runAfterSaves(() => startMixedReview(false, timerMinutes(target)));
  else if (action === 'continue-practice') runAfterSaves(() => continuePractice());
  else if (action === 'clear-tile-answer') {
    const form = target.closest?.('[data-form="vocabulary-answer"]'); const input = form?.querySelector?.('input[name="answer"]'); const build = form?.querySelector?.('[data-tile-build]');
    const fixed = String(target.dataset.fixedAnswer ?? '').trim(); if (!form || !input) return;
    for (const tile of form.querySelectorAll?.('.vocab-tile') ?? []) { tile.disabled = false; tile.classList.remove('is-used'); }
    input.value = fixed;
    if (build?.dataset?.missingTemplate) { build.dataset.filled = '[]'; build.textContent = JSON.parse(build.dataset.missingTemplate).map(letter => letter ?? '_').join(' '); }
    else if (build) build.textContent = fixed ? '' : 'Choose tiles to build your answer';
  }
  else if (action === 'retry-save') { attempts().retry().then(saved => { if (saved) clearSyncWarning(); }); }
  else if (action === 'next-question') advanceToNextQuestion().catch(error => renderVocabularyError(root, error.message)); else if (action === 'leave-session' || action === 'back-unit') returnToCurrentUnit().catch(error => renderVocabularyError(root, error.message));
});
async function initialise() {
  if (!root) return;
  try {
    state.client = await getSupabaseClient(); const { data:userData, error:userError } = await state.client.auth.getUser(); if (userError || !userData?.user) { window.location.replace('./'); return; } state.userKey = userData.user.id;
    const { data:profile, error:profileError } = await state.client.from('profiles').select('id, role, display_name, active').eq('id', userData.user.id).single(); const previewRequested = new URLSearchParams(window.location.search).get('preview') === '1'; const staff = profile?.role === 'teacher' || profile?.role === 'admin';
    if (profileError || !profile?.active || (profile.role !== 'student' && !(staff && previewRequested))) { window.location.replace('./'); return; }
    window.addEventListener('beforeunload', event => { if (attempts().pending) { event.preventDefault(); event.returnValue = ''; } });
    showStudentLoading('Loading your vocabulary progress…');
    state.profile = profile; state.preview = staff && previewRequested; if (!state.preview) installStudentIdentityObserver(); if (!state.preview) void trackVocabularyEvent(state.client, { event_type:'app_open', mode:'practice' }).catch(() => {}); if (!state.preview) startActiveTime();
    // Disabled until isolated database and browser verification plus release approval.
    if (VOCABULARY_ACTIVE_TIME_V2_ENABLED && !state.preview) {
      void startGatedVocabularyTiming({enabled:true,root,state,doc:document,win:window})
        .then(timing => { state.activeLearningV2 = timing; })
        .catch(() => console.warn('Active learning timing unavailable.'));
    }
    if (!state.preview && (attempts().pending || attempts().blocked)) {
      showStudentLoading('Recovering your pending answers…');
      await attempts().retry();
    }
    if(!state.preview && !attempts().blocked) await recoverSettlements();
    await showHome();
    if (attempts().blocked) renderSyncWarning();
    window.addEventListener('online', () => { void (async()=>{ if (attempts().blocked || attempts().pending) await attempts().retry(); if(!attempts().blocked) { await recoverSettlements(); renderSettlementWarning(); } })(); });
    if (!state.preview || (profile.role==='admin' && new URLSearchParams(window.location.search).get('sandbox')==='1')) {
      const params = new URLSearchParams(window.location.search);
      const requestedUnit = Number(params.get('unit'));
      const requestedPathway = params.get('pathway');
       const requestedHomework = params.get('homework');
      if (Number.isInteger(requestedUnit) && requestedUnit >= 1 && requestedUnit <= 20 &&
          VOCABULARY_PATHWAYS.some(pathway => pathway.id === requestedPathway)) {
        await openUnit(requestedUnit);
        if (state.currentUnitNumber === requestedUnit && pathwayStep(requestedPathway).available) {
          if (requestedHomework && /^[0-9a-f-]{36}$/i.test(requestedHomework)) {
             state.homeworkAssignmentId = requestedHomework;
             runAfterSaves(() => startHomeworkActivity());
           } else runAfterSaves(() => startPathwaySession(requestedPathway));
        }
        return;
      }
      if(state.preview)return;
      const pathway = readAdaptiveJourneyRoute(globalThis.localStorage,state.userKey);
      if (pathway) {
        await openUnit(4);
        const step = pathwayStep(pathway);
        if (step.available && !step.firstPassComplete && step.stage === 'recognise' && step.phase === 'stage') {
          runAfterSaves(() => startPathwaySession(pathway));
        }
      }
    }
  } catch (error) { renderVocabularyError(root, error instanceof Error ? error.message : 'Vocabulary practice is unavailable right now.'); }
}
void initialise();