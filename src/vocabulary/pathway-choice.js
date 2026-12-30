// Practice-type choice inside a pathway. Pure logic (no DOM): which words can practise a chosen activity family right now, and what
// the picker should show. Progression is never bypassed: a word can practise a family only at a stage it has already unlocked (its
// current stage or an earlier, cleared one), and every attempt is still recorded against that real stage by the existing machinery.
import { PATHWAY_STAGES } from './pathway-model.js';
import { buildWordPathwayStates } from './pathway-view-model.js';
import { planPathwayQuestion } from './pathway-planner.js?v=meaning-recovery-v1';
import { activityFamilies } from './activity-families.js';
import { coverageServes } from './pathway-coverage-store.js';
import { missionTargetIds } from './set-progress.js';

export const FULL_MISSION = 10;
export const MIN_SHORT_MISSION = 4;
const STAGE_IDS = PATHWAY_STAGES.map(stage => stage.id);
const idx = stageId => STAGE_IDS.indexOf(stageId);

// The family's stage for this word: the highest stage of the family the word has unlocked, or null when none is unlocked yet.
export function familyStageForWord(family, wordState) {
  if (wordState?.locked === true) return null;                       // a word in a Set the student has not reached is not unlocked
  const wordIndex = wordState?.mastered ? STAGE_IDS.length - 1 : idx(wordState?.currentStage ?? 'recognise');
  let chosen = null;
  for (const stageId of family.stageIds) if (idx(stageId) <= wordIndex) chosen = stageId;
  return chosen;
}

function coverageAllows(content, pathwayId, target) {
  const unit = target?.unitNumber ?? target?.unit_number ?? content?.occurrences?.[0]?.unitNumber ?? content?.occurrences?.[0]?.unit_number ?? null;
  return coverageServes(unit, pathwayId, target?.occurrenceId ?? target?.occurrence_id);
}

// Words that can practise `family` now, each with the stage its attempts will be recorded against.
// `wordStateFor(target)` (optional) supplies the word's visible state from server-held Set progression; without it the legacy per-word state is used.
export function familyTargets({ pathwayId, family, content, unitMastery = {}, globalMastery = {}, seed = '', wordStateFor = null } = {}) {
  const found = [];
  for (const target of content?.occurrences ?? []) {
    if (!coverageAllows(content, pathwayId, target)) continue;
    const word = wordStateFor ? wordStateFor(target) : buildWordPathwayStates({ occurrence: target, unitMastery, globalMastery })?.[pathwayId];
    const stageId = familyStageForWord(family, word);
    if (!stageId) continue;
    try {
      planPathwayQuestion({
        pathwayId, stageId, content, target, mastery: globalMastery[target?.vocabularyId] ?? {},
        allowedTypes: family.types, seed: `${seed}:${target?.occurrenceId ?? ''}`
      });
      found.push({ target, stageId });
    } catch { /* this word cannot build the chosen activity: it is skipped, never swapped for another format */ }
  }
  return found;
}

// Picker rows for a pathway: every family, with how many words can play it and a plain-language status.
export function pathwayPracticeOptions({ pathwayId, content, unitMastery, globalMastery, seed = '', wordStateFor = null } = {}) {
  return activityFamilies(pathwayId).map(family => {
    const targets = familyTargets({ pathwayId, family, content, unitMastery, globalMastery, seed, wordStateFor });
    const count = targets.length;
    const status = count >= FULL_MISSION ? 'ready' : count >= MIN_SHORT_MISSION ? 'short' : 'locked';
    const firstStage = family.stageIds[0];
    const locked = status === 'locked';
    const anyUnlocked = (content?.occurrences ?? []).some(target => familyStageForWord(family, wordStateFor ? wordStateFor(target) : buildWordPathwayStates({ occurrence: target, unitMastery, globalMastery })?.[pathwayId]));
    const before = idx(firstStage) > 0 ? stageLabel(STAGE_IDS[idx(firstStage) - 1]) : null;
    const hint = !locked ? (status === 'short' ? `Short set: ${count} words` : null)
      : anyUnlocked ? 'Not enough words for this yet' : `Unlocks after you clear ${before ?? 'earlier stages'}`;
    return { family, count, status, hint, targets };
  });
}
// A student-chosen activity is the Set's CURRENT step (launch contract, startPathwaySession): only a family used at the Set's current stage can start.
// The picker therefore offers exactly those. A family from a stage the Set has already cleared stays visible but is not selectable (it used to look
// ready and then be refused with "not part of this stage"), and when every Set is in Maintain nothing here can start (Mixed Practice takes over).
export function familyServesStage(family, stageId) { return Boolean(stageId) && family.stageIds.includes(stageId); }
export function restrictOptionsToStep(options, step) {
  const stageId = step?.stage ?? null; const maintain = step?.firstPassComplete === true;
  return options.map(option => {
    // The launch also needs EVERY word of the mission to build this activity (a partial family is refused, never swapped), so a family that
    // cannot cover them all is not selectable either - "Short set" counts below ten only ever applied to the legacy, Set-less picker.
    if (!maintain && familyServesStage(option.family, stageId)) {
      const needed = step?.available ? missionTargetIds({ step }) : [];
      const buildable = new Set((option.targets ?? []).filter(row => row.stageId === stageId).map(row => row.target?.occurrenceId));
      if (needed.length === 0 || needed.every(id => buildable.has(id))) return option;
      return { ...option, status:'locked', hint:'Not available for every word in this Set yet' };
    }
    const cleared = !maintain && stageId && idx(option.family.stageIds[option.family.stageIds.length - 1]) < idx(stageId);
    const hint = maintain ? 'Every Set is in Maintain — try Mixed Practice' : cleared ? 'Cleared in this Set — Recommended keeps going' : option.hint;
    return { ...option, status:'locked', hint };
  });
}
function stageLabel(stageId) { return PATHWAY_STAGES.find(stage => stage.id === stageId)?.label ?? 'earlier stages'; }

// Last choice per pathway: browser storage only (a convenience, never required, never sent anywhere).
const KEY = pathwayId => `vocab.practiceChoice.${pathwayId}`;
export function loadLastChoice(pathwayId, storage = globalThis.localStorage) {
  try { return storage?.getItem(KEY(pathwayId)) || null; } catch { return null; }
}
export function saveLastChoice(pathwayId, familyId, storage = globalThis.localStorage) {
  try { if (familyId) storage?.setItem(KEY(pathwayId), familyId); else storage?.removeItem(KEY(pathwayId)); } catch { /* storage may be unavailable */ }
}
