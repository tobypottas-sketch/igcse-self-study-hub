// Prospective, disabled-only integration helper. No persistence or AI call is made
// except through the explicitly injected, authorised server adapters.
const apps=new Set(['email_writing','review_writing','essay_writing']);
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const text=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.length<=max;
const timestamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
function exactSnapshot(v){
 if(!apps.has(v?.appKey)||!text(v.task,10,12000)||!text(v.response,1,30000)||!text(v.assessmentResponse,1,30000)||
    !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(v.taskId??'')||!Number.isInteger(v.taskVersion)||v.taskVersion<1||
    !uuid(v.assignmentId)||!uuid(v.sessionId)||!Array.isArray(v.sections)||v.sections.some(s=>typeof s!=='string'))throw Error('Exact authorised assignment/session snapshot required');
 const sections=Object.freeze([...v.sections]);
 // The server must reconstruct and verify canonical assessment text; this client cannot attest to it.
 return Object.freeze({appKey:v.appKey,task:v.task,response:v.response,assessmentResponse:v.assessmentResponse,taskId:v.taskId,taskVersion:v.taskVersion,assignmentId:v.assignmentId,sessionId:v.sessionId,sections});
}
const signature=v=>JSON.stringify(v);
/**
 * Prepare a first-draft capture before requesting feedback. This flow does not
 * assert supervised independence. The server's capture RPC and Worker must
 * independently verify the assignment, exact text, session and permission.
 */
export function createFirstDraftFlow({enabled=false,persistFirstDraft,requestFeedback,uuidForRequest=()=>crypto.randomUUID()}={}){
 let pending=null,saved=null,busy=false;
 const checkEnabled=()=>{if(!enabled)throw Error('First-draft capture is disabled');};
 return {
  async save(snapshot,{explicitSubmit=false}={}){
   checkEnabled();if(explicitSubmit!==true)throw Error('Explicit submission required');
   if(busy)throw Error('First-draft action already running');
   const draft=exactSnapshot(snapshot),key=signature(draft);
   if(saved){if(saved.key!==key)throw Error('First draft already captured; use revision workflow');return saved.proof;}
   if(pending&&pending.key!==key)throw Error('Retry exact first draft or start a new authorised session');
   if(!pending){const requestId=uuidForRequest();if(!uuid(requestId))throw Error('Invalid request ID');pending={key,requestId};}
   busy=true;
   try{
    const proof=await persistFirstDraft({requestId:pending.requestId,snapshot:draft});
    if(!proof||!uuid(proof.submissionId)||!uuid(proof.captureId)||proof.requestId!==pending.requestId||proof.sessionId!==draft.sessionId||proof.assignmentId!==draft.assignmentId||!timestamp(proof.capturedAt)||proof.condition!=='pre_feedback_capture')throw Error('Durable first-draft capture not confirmed');
    saved={key,proof:Object.freeze({submissionId:proof.submissionId,captureId:proof.captureId,requestId:proof.requestId,sessionId:proof.sessionId,assignmentId:proof.assignmentId,capturedAt:proof.capturedAt,condition:proof.condition})};
    pending=null;return saved.proof;
   }finally{busy=false;}
  },
  async feedback(snapshot,{privacyNoticeAccepted=false}={}){
   checkEnabled();if(privacyNoticeAccepted!==true)throw Error('Feedback privacy acknowledgement required');
   if(busy)throw Error('First-draft action already running');
   const draft=exactSnapshot(snapshot);
   if(!saved||saved.key!==signature(draft))throw Error('Save this exact first draft before feedback');
   if(draft.assessmentResponse.length>6000)throw Error('Response exceeds feedback limit');
   busy=true;
   try{return await requestFeedback({captureId:saved.proof.captureId,sessionId:draft.sessionId,assignmentId:draft.assignmentId,appKey:draft.appKey,task:draft.task,taskId:draft.taskId,taskVersion:draft.taskVersion,response:draft.assessmentResponse,privacyNoticeAccepted:true});}
   finally{busy=false;}
  },
  get capture(){return saved?.proof??null;},
  get busy(){return busy;}
 };
}

// Longitudinal calculations are prospective only. Input must be a bounded,
// role-scoped server result, not arbitrary client assertions. No AI estimates
// contribute to independent attainment; unknown/assisted/revision records
// remain separate. A timed or pre-feedback practice draft alone is not evidence
// of supervised independence or equivalent task difficulty.
export function comparableWritingProgress(records,{studentId}={}){
 if(!uuid(studentId)||!Array.isArray(records))throw Error('Scoped student evidence required');
 const exclusions={revisions:0,notSupervised:0,notModerated:0,missingTeacherMark:0,ambiguousAttempt:0,repeatedForm:0};
 const eligible=[],seen=new Set();
 for(const r of records){
  if(r.studentId!==studentId)throw Error('Unexpected out-of-scope student record');
  if(!uuid(r.submissionId)||seen.has(r.submissionId))throw Error('Duplicate or invalid submission identity');seen.add(r.submissionId);
  if(r.parentSubmissionId!=null){exclusions.revisions++;continue;}
  if(r.condition!=='supervised_independent'||r.supervisionVerified!==true||r.captureVerified!==true||!uuid(r.attemptId)||!timestamp(r.capturedAt)||!timestamp(r.submittedAt)||Date.parse(r.capturedAt)>Date.parse(r.submittedAt)||r.firstHubFeedbackAt!=null&&(!timestamp(r.firstHubFeedbackAt)||Date.parse(r.firstHubFeedbackAt)<=Date.parse(r.capturedAt))){exclusions.notSupervised++;continue;}
  if(r.moderatedComparable!==true||!apps.has(r.appKey)||!text(r.comparisonGroup,1,120)||!text(r.conditionsVersion,1,80)||!text(r.rubricVersion,1,120)||!text(r.taskId,1,80)||!Number.isInteger(r.taskVersion)||r.taskVersion<1){exclusions.notModerated++;continue;}
  const m=r.teacherMark;
  if(m?.source!=='teacher_confirmed'||m.returned!==true||m.rubricVersion!==r.rubricVersion||!Number.isInteger(m.content)||m.content<0||m.content>6||!Number.isInteger(m.language)||m.language<0||m.language>9){exclusions.missingTeacherMark++;continue;}
  eligible.push(r);
 }
 const attemptCounts=new Map();for(const r of eligible)attemptCounts.set(r.attemptId,(attemptCounts.get(r.attemptId)??0)+1);
 const groups=new Map();
 for(const r of eligible.sort((a,b)=>Date.parse(a.submittedAt)-Date.parse(b.submittedAt)||a.submissionId.localeCompare(b.submissionId))){
  if(attemptCounts.get(r.attemptId)!==1){exclusions.ambiguousAttempt++;continue;}
  const k=JSON.stringify([r.appKey,r.comparisonGroup,r.conditionsVersion,r.rubricVersion]);
  if(!groups.has(k))groups.set(k,{appKey:r.appKey,comparisonGroup:r.comparisonGroup,conditionsVersion:r.conditionsVersion,rubricVersion:r.rubricVersion,forms:new Set(),points:[]});
  const g=groups.get(k),form=JSON.stringify([r.taskId,r.taskVersion]);
  if(g.forms.has(form)){exclusions.repeatedForm++;continue;}g.forms.add(form);
  g.points.push({submissionId:r.submissionId,date:r.submittedAt,content:r.teacherMark.content,language:r.teacherMark.language,total:r.teacherMark.content+r.teacherMark.language});
 }
 const series=[...groups.values()].map(({forms,...g})=>{
  const first=g.points[0],last=g.points.at(-1);
  const comparable=g.points.length>=2&&Date.parse(last.date)>Date.parse(first.date);
  return {...g,n:g.points.length,growth:comparable?{content:last.content-first.content,language:last.language-first.language,total:last.total-first.total}:null,reason:comparable?null:'At least two chronologically distinct, moderated independent forms with teacher-confirmed marks are required.'};
 });
 return {series,exclusions,observed:records.length,limitations:'Teacher-confirmed marks on comparable supervised forms only. Descriptive change, not causal effectiveness. Revisions, unverified practice, AI-only marks and repeated forms excluded.'};
}

// Explicitly disabled until the migration, privacy and Worker release gates pass.
export const WRITING_FIRST_DRAFT_UI_ENABLED=false;
// Plain Homework Centre response route. No AI transport is enabled in this screen.
// Preserve the original text exactly and reserve the server session only on explicit submission.
export function createAssignedDraftCapture(client,context,{enabled=WRITING_FIRST_DRAFT_UI_ENABLED,uuidForRequest}={}){
 let flow=null,sessionId=null,busy=false;
 const rpc=async(name,args={})=>{const {data,error}=await client.rpc(name,args);if(error)throw Error('First-draft capture unavailable');return data;};
 return {async submit(response,{explicitSubmit=false}={}){
  if(!enabled)throw Error('First-draft capture is disabled');
  if(explicitSubmit!==true||!text(response,1,30000)||!uuid(context?.assignmentId))throw Error('Explicit valid assignment response required');
  if(busy)throw Error('First-draft action already running');
  busy=true;
  try{
   if(await rpc('writing_first_draft_status')!==true)throw Error('First-draft capture is disabled');
   if(!sessionId){sessionId=await rpc('writing_first_draft_begin',{p_assignment:context.assignmentId});if(!uuid(sessionId)){sessionId=null;throw Error('First-draft session unavailable');}}
   if(!flow)flow=createFirstDraftFlow({enabled:true,uuidForRequest,persistFirstDraft:({requestId,snapshot})=>rpc('writing_first_draft_capture',{p_session:snapshot.sessionId,p_request:requestId,p_response:snapshot.response,p_sections:null}),requestFeedback:()=>{throw Error('Feedback is not available on this route');}});
   return await flow.save({...context,sessionId,response,assessmentResponse:response,sections:[]},{explicitSubmit:true});
  }finally{busy=false;}
 }};
}
