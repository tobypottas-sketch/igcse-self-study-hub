import test from 'node:test';
import assert from 'node:assert/strict';
import {transitionAssessment,assertSubmissionAllowed,assessmentAttendance} from '../supabase/functions/_shared/supervised-assessment-policy.js';
const now='2026-12-14T00:00:00.000Z';
const ready=transitionAssessment({state:'draft',durationSeconds:300},'ready',now);
const live=transitionAssessment(ready,'live',now);
test('ordered lifecycle and server deadline',()=>{
 assert.equal(live.deadlineAt,'2026-12-14T00:05:00.000Z');
 assert.equal(transitionAssessment(transitionAssessment(live,'closed',now),'released',now).state,'released');
 assert.throws(()=>transitionAssessment(ready,'released',now));
 assert.throws(()=>transitionAssessment({...ready,durationSeconds:0},'live',now));
});
test('only eligible first submission within window',()=>{
 const input={session:live,actorId:'s1',eligibleStudentIds:['s1'],now};
 assert.doesNotThrow(()=>assertSubmissionAllowed(input));
 for(const patch of [{actorId:'s2'},{existingSubmission:{}},{session:ready},{now:live.deadlineAt},{now:'2026-12-13T23:59:59.999Z'}]) assert.throws(()=>assertSubmissionAllowed({...input,...patch}));
});
test('missing and incomplete are not zero scores',()=>{
 assert.equal(assessmentAttendance({submitted:false,started:false}),'not_started');
 assert.equal(assessmentAttendance({submitted:false,started:true}),'incomplete');
 assert.equal(assessmentAttendance({submitted:true,started:true}),'submitted');
});
