// Candidate transport-independent service. No production route is registered.
// All repository methods must be implemented by a trusted server, not browser code.
import {buildRetentionRecall,markRetentionRecall} from './vocabulary-retention-marking.js';
import {selectDueReviews} from './vocabulary-retention-policy.js';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const response=(status,body)=>({status,body});
export function createDailyReviewService({enabled=false,authenticate,store,clock=()=>new Date()}={}){
 return async function handle({authorization,body}={}){
  if(enabled!==true)return response(404,{error:'REVIEW_DISABLED'});
  const actor=await authenticate(authorization);
  if(!uuid(actor))return response(401,{error:'AUTH_REQUIRED'});
  if(!await store.isPilotStudent(actor))return response(403,{error:'REVIEW_NOT_ELIGIBLE'});
  if(!await store.rateAllow(actor))return response(429,{error:'REVIEW_RATE_LIMITED'});
  if(!body||typeof body!=='object'||Array.isArray(body))return response(400,{error:'INVALID_REQUEST'});
  const keys=Object.keys(body).sort().join(',');
  if(body.action==='queue'&&keys==='action'){
   await store.prepare(actor);
   const now=clock();
   const rows=selectDueReviews(await store.dueCandidates(actor,now),now);
   const questions=[];
   for(const row of rows){
    const catalogue=await store.loadCatalogue(actor,row.occurrenceId);
    const material=await buildRetentionRecall(catalogue??{});
    if(!material)continue;
    // Must atomically verify due state, current catalogue, and reuse existing assignment.
    const assigned=await store.issue(actor,row,{...material.privateMaterial,prompt:material.publicPrompt.prompt},now);
    if(assigned&&uuid(assigned.reviewId)&&assigned.studentId===actor&&assigned.occurrenceId===row.occurrenceId&&assigned.contentId===material.privateMaterial.contentId&&assigned.contentVersion===material.privateMaterial.contentVersion&&assigned.promptSnapshot===material.publicPrompt.prompt&&assigned.answerSnapshot===material.privateMaterial.answer)
     questions.push({reviewId:assigned.reviewId,...material.publicPrompt});
   }
   return response(200,{questions});
  }
  if(body.action==='respond'&&keys==='action,answer,attemptId,reviewId'&&uuid(body.reviewId)&&uuid(body.attemptId)&&typeof body.answer==='string'&&body.answer.trim()&&body.answer.length<=500){
   const assignment=await store.loadAssignment(actor,body.reviewId);
   if(!assignment||assignment.studentId!==actor||assignment.reviewId!==body.reviewId)return response(404,{error:'REVIEW_NOT_FOUND'});
   if(typeof assignment.answerSnapshot!=='string'||!assignment.answerSnapshot.trim())return response(409,{error:'REVIEW_CONTENT_CHANGED'});
   const material={occurrenceId:assignment.occurrenceId,contentId:assignment.contentId,contentVersion:assignment.contentVersion,answer:assignment.answerSnapshot};
   // No pre-answer hint/reveal route exists. The store must enforce first response
   // and exact replay atomically, recheck eligibility, and reject conflicting attempts.
   const evidence=await markRetentionRecall({assignment,material,rawAnswer:body.answer,
    attemptContext:{firstAttempt:true,supportLevel:'none',retryUsed:false,recovery:false}});
   const receipt=await store.settle(actor,assignment,body.attemptId,evidence);
   return response(200,{correct:receipt.correct,outcome:receipt.outcome,reviewId:assignment.reviewId,correctWord:material.answer});
  }
  return response(400,{error:'INVALID_REQUEST'});
 };
}
