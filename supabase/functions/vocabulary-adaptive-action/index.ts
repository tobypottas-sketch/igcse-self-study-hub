import { createClient } from 'npm:@supabase/supabase-js@2.117.3';
import { buildAdaptiveMaterial } from '../_shared/vocabulary-adaptive-material.js';

const cors = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods':'POST, OPTIONS'
};
const json = (body:unknown,status=200) => Response.json(body,{status,headers:cors});
function key(name:string) {
  const raw = Deno.env.get(name);
  if (!raw) throw new Error('Missing credentials');
  const values = JSON.parse(raw);
  const result = values.default ?? Object.values(values)[0];
  if (typeof result !== 'string' || !result) throw new Error('Invalid credentials');
  return result;
}
// These are the explicit progression rejections from the locked issuance RPC.
const standardIssuanceReasons = new Map([
  ['Only unopened sets are eligible','existing_standard_set'],
  ['Standard mission already started','existing_standard_mission'],
  ['Previous Set has not been completed','previous_set_incomplete'],
  ['Adaptive pilot is disabled','pilot_disabled']
]);

function validSet(value:unknown) {
  return Number.isInteger(value) && Number(value)>=1 && Number(value)<=12;
}
Deno.serve(async (request:Request) => {
  if (request.method==='OPTIONS') return new Response(null,{status:204,headers:cors});
  if (request.method!=='POST') return json({error:'Method not allowed'},405);
  const requestId=crypto.randomUUID();
  let coordinates:Record<string,unknown>={};
  let phase='authentication';
  const log=(event:string, reason?:string) => console.info(JSON.stringify({
    event, requestId, ...coordinates, phase, ...(reason ? {reason} : {})
  }));
  const retry=(reason:string,status=503) => {
    log('adaptive_request_failed',reason);
    return json({ok:false,reason,requestId},status);
  };
  const standard=(reason:string) => {
    log('adaptive_standard_route',reason);
    return json({ok:true,eligible:false,route:'standard',reason,nextAction:'resume_standard'});
  };
  try {
    const authorization=request.headers.get('Authorization');
    if (!authorization) return json({error:'Authentication required'},401);
    const url=Deno.env.get('SUPABASE_URL');
    if (!url) throw new Error('Missing Supabase URL');
    const caller=createClient(url,key('SUPABASE_PUBLISHABLE_KEYS'),
      {global:{headers:{Authorization:authorization}},auth:{autoRefreshToken:false,persistSession:false}});
    const {data:auth,error:authError}=await caller.auth.getUser();
    if (authError || !auth.user) return json({error:'Invalid session'},401);
    const admin=createClient(url,key('SUPABASE_SECRET_KEYS'),
      {auth:{autoRefreshToken:false,persistSession:false}});
    const {data:profile,error:profileError}=await admin.from('profiles')
      .select('role,active,must_change_password').eq('id',auth.user.id).single();
    if (profileError && profileError.code!=='PGRST116') return retry('profile_lookup_failed');
    if (profile?.role!=='student' || !profile.active)
      return json({error:'Active student profile required'},403);
    if (profile.must_change_password!==false)
      return json({error:'Password change required'},403);

    const data=await request.json();
    const action=data?.action;
    const pathway=data?.pathway;
    const setNumber=data?.setNumber;
    if (!['start','resume','status','settle','assist'].includes(action)
        || !['meaning','context'].includes(pathway) || !validSet(setNumber))
      return json({error:'Invalid adaptive request'},400);
    coordinates={action,unit:4,pathway,set:setNumber};
    phase='enrollment';
    const studentId=auth.user.id;
    const {data:enrollment,error:enrollmentError}=await admin.from('vocabulary_adaptive_pilot_enrollment')
      .select('student_id').eq('student_id',studentId).eq('unit_number',4)
      .eq('pathway_id',pathway).eq('route_version',1).maybeSingle();
    if (enrollmentError) throw new Error('Unable to verify adaptive enrollment');
    if (!enrollment)
      return standard('not_enrolled');

    phase='load_challenge';

    const {data:existing,error:existingError}=await admin.from('vocabulary_adaptive_challenges')
      .select('challenge_id,stage,status,route_version,expires_at,assistance_used,membership_snapshot')
      .eq('student_id',studentId).eq('unit_number',4).eq('pathway_id',pathway)
      .eq('set_number',setNumber).maybeSingle();
    if (existingError) throw new Error('Unable to load challenge');
    // A verified completion only counts for the exact current published Set.
    let revised=false;
    if (existing?.status==='completed_verified') {
      const {data:current,error:currentError}=await admin.from('vocabulary_set_members')
        .select('occurrence_id').eq('unit_number',4).eq('pathway_id',pathway).eq('set_number',setNumber);
      if (currentError) throw new Error('Unable to load membership');
      const ids=(current??[]).map(row=>row.occurrence_id);
      const snapshot=Array.isArray(existing.membership_snapshot)?existing.membership_snapshot:[];
      revised=!(ids.length===10 && new Set(ids).size===10 && snapshot.length===10
        && snapshot.every((id:string)=>ids.includes(id)));
    }
    const safeFallback=async (reason:string) => {
      if (existing && ['open','recall_verified'].includes(existing.status)) {
        const {error}=await admin.rpc('abandon_vocabulary_adaptive_challenge',{
          p_student:studentId,p_challenge:existing.challenge_id,p_reason:reason
        });
        if(error)throw new Error('Unable to release invalid adaptive challenge');
      }
      return standard(reason);
    };

    if (action==='assist') {
      phase='assistance';
      if(!existing||data.challengeId!==existing.challenge_id)
        return json({error:'No matching assistance challenge'},404);
      if(!['recall','mastery'].includes(data.stage)
         || !['hint','reveal','retry','lower_stage_support'].includes(data.reason))
        return json({error:'Invalid assistance request'},400);
      const {error:assistError}=await admin.rpc('record_vocabulary_adaptive_assistance',{
        p_student:studentId,p_challenge:existing.challenge_id,p_stage:data.stage,
        p_question:data.questionId??null,p_reason:data.reason
      });
      if(assistError)throw new Error('Unable to persist challenge assistance');
      const {data:terminal,error:terminalError}=await admin.rpc('settle_vocabulary_adaptive_challenge',{
        p_student:studentId,p_challenge:existing.challenge_id,p_expected_stage:data.stage
      });
      if(terminalError)throw new Error('Unable to close assisted challenge');
      return json({ok:true,eligible:false,route:'standard',assistanceUsed:true,
        status:terminal.status,reason:'assisted',nextAction:'resume_standard'});
    }
    if (action==='settle') {
      phase='settlement';
      if (!existing || data.challengeId!==existing.challenge_id)
        return json({error:'No matching challenge'},404);
      if (!['recall','mastery'].includes(data.stage))
        return json({error:'Expected settlement stage required'},400);
      // Terminal replays are idempotent and cannot award another completion.
      if (!['open','recall_verified'].includes(existing.status)) {
        const {data:out,error}=await admin.rpc('settle_vocabulary_adaptive_challenge',{
          p_student:studentId,p_challenge:existing.challenge_id,p_expected_stage:data.stage
        });
        if(error)throw new Error('Terminal settlement replay failed');
        return json({ok:true,...out,remainingQuestionCount:0,
          nextAction:out.status==='completed_verified'&&!revised?'set_completed':'resume_standard'});
      }
    }
    if (action==='status') return json({
      ok:true,eligible:Boolean(existing),challengeId:existing?.challenge_id ?? null,
      status:revised?'set_revised':existing?.status ?? 'standard',stage:existing?.stage ?? null,
      assistanceUsed:existing?.assistance_used ?? false,
      nextAction:!existing||revised?'start_standard':['open','recall_verified'].includes(existing.status)
        ?'resume_challenge':existing.status==='completed_verified'?'set_completed':'resume_standard'
    });

    phase='pilot';
    const {data:pilot,error:pilotError}=await admin.from('vocabulary_adaptive_pilot')
      .select('enabled,route_version').eq('unit_number',4).eq('pathway_id',pathway).maybeSingle();
    if (pilotError) return retry('pilot_lookup_failed');
    if (!pilot?.enabled || pilot.route_version!==1)
      return standard('pilot_disabled');

    if (existing && !['open','recall_verified'].includes(existing.status))
      return standard(revised?'set_revised':existing.status);
    if (existing && Date.parse(existing.expires_at) <= Date.now()) {
      // Persistent expiry must release the legacy standard-route guard; merely
      // reporting an expired open challenge would strand the student.
      const {error:expiryError}=await admin.rpc('settle_vocabulary_adaptive_challenge',{
        p_student:studentId,p_challenge:existing.challenge_id,p_expected_stage:existing.stage
      });
      if (expiryError) throw new Error('Unable to settle expired challenge');
      return standard('challenge_expired');
    }

    phase='membership';
    const {data:memberRows,error:memberError}=await admin.from('vocabulary_set_members')
      .select('occurrence_id,position').eq('unit_number',4).eq('pathway_id',pathway)
      .eq('set_number',setNumber).order('position');
    if (memberError) throw new Error('Unable to load membership');
    const members=(memberRows??[]).map(m=>m.occurrence_id);
    if (members.length!==10 || new Set(members).size!==10)
      return await safeFallback('incomplete_membership');

    const {data:occurrences,error:occurrenceError}=await admin.from('vocabulary_unit_occurrences')
      .select('occurrence_id,vocabulary_id,sense_id,unit_number,status,active')
      .in('occurrence_id',members).eq('unit_number',4).eq('status','live').eq('active',true);
    if (occurrenceError) return retry('targets_lookup_failed');
    if (occurrences?.length!==10)
      return await safeFallback('unavailable_targets');
    phase='material';
    const itemIds=[...new Set(occurrences.map(o=>o.vocabulary_id))];
    const [itemResult,contextResult]=await Promise.all([
      admin.from('vocabulary_items').select('vocabulary_id,term,senses,status')
        .in('vocabulary_id',itemIds).eq('status','live'),
      admin.from('vocabulary_contexts')
        .select('context_id,occurrence_id,context_type,prompt_text,accepted_answers,status')
        .in('occurrence_id',members).eq('status','live')
    ]);
    if (itemResult.error || contextResult.error) throw new Error('Unable to verify curated content');
    const material=await buildAdaptiveMaterial({
      pathway,members,occurrences,items:itemResult.data??[],contexts:contextResult.data??[]
    });
    if (!material.eligible || !material.assignments || !material.prompts) {
      log('adaptive_material_rejected', material.reason ?? 'missing_assignments');
      return await safeFallback('invalid_material');
    }

    if (!existing && ['resume','settle'].includes(action))
      return standard('no_challenge');
    let challenge=existing;
    if (!challenge) {
      phase='issuance';
      const {data:issued,error}=await admin.rpc('issue_vocabulary_adaptive_challenge',{
        p_student:studentId,p_pathway:pathway,p_set_number:setNumber,p_questions:material.assignments
      });
      if (error) {
        const ineligible=error.code==='P0001' && standardIssuanceReasons.get(error.message);
        if (ineligible) return standard(ineligible);
        if (error.code==='42501' && error.message==='Adaptive XP wallet transition required')
          return retry('wallet_opening_required',409);
        return retry('issuance_failed');
      }
      // A concurrent request can find the persisted challenge after it has settled.
      if (!['open','recall_verified'].includes(issued.status)) return standard(issued.status);
      challenge={
        challenge_id:issued.challenge_id,stage:issued.stage,status:issued.status,
        route_version:issued.route_version,expires_at:null,assistance_used:false,
        membership_snapshot:null
      };
    }
    if(!challenge)throw new Error('Adaptive challenge unavailable after issuance');
    phase='assignments';
    const {data:assigned,error:assignmentError}=await admin.from('vocabulary_adaptive_assignments')
      .select('question_id,stage,position,occurrence_id,question_family,context_id,prompt_fingerprint')
      .eq('challenge_id',challenge.challenge_id).eq('stage',challenge.stage).order('position');
    if (assignmentError || assigned?.length!==10)
      throw new Error('Challenge assignments not available');

    // Revalidate every prompt against the persisted issue-time digest.
    // If curated content changes, do NOT reconstruct a different challenge.
    const stageMaterial=material.assignments.filter(a=>a.stage===challenge.stage);
    const safePrompts=[];
    for (const assignment of assigned) {
      const expected=stageMaterial.find(a=>a.position===assignment.position
        && a.occurrence_id===assignment.occurrence_id
        && a.question_family===assignment.question_family
        && a.context_id===assignment.context_id
        && a.prompt_fingerprint===assignment.prompt_fingerprint);
      const prompt=material.prompts.find(p=>p.stage===challenge.stage
        && p.position===assignment.position && p.occurrenceId===assignment.occurrence_id);
      if (!expected || !prompt)
        return await safeFallback('curated_content_changed');
      safePrompts.push({...prompt,questionId:assignment.question_id,contentSource:expected.content_source,contextId:assignment.context_id});
    }
    if (action==='settle') {
      phase='settlement';
      // Material hashes above must match the exact issued immutable assignment
      // before either Recall or Mastery can qualify. No per-question extra reads.
      const {data:out,error}=await admin.rpc('settle_vocabulary_adaptive_challenge',{
        p_student:studentId,p_challenge:existing!.challenge_id,p_expected_stage:data.stage
      });
      if(error)throw new Error('Challenge settlement failed');
      return json({ok:true,...out,
        nextAction:out.status==='completed_verified'?'set_completed':
          out.status==='recall_verified'?'start_mastery':
          out.incomplete?'continue_challenge':'resume_standard'});
    }
    // Resume from authoritative persisted attempts, never browser memory.
    // Return the complete assignment identities, plus only unanswered prompts.
    // A repeated answer is intentionally not counted as another first response.
    phase='committed_attempts';
    const {data:attemptRows,error:attemptError}=await admin.from('vocabulary_adaptive_attempts')
      .select('question_id,attempt_id,correct,assisted,recorded_at')
      .eq('challenge_id',challenge.challenge_id);
    if (attemptError) throw new Error('Unable to load committed adaptive attempts');
    const committedAttempts=(attemptRows??[]).map(a=>({
      questionId:a.question_id,attemptId:a.attempt_id,correct:a.correct,
      assisted:a.assisted,recordedAt:a.recorded_at
    }));
    const attemptedIds=new Set(committedAttempts.map(a=>a.questionId));
    if (action==='start') log('adaptive_challenge_ready',existing ? 'resumed' : 'issued');
    return json({ok:true,eligible:true,route:'accelerated',
      challengeId:challenge.challenge_id,stage:challenge.stage,
      routeVersion:challenge.route_version,
      assignedQuestionCount:safePrompts.length,
      committedAttempts,
      remainingQuestionCount:safePrompts.filter(p=>!attemptedIds.has(p.questionId)).length,
      questions:safePrompts.filter(p=>!attemptedIds.has(p.questionId))});
  } catch {
    return retry('unexpected_failure',500);
  }
});
