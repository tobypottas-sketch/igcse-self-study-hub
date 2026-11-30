// V3.2 challenge evidence evaluator. Pure: pass ONLY server-reconstructed rows.
// Does not write progression; a transaction must enforce identity, locks and settlement.
export const ADAPTIVE_ROUTE_VERSION = 1;
export const ADAPTIVE_PILOT_UNIT = 4;
export const ADAPTIVE_PILOT_PATHWAYS = Object.freeze(['meaning','context']);
export const ADAPTIVE_STAGE_TYPES = Object.freeze({
  meaning: Object.freeze({recall:'type_word_from_definition',mastery:'gloss_in_context_type'}),
  context: Object.freeze({recall:'type_missing_word',mastery:'type_in_passage'})
});
const safeId = value => typeof value === 'string' && value.length > 0;
export function isAdaptivePilot(unit, pathway) {
  return Number(unit) === ADAPTIVE_PILOT_UNIT && ADAPTIVE_PILOT_PATHWAYS.includes(pathway);
}
export function evaluateAdaptiveChallenge(input = {}) {
  const {unit, pathway, stage, members, assignments, attempts, priorRecallVerified = false} = input;
  if (!isAdaptivePilot(unit, pathway) || !['recall','mastery'].includes(stage)) return 'standard';
  if (stage === 'mastery' && priorRecallVerified !== true) return 'invalid';
  if (input.routeVersion !== undefined && input.routeVersion !== ADAPTIVE_ROUTE_VERSION) return 'invalid';
  if (!Array.isArray(members) || members.length !== 10 || members.some(x => !safeId(x)) ||
      new Set(members).size !== 10) return 'invalid';
  if (!Array.isArray(assignments) || assignments.length !== 10) return 'invalid';
  const assignedTargets = new Set(), assignedKeys = new Set();
  for (const q of assignments) {
    if (!q || !safeId(q.questionId) || !safeId(q.targetId) ||
        q.family !== ADAPTIVE_STAGE_TYPES[pathway][stage] ||
        !members.includes(q.targetId) || assignedTargets.has(q.targetId) ||
        assignedKeys.has(q.questionId)) return 'invalid';
    assignedTargets.add(q.targetId);
    assignedKeys.add(q.questionId);
  }
  if (assignedTargets.size !== 10) return 'invalid';
  if (!Array.isArray(attempts)) return 'invalid';
  const firstByQuestion = new Map();
  for (const a of attempts) {
    if (!a || !safeId(a.questionId) || !assignedKeys.has(a.questionId) ||
        !safeId(a.targetId) || !assignedTargets.has(a.targetId)) return 'invalid';
    const q = assignments.find(q => q.questionId === a.questionId);
    if (q.targetId !== a.targetId || q.family !== a.family) return 'invalid';
    // Attempts must be ordered by trusted server sequence. Duplicate first response means
    // retry; no application-supplied 'firstAttempt' bit can restore eligibility.
    if (!Number.isSafeInteger(a.sequence) || a.sequence < 1 || firstByQuestion.has(a.sequence))
      return 'invalid';
    firstByQuestion.set(a.sequence,a);
  }
  const ordered = [...firstByQuestion.values()].sort((a,b) => a.sequence-b.sequence);
  const seen = new Set();
  for (const a of ordered) {
    if (seen.has(a.questionId)) return 'supported';
    seen.add(a.questionId);
    if (a.correct !== true || a.typed !== true || a.assisted !== false ||
        a.retry !== false || a.revealed !== false || a.hinted !== false ||
        a.servedStage !== stage) return 'supported';
  }
  if (seen.size !== 10) return 'incomplete';
  return stage === 'recall' ? 'challenge-mastery' : 'verified-completion';
}
