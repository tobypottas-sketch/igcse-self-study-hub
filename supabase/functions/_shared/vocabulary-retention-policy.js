// Pure candidate policy. Server must reconstruct evidence and settle atomically.
// Not connected to live mastery, rewards or student routes.
export const RETENTION_POLICY_VERSION = 1;
export const REVIEW_INTERVAL_DAYS = Object.freeze([1, 2, 4, 7, 14, 28]);
const DAY = 86400000;
function time(value) {
  const n = typeof value === 'string' && value.trim() ? Date.parse(value) : value instanceof Date ? value.getTime() : NaN;
  if (!Number.isFinite(n)) throw new TypeError('Valid timestamp required');
  return n;
}
const iso = n => new Date(n).toISOString();
function independent(e) {
  return e.firstAttempt === true && e.supportLevel === 'none' &&
    e.retryUsed === false && e.recovery === false;
}
export function initialRetention(evidence, now) {
  const at = time(now);
  if (!evidence || evidence.correct !== true || !independent(evidence) ||
      evidence.active !== true || typeof evidence.occurrenceId !== 'string' ||
      !evidence.occurrenceId.trim()) return null;
  return {policyVersion: RETENTION_POLICY_VERSION, occurrenceId:evidence.occurrenceId,
    stage:0, dueAt:iso(at+DAY), lastExposureAt:iso(at), lastReviewAt:null};
}
export function settleRetention(state, evidence, now) {
  const at = time(now);
  if (!state || state.policyVersion !== RETENTION_POLICY_VERSION ||
      !Number.isInteger(state.stage) || state.stage<0 || state.stage>=REVIEW_INTERVAL_DAYS.length)
    throw new TypeError('Invalid retention state');
  const due = time(state.dueAt), exposure = time(state.lastExposureAt);
  if (at < exposure) throw new RangeError('Out-of-order evidence');
  if (!evidence || evidence.active !== true || evidence.occurrenceId !== state.occurrenceId ||
      typeof evidence.correct !== 'boolean') throw new TypeError('Invalid evidence');
  const next = {...state,lastExposureAt:iso(at)};
  if (evidence.scheduledReview !== true || at < due || evidence.firstAttempt !== true ||
      evidence.retryUsed !== false || evidence.recovery !== false)
    return {state:next, outcome:'exposure_only'};
  const strong = evidence.correct && independent(evidence) && evidence.productive === true;
  const stage = strong ? Math.min(state.stage+1,REVIEW_INTERVAL_DAYS.length-1)
    : evidence.correct ? state.stage : 0;
  const days = strong ? REVIEW_INTERVAL_DAYS[stage] : 1;
  return {state:{...next,stage,dueAt:iso(at+days*DAY),lastReviewAt:iso(at)},
    outcome:strong?'independent_success':evidence.correct?'reinforcement':'review_failure',
    evidence:{scheduledAt:state.dueAt,reviewedAt:iso(at),priorExposureAt:state.lastExposureAt,
      gapMs:at-exposure,independent:independent(evidence),productive:evidence.productive===true,
      correct:evidence.correct,policyVersion:RETENTION_POLICY_VERSION}};
}
export function selectDueReviews(records, now, limit=10) {
  const at=time(now);
  if (!Number.isInteger(limit) || limit<1 || limit>10) throw new RangeError('Review limit must be 1–10');
  const seen=new Set();
  return records.filter(r=>r.active===true && r.policyVersion===RETENTION_POLICY_VERSION &&
    typeof r.occurrenceId==='string' && r.occurrenceId.trim() &&
    Number.isFinite(Date.parse(r.dueAt)) && Date.parse(r.dueAt)<=at)
    .sort((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt)||a.occurrenceId.localeCompare(b.occurrenceId))
    .filter(r=>{if(seen.has(r.occurrenceId))return false;seen.add(r.occurrenceId);return true;}).slice(0,limit);
}
