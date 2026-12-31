import { issueWritingReceipt } from './writing-receipt.js';
import { studentCoach } from './clear-errors.js';
import { AssessmentError, ValidationFailure, response, configuration, verifyAccount, zeroCounts, runPipeline, runFormativePipeline, FORMATIVE, formativeSchema } from './staff-assessment.js';
// Student writing feedback: a separate, authenticated route that reuses the teacher pipeline but never returns marks.
// Nothing is stored, logged or sent to analytics. The only state is a per-student counter (no text) in Supabase.
const BODY_BYTES = 12000;
// The Worker, not the browser, decides the Cambridge 0511 task type for each app. Add an app here to reuse the route.
export const STUDENT_APPS = Object.freeze({ email:{ taskType:'email' }, review:{ taskType:'review' }, essay:{ taskType:'essay' } });
const QUOTA_REASONS = new Set(['busy', 'too_soon', 'daily_limit', 'global_limit', 'global_busy', 'not_available']);
const MARK_TALK = /\b(?:marks?|bands?|scores?|scored|grades?|graded|levels?)\b|\b\d{1,2}\s*(?:\/|out of)\s*\d{1,2}\b/iu;
// Only a failure of the AI platform itself gives a turn back. Junk, injected or unverifiable output (the student's doing) never does:
// otherwise nonsense could be resubmitted every minute without ever using up the daily limit.
const PLATFORM_FAILURES = new Set(['quota_or_rate_limit', 'model_timeout', 'model_unavailable', 'model_permission', 'paid_model_not_allowed']);
const PHONE = /(?:\+?\d[\s().-]?){9,}/;
async function readStudentSubmission(request, includeExact = false, requireCapture = false) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) throw new AssessmentError(400, 'json_required');
  if (Number(request.headers.get('Content-Length')) > BODY_BYTES) throw new AssessmentError(413, 'submission_too_large');
  const reader = request.body?.getReader();
  if (!reader) throw new AssessmentError(400, 'invalid_submission');
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > BODY_BYTES) { await reader.cancel(); throw new AssessmentError(413, 'submission_too_large'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const input = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes));
    if (!input || Array.isArray(input) || typeof input !== 'object' ||
        Object.keys(input).some(key => !['app','task','response','privacyNoticeAccepted',...(requireCapture?['captureId','sessionId','assignmentId','taskId','taskVersion']:[])].includes(key)) ||
        !Object.hasOwn(STUDENT_APPS, input.app) || input.privacyNoticeAccepted !== true ||
        typeof input.task !== 'string' || typeof input.response !== 'string' ||
        input.task.trim().length < 10 || input.task.length > 1500 ||
        input.response.trim().length < 4 || input.response.length > 6000 ||
        (requireCapture && (!UUID.test(input.captureId??'') || !UUID.test(input.sessionId??'') || !UUID.test(input.assignmentId??'') || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(input.taskId??'') || !Number.isInteger(input.taskVersion) || input.taskVersion<1)))
      throw new AssessmentError(400, 'invalid_submission');
    const combined = input.task + '\n' + input.response;
    if (/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(combined) || PHONE.test(combined) || /\b(?:student name|candidate number|student id|full name)\s*:/i.test(combined))
      throw new AssessmentError(400, 'remove_personal_identifiers');
    return { taskType:STUDENT_APPS[input.app].taskType, task:input.task.trim(), response:input.response.trim(), ...(includeExact ? { exactTask:input.task,exactResponse:input.response } : {}), ...(requireCapture?{capture:{captureId:input.captureId,sessionId:input.sessionId,assignmentId:input.assignmentId,taskId:input.taskId,taskVersion:input.taskVersion}}:{}) };
  } catch (error) {
    if (error instanceof AssessmentError) throw error;
    throw new AssessmentError(400, 'invalid_submission');
  } finally { reader.releaseLock(); }
}
// The quota functions are only usable with the Worker's own secret. No student credential is sent: the student's identity is the ID Supabase
// itself verified from their session. The publishable key (role anon) is all the gateway needs.
async function rpc(config, name, body, timeoutMs = 10000) {
  let res;
  try {
    res = await fetch(config.supabase + '/rest/v1/rpc/' + name, { method:'POST', redirect:'manual', signal:AbortSignal.timeout(timeoutMs),
      headers:{ apikey:config.key, 'Content-Type':'application/json' }, body:JSON.stringify(body) });
  } catch { throw new AssessmentError(503, 'quota_unavailable'); }
  if (!res.ok) throw new AssessmentError(503, 'quota_unavailable');
  try { return await res.json(); } catch { throw new AssessmentError(503, 'quota_unavailable'); }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Atomically reserves one request for this student, or says why not. Fails closed: any unexpected answer means no AI call.
export function reserveNeurons(input) {
  // Deliberately over-reserve: UTF-8 byte count bounds ordinary model tokens;
  // include the schema, chat framing overhead and the entire output token cap.
  // The Cloudflare Free hard ceiling remains authoritative.
  const bytes=new TextEncoder().encode(FORMATIVE+JSON.stringify(input)+JSON.stringify(formativeSchema)).length;
  return Math.ceil((bytes+1024)*0.026668 + 440*0.204805);
}
async function reserve(config, secret, studentId, neurons=null) {
  const answer = await rpc(config, neurons===null?'begin_student_feedback':'begin_student_feedback_v2', { p_secret:secret, p_student_id:studentId,...(neurons===null?{}:{p_neurons:neurons}) });
  if (answer?.allowed === true && UUID.test(answer.ticket ?? '')) return answer.ticket;
  if (answer?.allowed === false && QUOTA_REASONS.has(answer.reason)) {
    const retry = Number.isInteger(answer.retry_after) && answer.retry_after > 0 ? Math.min(answer.retry_after, 86400) : 0;
    throw Object.assign(new AssessmentError(answer.reason === 'not_available' ? 403 : 429, answer.reason === 'not_available' ? 'feedback_not_available' : 'rate_limited'), { reason:answer.reason, retryAfter:retry });
  }
  throw new AssessmentError(503, 'quota_unavailable');
}
// Releases the in-flight slot. A refund is only granted for the exact ticket this Worker was given, which the student never sees.
async function release(config, secret, studentId, ticket, refund, formative=false, actual=null) {
  for (let attempt=0; attempt<2; attempt++) {
    try {
      const result=await rpc(config, formative?'finish_student_feedback_v2':'finish_student_feedback', { p_secret:secret, p_student_id:studentId, p_ticket:ticket, p_refund:refund,...(formative?{p_actual_neurons:actual}:{}) }, 4000);
      if (result?.ok===true) return;
    } catch { /* idempotent ticket permits a single safe retry */ }
  }
  // No student data, secrets, writing or raw provider output in telemetry.
  console.warn('formative_feedback_release_failed');
}
// What a student may see: verified strengths, verified corrections, one writing target, a neutral length note and an AI-estimated score (Content, Language, Total).
// Never mark reasons, evidence or other teacher-only data.
export function studentView(result) {
  const clean = list => (Array.isArray(list) ? list : []).filter(item => typeof item?.quote === 'string' && typeof item?.advice === 'string' && !MARK_TALK.test(item.advice))
    .map(item => ({ quote:item.quote, advice:item.advice }));
  const strengths = clean(result?.strengths);
  const improvements = (Array.isArray(result?.improvements) ? result.improvements : []).filter(item => typeof item?.quote === 'string' && typeof item?.advice === 'string' && !MARK_TALK.test(item.advice))
    .map(item => ({ quote:item.quote, advice:item.advice, type:item.type === 'error' ? 'error' : 'style', suggestion:typeof item.suggestion === 'string' && !MARK_TALK.test(item.suggestion) ? item.suggestion : '', ...(item.source==='guided_revision'?{source:'guided_revision'}:{}) }));
  const notice = result?.lengthNotice;
  const lengthNotice = notice && Number.isInteger(notice.wordCount) && Number.isInteger(notice.minimum) ? {
    wordCount:notice.wordCount, minimum:notice.minimum, maximum:Number.isInteger(notice.maximum) ? notice.maximum : null,
    message:'This response has ' + notice.wordCount + ' words. The task asks for ' + (Number.isInteger(notice.maximum) ? notice.minimum + '–' + notice.maximum + ' words' : 'at least ' + notice.minimum + ' words') +
      '. A shorter response can limit how fully your ideas are developed.',
    suggestion:'Next time, add one reason, example or specific detail to each point in the task until you reach about ' + notice.minimum + ' words.' } : null;
  const target = typeof result?.nextStep === 'string' && !MARK_TALK.test(result.nextStep) ? result.nextStep : '';
  const partial = result?.feedbackVerified === false || (!strengths.length && !improvements.length);
  // The only numbers a student ever receives: an AI estimate of the three Cambridge totals, and only from a complete, verified assessment.
  // Teacher-only reasons, evidence and unverified candidates are never part of the view.
  const c = result?.contentMark, l = result?.languageMark;
  const scores = !partial && Number.isInteger(c) && c >= 0 && c <= 6 && Number.isInteger(l) && l >= 0 && l <= 9 ? { content:c, language:l, total:c + l } : null;
  return { partial, strengths:partial ? [] : strengths, improvements:partial ? [] : improvements, nextStep:partial ? '' : target, lengthNotice, scores };
}
// Narrow, literal checks for a specific existing feature. No model prose is rescued
// or accepted by relaxing the evidence/terminology rules. Returned quotes come
// directly from the response, and only an observable marker is described.
function sourceStrength(input) {
  const text=input.response;
  const guidance=[
    [/\bbecause\s+[\p{L}][^.!?;\n]{8,110}/iu,'You use because to give a reason, helping the reader understand your point.'],
    [/\b(?:however|although|whereas|on the other hand|but)\b[,]?\s+[\p{L}][^.!?;\n]{8,110}/iu,'You use a contrasting expression to present a different idea.'],
    [/\b(?:for example|for instance|such as)\b[,]?\s+[\p{L}][^.!?;\n]{8,110}/iu,'You introduce an example to make the point more specific.']
  ];
  if(input.taskType==='review')guidance.push([/\bI (?:would )?recommend\b[^.!?;\n]{8,110}/iu,'You make a recommendation, which helps the reader decide whether to try it.']);
  if(input.taskType==='essay')guidance.push([/\bin my opinion\b[,]?\s+[\p{L}][^.!?;\n]{8,110}/iu,'You state your own opinion explicitly, so the reader knows your position.']);
  for(const [pattern,advice] of guidance){
    const match=text.match(pattern);
    if(match?.[0] && text.includes(match[0]))return {quote:match[0],advice,source:'writing_check'};
  }
  return null;
}
// Adds what the Worker can verify itself (clear slips found in the student's own text, and a concrete writing target) to the model-based view.
// Model feedback is untouched; coaching only fills gaps, so feedback is not praise-only when a useful, evidence-supported target exists.
export function addCoaching(view, input, { formative=false } = {}) {
  const existing = view.partial ? [] : view.improvements;
  const coach = studentCoach(input.taskType, input.response, existing);
  const improvements = [...existing, ...coach.improvements].slice(0, 3);
  const nextStep = (!view.partial && view.nextStep) || coach.target;
  const verifiedStrength = formative && !view.strengths.length ? sourceStrength(input) : null;
  const strengths = verifiedStrength ? [verifiedStrength] : view.strengths;
  const partial = view.partial && !strengths.length && !improvements.length;
  return { ...view, partial, strengths:partial ? [] : strengths, improvements:partial ? [] : improvements, nextStep:partial ? '' : nextStep };
}
export async function handleStudentFeedback(request, env, runAI, classifyAIError) {
  let origin; let stage = 'authorization'; let ticket = null; let studentId = ''; let config; let refund = false; let useFormative=false; let actualNeurons=null;
  try {
    config = configuration(env);
    if (request.headers.get('Origin') !== config.origin) throw new AssessmentError(403, 'origin_not_allowed');
    origin = config.origin;
    if (request.method === 'OPTIONS') return response(null, 204, origin);
    if (request.method !== 'POST') throw new AssessmentError(405, 'method_not_allowed');
    if (new URL(request.url).search) throw new AssessmentError(400, 'query_not_allowed');
    const { id, profile } = await verifyAccount(request, config, 'verification_unavailable');
    if (!profile || profile.active !== true || profile.must_change_password !== false || profile.role !== 'student') throw new AssessmentError(403, 'active_student_required');
    // Validate first: a malformed request must never use up a student's allowance.
    const receiptEnabled=env.WRITING_RETENTION_ENABLED==='true' && typeof env.WRITING_RECEIPT_SECRET==='string' && env.WRITING_RECEIPT_SECRET.length>=32;
    const captureRequired=env.WRITING_FIRST_DRAFT_ENABLED==='true';
    if(captureRequired&&!receiptEnabled)throw new AssessmentError(503,'feedback_not_available');
    const {exactTask,exactResponse,capture,...input}=await readStudentSubmission(request,receiptEnabled,captureRequired);
    // Prospective gated route: validate the exact persisted draft before quota or AI.
    // Leave the gate off until every authorised client and privacy approval is ready.
    if(captureRequired){
      const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(exactResponse)))].map(x=>x.toString(16).padStart(2,'0')).join('');
      const proof=await fetch(config.supabase+'/rest/v1/rpc/writing_first_draft_feedback_allowed',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{apikey:config.key,Authorization:request.headers.get('Authorization'),'Content-Type':'application/json'},body:JSON.stringify({p_capture:capture.captureId,p_session:capture.sessionId,p_assignment:capture.assignmentId,p_app:input.taskType+'_writing',p_task:exactTask,p_task_id:capture.taskId,p_task_version:capture.taskVersion,p_assessment_digest:digest})});
      if(!proof.ok||await proof.json()!==true)throw new AssessmentError(403,'feedback_not_available');
    }
    if(receiptEnabled){
      const gate=await fetch(config.supabase+'/rest/v1/rpc/writing_retention_feedback_allowed',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{apikey:config.key,Authorization:request.headers.get('Authorization'),'Content-Type':'application/json'},body:JSON.stringify({p_app:input.taskType==='email'?'email_writing':input.taskType+'_writing'})});
      if(!gate.ok||await gate.json()!==true)throw new AssessmentError(403,'feedback_not_available');
    }
    if (!env.AI) throw new AssessmentError(503, 'ai_unavailable');
    studentId = id;
    if (typeof env.FEEDBACK_QUOTA_SECRET !== 'string' || env.FEEDBACK_QUOTA_SECRET.length < 32) throw new AssessmentError(503, 'quota_unavailable');   // fail closed
    useFormative=!receiptEnabled;
    stage = 'quota'; ticket = await reserve(config, env.FEEDBACK_QUOTA_SECRET, studentId,useFormative?reserveNeurons(input):null);
    stage = 'assessment';
    // Retention/capture are independently gated and deliberately not activated by this change.
    // Only the ordinary non-retained practice path uses the new no-mark pipeline.
    const trackUsage = usage=>{
      const measured=usage?.neurons;
      if(typeof measured==='number' && Number.isFinite(measured) && measured>=0 && measured<=10000) actualNeurons=Math.ceil(measured);
      // Some binding versions expose tokens but not neurons; calculate from documented model pricing.
      else if(Number.isSafeInteger(usage?.prompt_tokens) && usage.prompt_tokens>=0 && Number.isSafeInteger(usage?.completion_tokens) && usage.completion_tokens>=0)
        actualNeurons=Math.ceil(usage.prompt_tokens*0.026668 + usage.completion_tokens*0.204805);
    };
    const result = useFormative ? await runFormativePipeline(input,(...args)=>runAI(...args,{deadlineMs:45000,onUsage:trackUsage})) : await runPipeline(input, runAI, zeroCounts(), () => {});
    if(useFormative && result.feedbackVerified===false) refund=true;
    const feedback = addCoaching(studentView(result), input, {formative:useFormative});
    const receipt=receiptEnabled?await issueWritingReceipt({studentId:id,app:input.taskType,task:exactTask,response:exactResponse,feedback},env.WRITING_RECEIPT_SECRET):null;
    return response({ feedback,...(receipt?{receipt}: {}) }, 200, origin);
  } catch (error) {
    if (error instanceof AssessmentError) {
      const body = { error:error.code };
      if (error.reason && error.status === 429) { body.reason = error.reason; body.retryAfterSeconds = error.retryAfter; }   // an account that is simply not enabled learns nothing else
      return response(body, error.status, origin);
    }
    // Fixed coarse codes only: never student text, model output or stack traces.
    const category = stage === 'assessment' ? (useFormative && Number(error?.code)===3040?'provider_busy':classifyAIError(error)) : null;
    const ownFault = error instanceof ValidationFailure || error instanceof SyntaxError || /^(?:Invalid AI|No AI text|No JSON|Bad JSON)/.test(String(error?.message ?? ''));
    refund = Boolean(ticket) && (useFormative ? (ownFault || PLATFORM_FAILURES.has(category) || ['provider_busy','json_mode_or_schema','upstream_ai_error'].includes(category)) : (!ownFault && PLATFORM_FAILURES.has(category)));
    return response({ error:'feedback_unavailable', ...(category ? { category } : {}) }, 503, origin);
  } finally {
    if (ticket) await release(config, env.FEEDBACK_QUOTA_SECRET, studentId, ticket, refund,useFormative,actualNeurons);
  }
}

