// Candidate V3.2c non-production endpoint. All writes must be based on
// fresh server-scoped evidence and same-transaction PostgreSQL revalidation.
import {validateMeritCoverageSnapshot} from '../../../src/reporting/merit-coverage-snapshot.js';
import {createClient} from 'npm:@supabase/supabase-js@2.117.3';
import {atomicMeritCoverage,evaluateAtomicMeritInputs,isAtomicMeritAwardEligible,wasAtomicMeritAlreadyRecorded} from '../../../src/vocabulary/merit-atomic-evaluation.js';

const headers={
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Cache-Control':'no-store'
};
const json=(data:unknown,status=200)=>Response.json(data,{status,headers});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async(request)=>{
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  const token=request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return json({error:'Sign in to award merits'},401);
  try {
    const url=Deno.env.get('SUPABASE_URL')??'';
    const anon=Deno.env.get('SUPABASE_ANON_KEY')??'';
    const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'';
    if(!url||!anon||!serviceKey)throw Error('Merit service unavailable');
    const caller=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error:authError}=await caller.auth.getUser(token);
    if(authError||!user)return json({error:'Session expired'},401);
    const payload=await request.json().catch(()=>null);
    const service=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const isBatch = Array.isArray(payload?.entries);
    if (isBatch && payload.expectedActorId !== user.id) return json({error:'Authentication changed'},403);
    const limit = isBatch ? 1024 : 10;
    const requested = isBatch ? payload.entries : Array.isArray(payload?.meritNumbers)
      ? payload.meritNumbers.map((number:unknown)=>({studentId:payload.studentId,number})) : null;
    if (!requested || requested.length < 1 || requested.length > limit ||
      requested.some((entry:{studentId?:string,number?:number})=>
        !UUID.test(entry?.studentId ?? '') || !Number.isSafeInteger(entry?.number) ||
        Number(entry.number) < 1 || Number(entry.number) > 2147483647))
      return json({error:'Invalid merit selection'},400);
    const normalized = new Map<string,{studentId:string,number:number}>();
    for (const {studentId,number} of requested) normalized.set(studentId+':'+number,{studentId,number});
    const entries = [...normalized.values()];
    if (new Set(entries.map(entry=>entry.studentId)).size>256)
      return json({error:'Invalid merit selection'},400);
    const {data:numbered,error:numberedError}=await service.rpc('confirm_numbered_merits',{
      p_actor:user.id,p_entries:entries
    });
    // The compatible Edge Function can be deployed ahead of the migration.
    if(numberedError && numberedError.code!=='PGRST202') throw numberedError;
    if(numbered) {
      if(numbered.ok!==true)return json({error:'Merit eligibility changed; refresh and retry'},409);
      return json(isBatch ? numbered : {ok:true,recorded:entries.map(entry=>entry.number)});
    }
    if (isBatch) {
      if (payload.expectedActorId !== user.id) return json({error:'Authentication changed'},403);
      if (payload.entries.length < 1 || payload.entries.length > 1024)
        return json({error:'Invalid merit selection'},400);
      const selection = new Map<string,Set<number>>();
      for (const entry of payload.entries) {
        if (!UUID.test(entry?.studentId) || !Number.isInteger(entry?.number) || entry.number<1 || entry.number>1000)
          return json({error:'Invalid merit selection'},400);
        const numbers = selection.get(entry.studentId) ?? new Set<number>();
        numbers.add(entry.number);
        selection.set(entry.studentId,numbers);
      }
      if (selection.size > 256) return json({error:'Invalid merit selection'},400);
      const {data:batchInputs,error:inputError} = await service.rpc('vocabulary_atomic_merit_batch_inputs_v3',{
        p_actor:user.id,p_students:[...selection.keys()]
      });
      if (inputError) throw inputError;
      const snapshot = batchInputs?.coverageSnapshot;
      if (snapshot && !validateMeritCoverageSnapshot(snapshot,batchInputs?.catalogue?.occurrences ?? []))
        throw new Error('Invalid merit catalogue coverage');
      const coverageByUnit = snapshot ? snapshot.units : atomicMeritCoverage(batchInputs?.catalogue);
      const groups = [];
      for (const [studentId,numbers] of selection) {
        const evidence = batchInputs?.students?.[studentId];
        const inputs = evidence && {...evidence,catalogue:batchInputs.catalogue,setMembers:batchInputs.setMembers};
        const reviewed = evaluateAtomicMeritInputs(inputs,studentId,coverageByUnit);
        if ([...numbers].some(number => !wasAtomicMeritAlreadyRecorded(inputs,studentId,number) &&
            !isAtomicMeritAwardEligible(reviewed,number))) {
          return json({error:'Merit eligibility changed; refresh and retry'},409);
        }
        groups.push({studentId,numbers:[...numbers],proof:reviewed.proof});
      }
      const {data:outcome,error:writeError} = await service.rpc('vocabulary_atomic_merit_confirm_batch',{
        p_actor:user.id,p_groups:groups
      });
      if (writeError) throw writeError;
      if (outcome?.ok !== true) return json({error:'Merit eligibility changed; refresh and retry'},409);
      return json(outcome);
    }
    if(!payload||!UUID.test(payload.studentId)||!Array.isArray(payload.meritNumbers)||
      payload.meritNumbers.length<1||payload.meritNumbers.length>10||
      payload.meritNumbers.some((n:unknown)=>!Number.isInteger(n)||Number(n)<1||Number(n)>1000))
      return json({error:'Invalid merit request'},400);
    const numbers=[...new Set(payload.meritNumbers as number[])].sort((a,b)=>a-b);
    const recorded:number[]=[];
    for(const number of numbers){
      let confirmed=false;
      for(let attempt=0;attempt<2;attempt++){
        const {data:inputs,error:inputError}=await service.rpc('vocabulary_atomic_merit_inputs',{
          p_actor:user.id,p_student:payload.studentId
        });
        if(inputError)throw inputError;
        const reviewed=evaluateAtomicMeritInputs(inputs,payload.studentId);
        // A client retry after a partial network failure may include an award
        // the server already committed. Preserve it; never reinsert a gap.
        if(wasAtomicMeritAlreadyRecorded(inputs,payload.studentId,number)) {
          recorded.push(number);
          confirmed=true;
          break;
        }
        if(!isAtomicMeritAwardEligible(reviewed,number)) {
          return json({error:'Merit eligibility changed; refresh the review before awarding',
            recorded,changed:true},409);
        }
        const {data:outcome,error:confirmError}=await service.rpc('vocabulary_atomic_merit_confirm',{
          p_actor:user.id,p_student:payload.studentId,p_number:number,p_proof:reviewed.proof
        });
        if(confirmError){
          if(confirmError.code==='55P03'&&attempt===0)continue;
          throw confirmError;
        }
        if(outcome?.changed===true)continue;
        if(outcome?.recorded!==true)throw Error('Merit award was not committed');
        recorded.push(number);
        confirmed=true;
        break;
      }
      if(!confirmed)return json({error:'Merit evidence changed during confirmation',
        recorded,changed:true},409);
    }
    return json({ok:true,recorded});
  }catch(error){
    if((error as {code?:string})?.code==='42501')
      return json({error:'You do not have permission to award this merit'},403);
    console.error('Atomic merit confirmation failed',
      error instanceof Error?error.message:'unknown');
    return json({error:'Merit confirmation unavailable; refresh and retry'},503);
  }
});
