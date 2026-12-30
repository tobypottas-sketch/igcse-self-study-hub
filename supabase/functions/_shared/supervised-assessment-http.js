import {proposeInterventionOutcomes} from './intervention-follow-up.js';
import {summarizeModeratedCycle} from './supervised-assessment-cycle.js';
import {summarizeSupervisedImpact} from './supervised-assessment-impact.js';
import {resolveAssessmentDraft,pathwayOccurrenceKeys} from './supervised-assessment-catalogue.js';
// Candidate transport; not deployed. Only server-side identity is passed to RPCs.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const keys=(o,allowed)=>Object.keys(o).every(k=>allowed.includes(k));
export function createAssessmentHandler({enabled=false,sandboxOnly=false,authClient,adminClient,allowedOrigin}={}){
 return async req=>{
  const origin=req.headers.get('origin');
  const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
  if(origin===allowedOrigin)headers['Access-Control-Allow-Origin']=origin;
  const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  if(origin&&origin!==allowedOrigin)return reply(403,{error:'ORIGIN_DENIED'});
  if(!enabled)return reply(404,{error:'ASSESSMENT_DISABLED'});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, content-type, apikey, x-client-info'}});
  if(req.method!=='POST')return reply(405,{error:'METHOD_NOT_ALLOWED'});
  const token=/^Bearer ([^\s]+)$/i.exec(req.headers.get('authorization')??'')?.[1];
  if(!token)return reply(401,{error:'AUTH_REQUIRED'});
  try{
   const reader=req.body?.getReader();if(!reader)return reply(400,{error:'INVALID_REQUEST'});
   let size=0,raw='';const decoder=new TextDecoder('utf-8',{fatal:true});
   while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>65536){await reader.cancel();return reply(413,{error:'PAYLOAD_TOO_LARGE'});}raw+=decoder.decode(value,{stream:true});}
   raw+=decoder.decode();
   let body;try{body=JSON.parse(raw);}catch{return reply(400,{error:'INVALID_REQUEST'});}
   if(!body||typeof body!=='object'||Array.isArray(body))return reply(400,{error:'INVALID_REQUEST'});
   const {data,error}=await authClient.auth.getUser(token);
   const actor=data?.user?.id;
   if(error||!uuid(actor))return reply(401,{error:'AUTH_REQUIRED'});
   const sandboxClass=async classId=>{
    if(!uuid(classId))return false;
    const scope=await adminClient.rpc('assessment_candidate_sandbox_class_scope',{p_actor:actor,p_class:classId});
    return !scope.error&&scope.data===true;
   };
   let learner=null;
   if(Object.hasOwn(body,'sandboxLearnerId')){
    if(!uuid(body.sandboxLearnerId)||!['status','start','save','event','submit'].includes(body.action))return reply(400,{error:'INVALID_REQUEST'});
    learner=body.sandboxLearnerId;delete body.sandboxLearnerId;
   }
   let rpc,args={p_actor:actor};
   switch(body.action){
    case 'list':
     if(!keys(body,['action','classId'])||(body.classId!=null&&!uuid(body.classId)))break;
     rpc='list';args.p_class=body.classId??null;break;
    case 'status':case 'start':
     if(!keys(body,['action','sessionId'])||!uuid(body.sessionId))break;
     rpc='student';args.p_session=body.sessionId;args.p_start=body.action==='start';break;
    case 'save':
     if(!keys(body,['action','sessionId','itemId','answer','revision'])||!uuid(body.sessionId)||!uuid(body.itemId)||
        typeof body.answer!=='string'||body.answer.length>500||!Number.isSafeInteger(body.revision)||body.revision<1||body.revision>2147483647)break;
     rpc='save';Object.assign(args,{p_session:body.sessionId,p_item:body.itemId,p_answer:body.answer,p_revision:body.revision});break;
    case 'event':
     if(!keys(body,['action','sessionId','requestId','kind'])||!uuid(body.sessionId)||!uuid(body.requestId)||!['hidden','blur','paste','heartbeat'].includes(body.kind))break;
     rpc='event';Object.assign(args,{p_session:body.sessionId,p_request:body.requestId,p_kind:body.kind});break;
    case 'submit':
     if(!keys(body,['action','sessionId','requestId'])||!uuid(body.sessionId)||!uuid(body.requestId))break;
     rpc='submit';Object.assign(args,{p_session:body.sessionId,p_request:body.requestId});break;
    case 'teacher-report':
     if(!keys(body,['action','sessionId'])||!uuid(body.sessionId))break;
     rpc='teacher_report';args.p_session=body.sessionId;break;
    case 'manage':
     if(!keys(body,['action','sessionId','transition'])||!uuid(body.sessionId)||
        !['ready','live','closed','released','archive'].includes(body.transition))break;
     rpc='manage';Object.assign(args,{p_session:body.sessionId,p_action:body.transition});break;
    case 'sandbox-impact':
     if(!keys(body,['action','sessionId'])||!uuid(body.sessionId))break;
     rpc='sandbox_impact';args.p_session=body.sessionId;break;
    case 'writing-sandbox':
     if(!keys(body,['action','operation','classId','cycleId','learnerId','phase','payload'])||!uuid(body.classId)||
       !['create','list','learner-list','impact','open','close','release','review','begin','submit','mark'].includes(body.operation)||
       [body.cycleId,body.learnerId].some(v=>v!=null&&!uuid(v))||
       (body.phase!=null&&!['baseline','followup'].includes(body.phase))||
       (body.payload!=null&&(typeof body.payload!=='object'||Array.isArray(body.payload))))break;
     if(!await sandboxClass(body.classId))return reply(403,{error:'ACCESS_DENIED'});
     rpc='writing_sandbox';Object.assign(args,{p_class:body.classId,p_operation:body.operation,p_cycle:body.cycleId??null,p_learner:body.learnerId??null,p_phase:body.phase??null,p_payload:body.payload??{}});break;
    case 'approved-classes':
     if(sandboxOnly)return reply(403,{error:'ACCESS_DENIED'});
     if(!keys(body,['action']))break;
     rpc='approved_classes';break;
    case 'sandbox-classes':
     if(!keys(body,['action']))break;
     rpc='sandbox_classes';break;
    case 'sandbox-student-list':
     if(!keys(body,['action','classId','learnerId'])||!uuid(body.classId)||!uuid(body.learnerId))break;
     rpc='sandbox_student_list';Object.assign(args,{p_class:body.classId,p_learner:body.learnerId});break;
    case 'sandbox-init':
     if(!keys(body,['action']))break;
     rpc='sandbox_init';break;
    case 'targets':{
     if(sandboxOnly&&!await sandboxClass(body.classId))return reply(403,{error:'ACCESS_DENIED'});
     if(!keys(body,['action','classId','units','pathway'])||!uuid(body.classId)||!Array.isArray(body.units)||body.units.length<1||body.units.length>20||body.units.some(n=>!Number.isInteger(n)||n<1||n>20))break;
     const scope=await adminClient.rpc('assessment_candidate_list',{p_actor:actor,p_class:body.classId});
     if(scope.error)return reply(403,{error:'ACCESS_DENIED'});
     const result=await adminClient.from('vocabulary_unit_occurrences').select('occurrence_id,unit_number,vocabulary_items(term,status)').in('unit_number',body.units).eq('status','live').eq('active',true).limit(1000);
     if(result.error)return reply(503,{error:'ASSESSMENT_UNAVAILABLE'});
     const allowed=await pathwayOccurrenceKeys(adminClient,body.units,body.pathway);
     return reply(200,result.data.filter(r=>r.vocabulary_items?.status==='live'&&(!allowed||allowed.has(r.occurrence_id))).map(r=>({id:r.occurrence_id,unit:r.unit_number,term:r.vocabulary_items.term})));
    }
    case 'create-cycle':
     if(!keys(body,['action','classId','baselineId','followupId','delayedId','practicePlan','moderationNote','minDays','maxDays'])||
       ![body.classId,body.baselineId,body.followupId,body.delayedId].every(uuid)||
       new Set([body.baselineId,body.followupId,body.delayedId]).size!==3||
       [body.practicePlan,body.moderationNote].some(v=>typeof v!=='string'||!v.trim()||v.length>1000)||
       !Number.isInteger(body.minDays)||!Number.isInteger(body.maxDays)||body.minDays<1||body.maxDays<body.minDays||body.maxDays>365)break;
     if(sandboxOnly&&!await sandboxClass(body.classId))return reply(403,{error:'ACCESS_DENIED'});
     rpc='create_cycle';Object.assign(args,{p_class:body.classId,p_baseline:body.baselineId,p_followup:body.followupId,p_delayed:body.delayedId,p_plan:body.practicePlan,p_moderation:body.moderationNote,p_min:body.minDays,p_max:body.maxDays});break;
    case 'cycles': case 'cycle-report': case 'review-intervention-followup':
     if(!keys(body,body.action==='cycles'?['action','classId']:['action','classId','cycleId'])||!uuid(body.classId)||(body.action!=='cycles'&&!uuid(body.cycleId)))break;
     if(sandboxOnly&&!await sandboxClass(body.classId))return reply(403,{error:'ACCESS_DENIED'});
     rpc=body.action==='cycles'?'cycles':'cycle_report';args.p_class=body.classId;if(rpc==='cycle_report')args.p_cycle=body.cycleId;break;
    case 'impact':
     if(!keys(body,['action','classId','start','end'])||!uuid(body.classId)||[body.start,body.end].some(v=>v!=null&&(typeof v!=='string'||!Number.isFinite(Date.parse(v))))||(body.start&&body.end&&Date.parse(body.start)>=Date.parse(body.end)))break;
     rpc='impact';Object.assign(args,{p_class:body.classId,p_start:body.start??null,p_end:body.end??null});break;
    case 'phase':
     if(!keys(body,['action','sessionId','phase'])||!uuid(body.sessionId)||!['baseline','followup','immediate','delayed'].includes(body.phase))break;
     rpc='phase';Object.assign(args,{p_session:body.sessionId,p_phase:body.phase});break;
    case 'edit-item':
     if(!keys(body,['action','sessionId','itemId','prompt','accepted','example'])||!uuid(body.sessionId)||!uuid(body.itemId)||typeof body.prompt!=='string'||body.prompt.length>1000||!Array.isArray(body.accepted)||body.accepted.length<1||body.accepted.length>16||body.accepted.some(a=>typeof a!=='string'||!a.trim()||a.length>500)||(body.example!=null&&(typeof body.example!=='string'||body.example.length>1000)))break;
     rpc='edit_item';Object.assign(args,{p_session:body.sessionId,p_item:body.itemId,p_prompt:body.prompt,p_accepted:body.accepted,p_example:body.example??null});break;
    case 'edit':
     if(!keys(body,['action','sessionId','title','durationSeconds','scheduledAt'])||!uuid(body.sessionId)||typeof body.title!=='string'||!body.title.trim()||body.title.length>200||!Number.isInteger(body.durationSeconds)||body.durationSeconds<60||body.durationSeconds>3600)break;
     rpc='edit';Object.assign(args,{p_session:body.sessionId,p_title:body.title,p_duration:body.durationSeconds,p_scheduled:body.scheduledAt??null});break;
    case 'delete-draft': case 'cancel-ready':
     if(!keys(body,['action','sessionId'])||!uuid(body.sessionId))break;
     rpc=body.action==='delete-draft'?'delete_draft':'cancel_ready';args.p_session=body.sessionId;break;
    case 'schedule':
     if(!keys(body,['action','sessionId','scheduledAt'])||!uuid(body.sessionId)||(body.scheduledAt!==null&&(typeof body.scheduledAt!=='string'||!Number.isFinite(Date.parse(body.scheduledAt)))))break;
     rpc='schedule';Object.assign(args,{p_session:body.sessionId,p_scheduled:body.scheduledAt});break;
    case 'copy':
     if(!keys(body,['action','sessionId','studentId'])||!uuid(body.sessionId)||(body.studentId!=null&&!uuid(body.studentId)))break;
     rpc='copy';Object.assign(args,{p_session:body.sessionId,p_student:body.studentId??null});break;
    case 'create': {
     if(sandboxOnly&&!await sandboxClass(body.classId))return reply(403,{error:'ACCESS_DENIED'});
     if(!keys(body,['action','classId','title','durationSeconds','selection','counts','weights','benchmark','pathway','scheduledAt'])||
       !uuid(body.classId)||typeof body.title!=='string'||!body.title.trim()||body.title.length>200||
       !Number.isInteger(body.durationSeconds)||body.durationSeconds<60||body.durationSeconds>3600||
       !body.selection||typeof body.selection!=='object'||Array.isArray(body.selection))break;
     // Verify class access before querying any catalogue material. The RPC
     // repeats the access check atomically when writing the draft.
     const scope=await adminClient.rpc('assessment_candidate_list',{p_actor:actor,p_class:body.classId});
     if(scope.error)return reply(403,{error:'ACCESS_DENIED'});
     let items;
     try{items=await resolveAssessmentDraft({adminClient,selection:body.selection,counts:body.counts,weights:body.weights,
       benchmark:body.benchmark??null,pathway:body.pathway,idFactory:()=>crypto.randomUUID()});}
     catch{return reply(409,{error:'FORM_CONTENT_UNAVAILABLE'});}
     rpc='create';Object.assign(args,{p_class:body.classId,p_title:body.title,p_duration:body.durationSeconds,
       p_items:items,p_scheduled:body.scheduledAt??null});break;
    }
   }
   if(!rpc)return reply(400,{error:'INVALID_REQUEST'});
   if(sandboxOnly&&!['sandbox_init','sandbox_classes'].includes(rpc)){
    if(['list','create','impact','sandbox_student_list','create_cycle','cycles','cycle_report','writing_sandbox'].includes(rpc)){
     if(!await sandboxClass(args.p_class))return reply(403,{error:'ACCESS_DENIED'});
    }else{
     if(!args.p_session||!['student','save','submit','manage','teacher_report','event','sandbox_impact','edit','edit_item','phase','copy','delete_draft','schedule','cancel_ready'].includes(rpc))return reply(403,{error:'ACCESS_DENIED'});
     const scope=await adminClient.rpc('assessment_candidate_sandbox_scope',{p_actor:actor,p_session:args.p_session});
     if(scope.error||scope.data!==true)return reply(403,{error:'ACCESS_DENIED'});
    }
   }
   if(learner){
    const permission=await adminClient.rpc('assessment_candidate_sandbox_session_learner',{p_actor:actor,p_session:args.p_session,p_learner:learner});
    if(permission.error||permission.data!==true)return reply(403,{error:'ACCESS_DENIED'});
    args.p_actor=learner;
   }
   const result=await adminClient.rpc('assessment_candidate_'+rpc,args);
   if(result.error){
    const code=['ACCESS_DENIED','SESSION_CLOSED','INVALID_RESPONSE','REPLAY_CONFLICT','INVALID_TRANSITION','ARCHIVED'].find(c=>result.error.message?.includes(c));
    return reply(code==='ACCESS_DENIED'?403:code?409:503,{error:code??'ASSESSMENT_UNAVAILABLE'});
   }
   if(rpc==='cycle_report'){
    const proposal=proposeInterventionOutcomes(result.data);
    const reviewRequested=body.action==='review-intervention-followup';
    if(reviewRequested&&proposal.status!=='teacher_review_required')return reply(409,{error:'INSUFFICIENT_COMPARABLE_EVIDENCE'});
    const review=await adminClient.rpc('assessment_candidate_intervention_review',{...args,p_proposal:reviewRequested?proposal:null});
    if(review.error)return reply(503,{error:'ASSESSMENT_UNAVAILABLE'});
    return reply(200,{synthetic:result.data.synthetic!==false,...summarizeModeratedCycle(result.data),interventionFollowUp:review.data?.proposal??proposal,interventionReview:review.data??null});
   }
   if(rpc==='sandbox_impact')return reply(200,{synthetic:true,...summarizeSupervisedImpact(result.data)});
   if(rpc==='impact'){
    const report=summarizeSupervisedImpact(result.data);
    for(const cycle of result.data.moderation??[]){
     const ids=new Set([cycle.baselineId,cycle.followupId,cycle.delayedId]);
     const forms=result.data.forms.filter(f=>ids.has(f.id)).map(f=>({...f,cycleId:cycle.id,condition:cycle.condition,scoringVersion:cycle.scoringVersion}));
     const verified=summarizeModeratedCycle({cycle,cohort:result.data.cohort,forms,attempts:result.data.attempts.filter(a=>ids.has(a.formId))});
     for(const comparison of [verified.comparison,verified.delayedComparison].filter(Boolean)){
      report.comparisons=report.comparisons.filter(x=>x.baselineId!==comparison.baselineId||x.followupId!==comparison.followupId);
      report.comparisons.push(comparison);
     }
    }
    return reply(200,{...report,labels:result.data.forms.map(({id,title,phase,openedAt})=>({id,title,phase,openedAt})),studentSeries:result.data.studentLabels.map(s=>({name:s.name,id:s.id,results:result.data.attempts.filter(a=>a.studentId===s.id).map(a=>({formId:a.formId,status:a.status,score:a.score,total:a.total}))}))});}
   return reply(200,result.data);
  }catch{return reply(503,{error:'ASSESSMENT_UNAVAILABLE'});}
 };
}
