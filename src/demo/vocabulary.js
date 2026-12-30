import { units } from './units.js';
import { applyMissionResult, newSetState, nextMissionKind } from '../vocabulary/stage-progression.js';
import { PATHWAY_STAGES } from '../vocabulary/pathway-model.js';
import { planPathwayQuestion } from '../vocabulary/pathway-planner.js?v=meaning-recovery-v1';
import { markCuratedAnswer } from '../../supabase/functions/_shared/vocabulary-engine.js';

const cache = new Map();
export function loadUnit(number) {
  const unit = units.find(row => row.unitNumber === number);
  if (!unit) throw new Error('This unit is unavailable in the demo.');
  if (!cache.has(number)) {
    const file = String(number).padStart(2, '0');
    cache.set(number, import(`../../content/vocabulary/releases/unit-${file}.js`).then(({ default: release }) => ({
      ...release,
      itemsById: Object.fromEntries(release.items.map(item => [item.vocabularyId, item])),
      contextsByOccurrence: release.contexts.reduce((groups, context) => {
        (groups[context.occurrenceId] ??= []).push(context);
        return groups;
      }, Object.create(null))
    })).catch(error => { cache.delete(number); throw error; }));
  }
  return cache.get(number);
}

export function missionKey(unit, pathway, set, stage, phase = 'stage') {
  return [unit, pathway, set, stage, ...(phase === 'stage' ? [] : [phase])].join(':');
}

export function setStage(state, unit, pathway, set) {
  let progress = newSetState();
  for (let i = 0; i < PATHWAY_STAGES.length * 4 && !progress.maintain; i += 1) {
    const missionId = missionKey(unit, pathway, set, progress.stage, progress.phase);
    const score = state.missions[missionId];
    if (score === undefined) break;
    progress = applyMissionResult(progress, { missionId, stage: progress.stage, kind: nextMissionKind(progress), score, size: 10 });
  }
  const next = PATHWAY_STAGES.findIndex(({ id }) => id === progress.stage);
  return { currentStage: progress.stage, phase: progress.phase, mastered: progress.maintain,
    completedStages: PATHWAY_STAGES.slice(0, progress.maintain ? PATHWAY_STAGES.length : next).map(({ id }) => id) };
}

export function questionsFor(content, pathway, ids, stage, nonce, recovery = false, allowedTypes = null) {
  return ids.map((id, slot) => {
    const target = content.occurrences.find(row => row.occurrenceId === id);
    const built = planPathwayQuestion({ content, pathwayId: pathway, stageId: stage, target, slot, allowedTypes, supportState: { struggling: recovery }, seed: nonce, optionNonce: nonce + ':' + slot });
    return { ...built, target };
  });
}

export function mark({ item, target, question }, rawAnswer) {
  const sense = item.senses.find(row => row.senseId === target.senseId);
  return markCuratedAnswer({ item, sense, questionType: question.type, rawAnswer,
    context: { ...question.markingReference, contextId: question.contentId } }).correct;
}
