// Pure policy candidate; persistence must enforce these checks atomically.
const transitions = Object.freeze({draft:'ready',ready:'live',live:'closed',closed:'released'});
const timestamp = value => {
  if (typeof value !== 'string' || !value.endsWith('Z')) throw new Error('INVALID_TIME');
  const ms=Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error('INVALID_TIME');
  return ms;
};
export function transitionAssessment(session, next, now) {
  timestamp(now);
  if (!session || !Object.hasOwn(transitions,session.state) || transitions[session.state] !== next) throw new Error('INVALID_TRANSITION');
  if (next === 'live') {
    if (!Number.isInteger(session.durationSeconds) || session.durationSeconds < 60 || session.durationSeconds > 3600) throw new Error('INVALID_DURATION');
    return {...session,state:next,openedAt:now,deadlineAt:new Date(timestamp(now)+session.durationSeconds*1000).toISOString()};
  }
  if (next === 'closed') return {...session,state:next,closedAt:now};
  if (next === 'released') return {...session,state:next,releasedAt:now};
  return {...session,state:next};
}
// actor and membership must be derived from authenticated server data.
// Existing submissions are replayed by the persistence layer, never replaced.
export function assertSubmissionAllowed({session,actorId,eligibleStudentIds,existingSubmission,now}) {
  if (!actorId || !Array.isArray(eligibleStudentIds) || !eligibleStudentIds.includes(actorId)) throw new Error('NOT_ELIGIBLE');
  if (existingSubmission) throw new Error('ALREADY_SUBMITTED');
  if (session?.state !== 'live') throw new Error('NOT_LIVE');
  const current=timestamp(now), start=timestamp(session.openedAt), end=timestamp(session.deadlineAt);
  if (end <= start || current < start || current >= end) throw new Error('OUTSIDE_WINDOW');
}
export function assessmentAttendance({submitted,started}) {
  return submitted ? 'submitted' : started ? 'incomplete' : 'not_started';
}
