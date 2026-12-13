// Candidate RPC adapter. Requires the reviewed database RPC contract; not deployed.
// Only instantiate with a server-owned Supabase client.
export function createRetentionStore(client,{sandbox=false}={}){
 async function rpc(name,args){
  const {data,error}=await client.rpc(sandbox?name.replace(/^retention_/,'retention_sandbox_'):name,args);
  if(error)throw new Error('REVIEW_STORAGE_ERROR');
  return data;
 }
 function assignment(row){
  if(!row)return null;
  return {reviewId:row.review_id,studentId:row.student_id,occurrenceId:row.occurrence_id,
    contentId:row.content_id,contentVersion:row.content_version,scheduledAt:row.scheduled_at,promptSnapshot:row.prompt_snapshot,answerSnapshot:row.answer_snapshot};
 }
 return {
  async isPilotStudent(actor){return (await rpc('retention_pilot_eligible',{p_student:actor}))===true;},
  async rateAllow(actor){return (await rpc('retention_rate_allow',{p_student:actor}))===true;},
  async prepare(actor){if(!sandbox)await rpc('retention_seed_live',{p_student:actor});},
  async dueCandidates(actor){
   const rows=await rpc('retention_due_candidates',{p_student:actor});
   if(!Array.isArray(rows))throw new Error('REVIEW_STORAGE_ERROR');
   return rows.map(r=>({active:r.active===true,occurrenceId:r.occurrence_id,policyVersion:r.policy_version,dueAt:r.due_at}));
  },
  async loadCatalogue(actor,occurrenceId){
   return await rpc('retention_catalogue',{p_student:actor,p_occurrence:occurrenceId});
  },
  async issue(actor,row,material){
   return assignment(await rpc('retention_issue',{p_student:actor,p_occurrence:row.occurrenceId,p_due:row.dueAt,
    p_content_id:material.contentId,p_content_version:material.contentVersion,p_prompt:material.prompt,p_answer:material.answer}));
  },
  async loadAssignment(actor,reviewId){
   return assignment(await rpc('retention_assignment',{p_student:actor,p_review:reviewId}));
  },
  async settle(actor,a,attemptId,evidence){
   if(evidence.firstAttempt!==true||evidence.supportLevel!=='none'||evidence.retryUsed!==false||evidence.recovery!==false)
    throw new Error('REVIEW_FIRST_RESPONSE_REQUIRED');
   const row=await rpc('retention_settle',{p_student:actor,p_review:a.reviewId,p_attempt:attemptId,
    p_fingerprint:evidence.responseFingerprint,p_content_id:evidence.contentId,p_content_version:evidence.contentVersion,
    p_correct:evidence.correct,p_independent:true,p_productive:evidence.productive});
   if(!row||typeof row.correct!=='boolean'||!['independent_success','reinforcement','review_failure'].includes(row.outcome))
    throw new Error('REVIEW_STORAGE_ERROR');
   return {correct:row.correct,outcome:row.outcome};
  }
 };
}
