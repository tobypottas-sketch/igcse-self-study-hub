// Pure settlement contract. Durable storage must lock the student/target and
// enforce unique review and attempt IDs in the same transaction.
import {settleRetention, RETENTION_POLICY_VERSION} from './vocabulary-retention-policy.js';
const nonempty = v => typeof v==='string' && v.trim().length>0;
const stamp = v => typeof v==='string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : NaN;
export function buildReviewAssignment({reviewId, studentId, state, contentId, contentVersion, issuedAt}) {
  if (![reviewId,studentId,contentId].every(nonempty) ||
      !Number.isInteger(contentVersion) || contentVersion<1 ||
      !state || state.policyVersion!==RETENTION_POLICY_VERSION ||
      !nonempty(state.occurrenceId) || !Number.isFinite(stamp(state.dueAt)) ||
      !Number.isFinite(stamp(issuedAt)) || stamp(issuedAt)<stamp(state.dueAt))
    throw new TypeError('Invalid review assignment');
  return Object.freeze({reviewId,studentId,occurrenceId:state.occurrenceId,
    scheduledAt:state.dueAt,contentId,contentVersion,issuedAt,
    policyVersion:RETENTION_POLICY_VERSION});
}
// Inputs are trusted server-reconstructed records, NEVER raw browser payloads.
// The transaction must check current enrolment, content availability and ownership
// before calling this function. Receipt must be loaded by reviewId.
export function settleAssignedReview({assignment,state,evidence,actorId,attemptId,receipt=null,now}) {
  if (!assignment || actorId!==assignment.studentId || !nonempty(attemptId) ||
      !nonempty(assignment.reviewId) || !evidence ||
      !nonempty(evidence.responseFingerprint) ||
      evidence.occurrenceId!==assignment.occurrenceId ||
      evidence.contentId!==assignment.contentId ||
      evidence.contentVersion!==assignment.contentVersion ||
      assignment.policyVersion!==RETENTION_POLICY_VERSION)
    throw new Error('REVIEW_BINDING_INVALID');
  if (receipt) {
    if (receipt.reviewId!==assignment.reviewId || receipt.studentId!==actorId ||
        receipt.attemptId!==attemptId || receipt.responseFingerprint!==evidence.responseFingerprint)
      throw new Error('REVIEW_ALREADY_SETTLED');
    return {duplicate:true,receipt};
  }
  if (!state || state.occurrenceId!==assignment.occurrenceId ||
      state.dueAt!==assignment.scheduledAt || state.policyVersion!==assignment.policyVersion)
    throw new Error('REVIEW_STALE');
  if (!Number.isFinite(stamp(now)) || stamp(now)<stamp(assignment.issuedAt))
    throw new Error('REVIEW_TIME_INVALID');
  const result=settleRetention(state,{...evidence,scheduledReview:true},now);
  if (!result.evidence) throw new Error('REVIEW_FIRST_RESPONSE_REQUIRED');
  return {duplicate:false,state:result.state,receipt:{
    ...result.evidence,reviewId:assignment.reviewId,studentId:actorId,
    occurrenceId:assignment.occurrenceId,attemptId,contentId:assignment.contentId,
    contentVersion:assignment.contentVersion,responseFingerprint:evidence.responseFingerprint,
    outcome:result.outcome}};
}
